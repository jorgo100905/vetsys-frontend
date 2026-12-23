from fastapi import FastAPI, HTTPException, Depends, Request, Query, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import BaseModel
from starlette.background import BackgroundTask
from typing import List, Optional
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from argon2 import PasswordHasher
from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP, InvalidOperation
from pathlib import Path
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address
import csv
import hashlib
import hmac
import io
import json
import jwt
import logging
import os
import re
import secrets
import shutil
import sqlite3
import tempfile
import threading
import time

# Importamos las nuevas tablas relacionales de tu base de datos
import database
from database import (
    SessionLocal, PropietarioDB, MascotaDB, ProductoDB,
    ConsultaDB, VacunaDB, DesparasitanteDB, CitaDB, VentaDB, ConfigDB,
    HospitalizacionDB, MonitoreoDB, UsuarioDB, TokenRevocadoDB, AuditoriaDB,
    TurnoCajaDB, MovimientoCajaDB
)
from paths import BACKUP_DIR, DATA_DIR, DB_PATH, LICENSE_PATH, SECRET_PATH
from licencia import (
    MAX_LICENSE_BYTES,
    LicenciaError,
    activar_licencia,
    estado_licencia,
    limite_usuarios_activo,
)

logger = logging.getLogger("vetsys.licencia")


def _cargar_secret_key() -> str:
    """Usa VETSYS_SECRET_KEY o un secreto persistente en AppData."""
    clave_env = (os.getenv("VETSYS_SECRET_KEY") or "").strip()
    if len(clave_env) >= 32:
        return clave_env

    if SECRET_PATH.exists():
        clave = SECRET_PATH.read_text(encoding="utf-8").strip()
        if len(clave) >= 32:
            return clave
        raise RuntimeError(
            f"El archivo de secreto {SECRET_PATH} existe pero no es válido. "
            "Restáuralo o elimínalo para generar uno nuevo."
        )

    SECRET_PATH.parent.mkdir(parents=True, exist_ok=True)
    clave = secrets.token_urlsafe(32)
    try:
        descriptor = os.open(
            SECRET_PATH,
            os.O_CREAT | os.O_EXCL | os.O_WRONLY,
            0o600,
        )
    except FileExistsError:
        # Otro proceso lo creó al mismo tiempo; usamos ese valor.
        clave = SECRET_PATH.read_text(encoding="utf-8").strip()
        if len(clave) < 32:
            raise RuntimeError(
                f"El archivo de secreto {SECRET_PATH} no es válido. "
                "Restáuralo o elimínalo para generar uno nuevo."
            )
        return clave

    with os.fdopen(descriptor, "w", encoding="utf-8") as archivo:
        archivo.write(clave)
    try:
        os.chmod(SECRET_PATH, 0o600)
    except OSError:
        pass
    return clave


def _origenes_cors() -> list[str]:
    """Permite el frontend local y el origen opaco de Electron (file://)."""
    configurados = os.getenv(
        "VETSYS_CORS_ORIGINS",
        "null,file://,"
        "http://127.0.0.1:8765,http://localhost:8765,"
        "http://127.0.0.1:5500,http://localhost:5500",
    )
    return [origen.strip() for origen in configurados.split(",") if origen.strip()]


def _regex_origenes_cors() -> str:
    """Acepta cualquier puerto local, además de los orígenes configurados."""
    local = r"^(?:null|file://.*|https?://(?:127\.0\.0\.1|localhost)(?::\d+)?)$"
    personalizado = (os.getenv("VETSYS_CORS_ORIGIN_REGEX") or "").strip()
    if not personalizado:
        return local
    return rf"(?:{local})|(?:{personalizado})"


app = FastAPI(title="VetSys API", version="1.0")

limiter = Limiter(key_func=get_remote_address, headers_enabled=False)
app.state.limiter = limiter


@app.exception_handler(RateLimitExceeded)
async def limite_intentos_handler(request: Request, exc: RateLimitExceeded):
    return JSONResponse(
        status_code=429,
        content={
            "detail": "Demasiados intentos de inicio de sesión. Espera un minuto e inténtalo de nuevo."
        },
        headers={"Retry-After": "60"},
    )


ROLES_VALIDOS = ("ADMIN", "VETERINARIO", "RECEPCION", "INVENTARIO", "CAJERO")
ROLES_CLINICOS = ("ADMIN", "VETERINARIO")
ROLES_PACIENTES = ("ADMIN", "VETERINARIO", "RECEPCION")
ROLES_POS_CLIENTES = ("ADMIN", "CAJERO")
ROLES_AGENDA = ("ADMIN", "VETERINARIO", "RECEPCION")
ROLES_INVENTARIO = ("ADMIN", "INVENTARIO")
ROLES_PRODUCTOS_LECTURA = ("ADMIN", "INVENTARIO", "CAJERO")
ROLES_VENTAS = ("ADMIN", "CAJERO")
ROLES_CAJA = ("ADMIN", "CAJERO", "RECEPCION")
ROLES_DASHBOARD = ("ADMIN", "VETERINARIO", "RECEPCION", "INVENTARIO", "CAJERO")

# Dinero: se calcula siempre con Decimal y se redondea a centavos.
CENTAVOS = Decimal("0.01")
CERO_MONETARIO = Decimal("0.00")
MAX_MONETARIO = Decimal("99999999.99")


def _decimal_monetario(valor) -> Decimal:
    """Convierte de forma segura un valor monetario de la BD o API."""
    if valor is None:
        return CERO_MONETARIO
    if isinstance(valor, Decimal):
        return valor
    return Decimal(str(valor))


def _redondear_monetario(valor: Decimal) -> Decimal:
    return valor.quantize(CENTAVOS, rounding=ROUND_HALF_UP)


def _float_monetario(valor) -> Optional[float]:
    """Serializa un Decimal como número JSON sin exponer decimales basura."""
    if valor is None:
        return None
    return float(_redondear_monetario(_decimal_monetario(valor)))


# ==========================================
# RESPALDOS Y RESTAURACIÓN DE SQLITE
# ==========================================
MAX_RESPALDO_BYTES = 100 * 1024 * 1024
RESPALDO_MEDIA_TYPE = "application/vnd.sqlite3"
DB_FILE_LOCK = threading.Lock()


def _marca_tiempo() -> str:
    return datetime.now().strftime("%Y%m%d-%H%M%S")


def _ruta_respaldo_unica(prefijo: str) -> Path:
    """Genera un nombre de respaldo que no sobrescriba uno anterior."""
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    base = f"{prefijo}-{_marca_tiempo()}"
    candidato = BACKUP_DIR / f"{base}.db"
    contador = 1
    while candidato.exists():
        candidato = BACKUP_DIR / f"{base}-{contador}.db"
        contador += 1
    return candidato


def _verificar_integridad_sqlite(ruta: Path) -> None:
    conexion = sqlite3.connect(str(ruta), timeout=10)
    try:
        resultado = conexion.execute("PRAGMA integrity_check").fetchall()
    finally:
        conexion.close()
    if resultado != [("ok",)]:
        raise RuntimeError("El archivo no pasó la verificación de integridad de SQLite")


def _copia_segura_sqlite(origen: Path, destino: Path) -> None:
    """Copia una base SQLite con la API de respaldo, incluyendo el WAL."""
    if not origen.exists():
        raise FileNotFoundError(f"No se encontró la base de datos: {origen}")

    destino.parent.mkdir(parents=True, exist_ok=True)
    conexion_origen = sqlite3.connect(str(origen), timeout=15)
    conexion_destino = sqlite3.connect(str(destino), timeout=15)
    try:
        conexion_origen.backup(conexion_destino)
        conexion_destino.commit()
    except Exception:
        destino.unlink(missing_ok=True)
        raise
    finally:
        conexion_destino.close()
        conexion_origen.close()

    _verificar_integridad_sqlite(destino)


def _columnas_sqlite(conexion: sqlite3.Connection, tabla: str) -> set[str]:
    return {
        fila[1]
        for fila in conexion.execute(f'PRAGMA table_info("{tabla}")').fetchall()
    }


def _validar_base_restaurable(ruta: Path) -> None:
    """Comprueba que el archivo sea una base VetSys íntegra y restaurable."""
    try:
        tamano = ruta.stat().st_size
        with ruta.open("rb") as archivo:
            cabecera = archivo.read(16)
    except OSError as exc:
        raise HTTPException(status_code=400, detail="No se pudo leer el archivo enviado") from exc

    if tamano < 512:
        raise HTTPException(status_code=400, detail="El archivo está vacío o no es una base de datos válida")
    if tamano > MAX_RESPALDO_BYTES:
        raise HTTPException(
            status_code=400,
            detail="El respaldo supera el límite de 100 MB permitido para la restauración",
        )
    if cabecera != b"SQLite format 3\x00":
        raise HTTPException(status_code=400, detail="El archivo no es una base de datos SQLite válida")

    tablas_requeridas = {
        "usuarios": {"id", "nombre", "username", "password_hash", "rol"},
        "propietarios": {"id", "nombre", "apellido", "telefono"},
        "mascotas": {"id", "propietario_id", "nombre", "especie", "raza", "sexo"},
        "productos": {"id", "codigo", "nombre", "precio", "stock", "categoria"},
        "ventas": {"id", "idCliente", "metodoPago", "totalCobrado", "fechaVenta", "productos"},
        "consultas": {"id", "idPaciente", "fecha"},
        "citas": {"id", "paciente", "fecha", "hora", "tipo"},
        "configuracion": {
            "id", "nombreClinica", "direccion", "telefono",
            "veterinarioResponsable", "cedula", "impuestoIva",
        },
    }

    try:
        conexion = sqlite3.connect(str(ruta), timeout=10)
        try:
            resultado = conexion.execute("PRAGMA integrity_check").fetchall()
            if resultado != [("ok",)]:
                raise HTTPException(
                    status_code=400,
                    detail="El archivo no pasó la verificación de integridad de SQLite",
                )

            tablas = {
                fila[0]
                for fila in conexion.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'table'"
                ).fetchall()
            }
            faltantes = sorted(set(tablas_requeridas) - tablas)
            if faltantes:
                raise HTTPException(
                    status_code=400,
                    detail="El archivo no parece un respaldo de VetSys; faltan tablas: "
                    + ", ".join(faltantes),
                )

            for tabla, columnas in tablas_requeridas.items():
                disponibles = _columnas_sqlite(conexion, tabla)
                ausentes = sorted(columnas - disponibles)
                if ausentes:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            f"El archivo no tiene el esquema esperado de VetSys "
                            f"({tabla}: {', '.join(ausentes)})"
                        ),
                    )

            disparadores = conexion.execute(
                "SELECT name FROM sqlite_master WHERE type = 'trigger'"
            ).fetchall()
            if disparadores:
                raise HTTPException(
                    status_code=400,
                    detail="El respaldo contiene disparadores de base de datos no permitidos",
                )

            admins = conexion.execute(
                "SELECT COUNT(*) FROM usuarios WHERE UPPER(rol) = 'ADMIN' "
                "AND password_hash IS NOT NULL AND password_hash <> ''"
            ).fetchone()[0]
            if not admins:
                raise HTTPException(
                    status_code=400,
                    detail="El respaldo no contiene un administrador válido y no puede restaurarse",
                )
        finally:
            conexion.close()
    except HTTPException:
        raise
    except sqlite3.DatabaseError as exc:
        raise HTTPException(
            status_code=400,
            detail="El archivo no es una base de datos SQLite válida o está dañado",
        ) from exc
    except OSError as exc:
        raise HTTPException(status_code=400, detail="No se pudo leer el archivo enviado") from exc


def _checkpoint_sqlite(ruta: Path) -> None:
    """Fusiona el WAL en el archivo principal antes de reemplazarlo."""
    conexion = sqlite3.connect(str(ruta), timeout=15)
    try:
        conexion.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        conexion.commit()
    finally:
        conexion.close()


def _eliminar_wal_shm(ruta: Path) -> None:
    for sufijo in ("-wal", "-shm"):
        archivo = Path(f"{ruta}{sufijo}")
        try:
            archivo.unlink(missing_ok=True)
        except OSError as exc:
            raise RuntimeError(
                "No se pudo cerrar la base de datos para reemplazarla. "
                "Cierra otras ventanas de VetSys e inténtalo de nuevo."
            ) from exc


def _limpiar_temporal(ruta: Optional[Path]) -> None:
    if not ruta:
        return
    try:
        ruta.unlink(missing_ok=True)
    except OSError:
        pass


RUTAS_PUBLICAS = {
    "/api/login",
    "/api/health",
    "/api/setup/estado",
    "/api/setup/inicializar",
    "/api/licencia/estado",
    "/api/licencia/activar",
}

# La licencia no debe impedir activarse, iniciar sesión ni consultar salud.
METODOS_ESCRITURA = {"POST", "PUT", "PATCH", "DELETE"}


def _licencia_exenta(ruta: str) -> bool:
    return (
        ruta in {"/api/login", "/api/health", "/api/licencia/estado"}
        or ruta.startswith("/api/licencia/")
    )

# JWT firmados y con expiración. La clave se conserva en AppData.
SECRET_KEY = _cargar_secret_key()
JWT_ALGORITHM = "HS256"
JWT_DURACION_MINUTOS = int(os.getenv("VETSYS_TOKEN_MINUTOS", "480"))

# Límite adicional por usuario/IP: 5 fallos durante 15 minutos.
INTENTOS_LOGIN = {}
MAX_INTENTOS_LOGIN = 5
VENTANA_INTENTOS_SEGUNDOS = 15 * 60

# El setup se ejecuta una sola vez; el candado evita dos administradores
# concurrentes dentro del mismo proceso (el caso normal de VetSys Desktop).
SETUP_LOCK = threading.Lock()

# Argon2id para contraseñas nuevas. Los hashes SHA-256 antiguos se migran al iniciar sesión.
password_hasher = PasswordHasher()


def crear_token(usuario: UsuarioDB) -> tuple[str, int]:
    """Emite un JWT firmado con expiración y versión de sesión."""
    ahora = datetime.now(timezone.utc)
    expira = ahora + timedelta(minutes=JWT_DURACION_MINUTOS)
    payload = {
        "sub": str(usuario.id),
        "username": usuario.username,
        "rol": usuario.rol,
        "ver": int(usuario.token_version or 0),
        "jti": secrets.token_urlsafe(24),
        "iat": int(ahora.timestamp()),
        "exp": int(expira.timestamp()),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=JWT_ALGORITHM), payload["exp"]


def decodificar_token(token: str) -> dict:
    """Valida firma, expiración y campos mínimos del JWT."""
    return jwt.decode(
        token,
        SECRET_KEY,
        algorithms=[JWT_ALGORITHM],
        options={"require": ["exp", "iat", "sub", "jti"]},
    )


@app.middleware("http")
async def verificar_sesion(request: Request, call_next):
    """Bloquea escrituras sin licencia (402) y valida el JWT enrutado."""
    ruta = request.url.path
    if (
        request.method.upper() in METODOS_ESCRITURA
        and ruta.startswith("/api")
        and not _licencia_exenta(ruta)
    ):
        try:
            estado = estado_licencia()
        except Exception:
            logger.exception("No se pudo verificar la licencia antes de una escritura")
            estado = {
                "activa": False,
                "estado": "error",
                "mensaje": "No se pudo verificar la licencia de VetSys.",
            }
        if not estado.get("activa"):
            return JSONResponse(
                status_code=402,
                content={
                    "detail": estado.get("mensaje")
                    or "Licencia inactiva o expirada. Active VetSys para continuar.",
                    "estado": estado.get("estado") or "inactiva",
                    "licencia": estado,
                },
            )

    if request.method == "OPTIONS" or not ruta.startswith("/api") or ruta in RUTAS_PUBLICAS:
        return await call_next(request)

    cabecera = request.headers.get("Authorization", "")
    token = cabecera[7:] if cabecera.startswith("Bearer ") else ""
    try:
        payload = decodificar_token(token)
        usuario_id = int(payload["sub"])
        version_token = int(payload.get("ver", 0))
    except (jwt.PyJWTError, KeyError, TypeError, ValueError):
        return JSONResponse(
            status_code=401,
            content={"detail": "Sesión no válida o expirada. Inicia sesión de nuevo."},
        )

    db = SessionLocal()
    try:
        revocado = db.query(TokenRevocadoDB).filter(
            TokenRevocadoDB.jti == payload["jti"]
        ).first()
        usuario = db.query(UsuarioDB).filter(UsuarioDB.id == usuario_id).first()
        if revocado or not usuario or int(usuario.token_version or 0) != version_token:
            return JSONResponse(
                status_code=401,
                content={"detail": "Sesión no válida o expirada. Inicia sesión de nuevo."},
            )
    finally:
        db.close()

    request.state.usuario_id = usuario_id
    request.state.jwt_payload = payload
    request.state.jti = payload["jti"]
    request.state.jwt_exp = int(payload["exp"])
    return await call_next(request)


@app.middleware("http")
async def cabeceras_seguridad(request: Request, call_next):
    """Cabeceras defensivas básicas para el frontend y la API."""
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


# Se agrega al final para que envuelva también las respuestas 401/403.
app.add_middleware(
    CORSMiddleware,
    allow_origins=_origenes_cors(),
    allow_origin_regex=_regex_origenes_cors(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=["Content-Disposition"],
)


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.on_event("startup")
def validar_licencia_al_iniciar():
    """Registra el estado de la licencia al arrancar FastAPI."""
    estado = estado_licencia()
    if estado.get("activa"):
        licencia = estado.get("licencia") or {}
        logger.info(
            "Licencia activa: clinica=%s, hardware=%s, expira=%s, max_usuarios=%s",
            licencia.get("clinica"),
            licencia.get("hardware_id"),
            licencia.get("expiracion"),
            licencia.get("max_usuarios"),
        )
    else:
        logger.warning(
            "Licencia no activa (%s): %s. Las escrituras responderán HTTP 402.",
            estado.get("estado"),
            estado.get("mensaje"),
        )


@app.get("/api/licencia/estado")
def obtener_estado_licencia():
    """Estado público de la licencia para la pantalla de activación."""
    return estado_licencia()


async def _contenido_licencia_desde_request(request: Request) -> str | bytes:
    """Acepta un .lic multipart, JSON {licencia/base64}, texto o Base64."""
    tipo = (request.headers.get("content-type") or "").lower()
    if tipo.startswith("multipart/form-data") or tipo.startswith(
        "application/x-www-form-urlencoded"
    ):
        try:
            formulario = await request.form()
        except Exception as exc:
            raise HTTPException(
                status_code=400,
                detail="No se pudo leer el archivo o formulario de licencia.",
            ) from exc
        archivo = formulario.get("archivo")
        if archivo is None:
            archivo = formulario.get("licencia")
        if archivo is None:
            archivo = formulario.get("file")
        if archivo is None:
            raise HTTPException(
                status_code=422,
                detail="Adjunta un archivo vetsys.lic o pega la llave de activación.",
            )
        if hasattr(archivo, "read"):
            contenido = await archivo.read(MAX_LICENSE_BYTES + 1)
            if len(contenido) > MAX_LICENSE_BYTES:
                raise HTTPException(
                    status_code=413,
                    detail="La licencia supera el tamaño máximo permitido.",
                )
            return contenido
        return str(archivo)

    if tipo.startswith("application/json"):
        try:
            datos = await request.json()
        except Exception as exc:
            raise HTTPException(
                status_code=400,
                detail="El cuerpo JSON de la activación no es válido.",
            ) from exc
        if not isinstance(datos, dict):
            raise HTTPException(status_code=400, detail="La licencia debe ser texto.")
        for campo in ("licencia", "base64", "archivo", "contenido"):
            valor = datos.get(campo)
            if isinstance(valor, str) and valor.strip():
                return valor
        raise HTTPException(
            status_code=422,
            detail="Envía la licencia en el campo 'licencia' o 'base64'.",
        )

    cuerpo = await request.body()
    if len(cuerpo) > MAX_LICENSE_BYTES:
        raise HTTPException(
            status_code=413,
            detail="La licencia supera el tamaño máximo permitido.",
        )
    if not cuerpo.strip():
        raise HTTPException(status_code=400, detail="La licencia está vacía.")
    return cuerpo


@app.post("/api/licencia/activar")
async def activar_licencia_api(request: Request):
    """Valida una licencia firmada y la guarda en AppData/vetsys.lic."""
    contenido = await _contenido_licencia_desde_request(request)
    try:
        estado = activar_licencia(contenido)
    except LicenciaError as exc:
        logger.warning("Activación de licencia rechazada (%s): %s", exc.estado, exc)
        codigo = 500 if exc.estado == "error" else 400
        raise HTTPException(status_code=codigo, detail=str(exc)) from exc
    logger.info(
        "Licencia activada para %s en hardware %s (expira %s)",
        (estado.get("licencia") or {}).get("clinica"),
        estado.get("hardware_id"),
        (estado.get("licencia") or {}).get("expiracion"),
    )
    return {"ok": True, **estado}


def _es_hash_sha256(hash_guardado: str) -> bool:
    return bool(re.fullmatch(r"[0-9a-fA-F]{64}", hash_guardado or ""))


def hash_password(password: str) -> str:
    """Genera un hash Argon2id con sal incorporada."""
    return password_hasher.hash(password)


def verificar_password(password: str, hash_guardado: str) -> bool:
    """Acepta Argon2id y, temporalmente, los hashes SHA-256 antiguos."""
    if not hash_guardado:
        return False
    if _es_hash_sha256(hash_guardado):
        calculado = hashlib.sha256(password.encode("utf-8")).hexdigest()
        return hmac.compare_digest(calculado, hash_guardado.lower())
    try:
        return password_hasher.verify(hash_guardado, password)
    except Exception:
        return False


def password_necesita_rehash(hash_guardado: str) -> bool:
    if _es_hash_sha256(hash_guardado):
        return True
    try:
        return password_hasher.check_needs_rehash(hash_guardado)
    except Exception:
        return True


def validar_password(password: str):
    if len(password) < 8:
        raise HTTPException(status_code=400, detail="La contraseña debe tener al menos 8 caracteres")
    if not any(caracter.isalpha() for caracter in password) or not any(
        caracter.isdigit() for caracter in password
    ):
        raise HTTPException(status_code=400, detail="La contraseña debe incluir letras y números")


def _clave_intentos(request: Request, username: str) -> str:
    ip = request.client.host if request.client else "local"
    return f"{ip}|{(username or '').strip().lower()}"


def _login_bloqueado(clave: str) -> bool:
    datos = INTENTOS_LOGIN.get(clave)
    if not datos:
        return False
    if datos["expira"] < time.time():
        INTENTOS_LOGIN.pop(clave, None)
        return False
    return datos["intentos"] >= MAX_INTENTOS_LOGIN


def _registrar_intento_fallido(clave: str):
    ahora = time.time()
    datos = INTENTOS_LOGIN.get(clave)
    if not datos or datos["expira"] < ahora:
        datos = {"intentos": 0, "expira": ahora + VENTANA_INTENTOS_SEGUNDOS}
    datos["intentos"] += 1
    INTENTOS_LOGIN[clave] = datos


def _limpiar_intentos(clave: str):
    INTENTOS_LOGIN.pop(clave, None)

# ==========================================
# MODELOS DE DATOS (PYDANTIC)
# ==========================================
class ExpedienteDTO(BaseModel):
    duenoNombre: str
    duenoApellido: str
    duenoTelefono: str
    duenoCorreo: Optional[str] = ""
    duenoDireccion: Optional[str] = ""
    mascotaNombre: str
    mascotaEspecie: str
    mascotaRaza: Optional[str] = ""
    mascotaSexo: Optional[str] = "M"

class ConsultaDTO(BaseModel):
    idPaciente: int
    peso: float
    temperatura: float
    frecuenciaCardiaca: Optional[int] = None
    frecuenciaRespiratoria: Optional[int] = None
    motivo: str
    diagnostico: str
    tratamiento: str
    fecha: str

class AplicacionDTO(BaseModel):
    idPaciente: int
    nombre: str
    fecha: str
    proximaDosis: Optional[str] = None
    notas: Optional[str] = ""

class VentaItemDTO(BaseModel):
    id: int
    cantidad: int
    # El precio que envíe el cliente se ignora: siempre se usa el de la BD.
    precio: Optional[Decimal] = None


class VentaDTO(BaseModel):
    idCliente: str
    metodoPago: str
    totalCobrado: Optional[Decimal] = None
    fechaVenta: Optional[str] = None
    productos: List[VentaItemDTO]


class AbrirCajaDTO(BaseModel):
    fondo_inicial: Decimal


class MovimientoCajaDTO(BaseModel):
    tipo: str
    monto: Decimal
    concepto: str


class CerrarCajaDTO(BaseModel):
    efectivo_contado: Decimal
    observaciones_cierre: Optional[str] = ""


class CitaDTO(BaseModel):
    paciente: Optional[str] = ""
    mascotaId: Optional[int] = None
    fecha: str
    hora: str
    tipo: str
    motivo: Optional[str] = ""

class ProductoDTO(BaseModel):
    codigo: str
    nombre: str
    precio: Decimal
    stock: int
    categoria: str
    precioCompra: Optional[Decimal] = None
    stockMinimo: Optional[int] = 5

class HospitalizarDTO(BaseModel):
    mascotaId: int
    jaula: str
    motivoIngreso: str

class MonitoreoDTO(BaseModel):
    hospitalizacionId: int
    temperatura: Optional[float] = None
    frecuenciaCardiaca: Optional[int] = None
    frecuenciaRespiratoria: Optional[int] = None
    medicamentoAplicado: Optional[str] = ""
    observaciones: Optional[str] = ""     

# ==========================================
# CONEXIÓN A LA BD
# ==========================================
def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def usuario_actual(request: Request, db: Session = Depends(get_db)):
    """Devuelve el usuario dueño del token o corta la petición."""
    usuario_id = getattr(request.state, "usuario_id", None)
    usuario = db.query(UsuarioDB).filter(UsuarioDB.id == usuario_id).first() if usuario_id else None
    if not usuario:
        raise HTTPException(status_code=401, detail="Sesión no válida. Inicia sesión de nuevo.")
    return usuario


def requiere_admin(usuario: UsuarioDB = Depends(usuario_actual)):
    if usuario.rol != "ADMIN":
        raise HTTPException(status_code=403, detail="Solo un administrador puede realizar esta acción")
    return usuario


def requiere_roles(*roles):
    """Crea una dependencia que exige uno de los roles indicados."""
    roles_permitidos = tuple(roles)

    def verificador(usuario: UsuarioDB = Depends(usuario_actual)):
        if usuario.rol not in roles_permitidos:
            raise HTTPException(
                status_code=403,
                detail="No tienes permisos para acceder a este recurso",
            )
        return usuario

    return verificador


def _auditar(
    db: Session,
    usuario: Optional[UsuarioDB],
    accion: str,
    entidad: str,
    detalle: str = "",
):
    """Agrega la bitácora a la misma transacción de la operación."""
    db.add(
        AuditoriaDB(
            usuario=usuario.username if usuario else "sistema",
            rol=usuario.rol if usuario else "SISTEMA",
            accion=accion.upper(),
            entidad=entidad.upper(),
            detalle=(detalle or "")[:4000],
        )
    )


def serializar_producto(producto: ProductoDB, incluir_costo: bool = False) -> dict:
    """Evita exponer el costo de compra a roles que no lo necesitan."""
    datos = {
        "id": producto.id,
        "codigo": producto.codigo,
        "nombre": producto.nombre,
        "precio": _float_monetario(producto.precio),
        "stock": producto.stock,
        "categoria": producto.categoria,
        "stockMinimo": producto.stockMinimo,
    }
    if incluir_costo:
        datos["precioCompra"] = _float_monetario(producto.precioCompra)
    return datos


def serializar_mascota(m: MascotaDB) -> dict:
    """Devuelve el formato plano que espera el frontend."""
    p = m.propietario
    return {
        "idMascota": m.id,
        "codigoExpediente": m.codigoExpediente,
        "mascotaNombre": m.nombre,
        "mascotaEspecie": m.especie,
        "mascotaRaza": m.raza,
        "mascotaSexo": m.sexo,
        "duenoNombre": p.nombre if p else "",
        "duenoApellido": p.apellido if p else "",
        "duenoTelefono": p.telefono if p else "",
        "duenoCorreo": p.correo if p else "",
        "duenoDireccion": p.direccion if p else "",
    }


# ==========================================
# ENDPOINTS: EXPEDIENTES (Refactorizados a 2 tablas)
# ==========================================
@app.get("/api/expedientes")
def obtener_expedientes(
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_PACIENTES)),
):
    mascotas = (
        db.query(MascotaDB)
        .filter(MascotaDB.activo.is_(True))
        .order_by(MascotaDB.id.desc())
        .offset(skip)
        .limit(limit)
        .all()
    )
    return [serializar_mascota(m) for m in mascotas]

@app.get("/api/expedientes/buscar")
def buscar_expedientes(query: str, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_PACIENTES))):
    q = f"%{query}%"
    mascotas = db.query(MascotaDB).join(PropietarioDB).filter(
        MascotaDB.activo.is_(True),
        MascotaDB.nombre.ilike(q)
        | MascotaDB.codigoExpediente.ilike(q)
        | PropietarioDB.nombre.ilike(q)
        | PropietarioDB.apellido.ilike(q)
        | PropietarioDB.telefono.ilike(q)
    ).all()
    return [serializar_mascota(m) for m in mascotas]

@app.post("/api/expedientes")
def crear_expediente(dto: ExpedienteDTO, db: Session = Depends(get_db), usuario: UsuarioDB = Depends(requiere_roles("ADMIN", "VETERINARIO", "RECEPCION"))):
    _validar_datos_expediente(dto)

    try:
        # 1. Creamos al dueño en su propia tabla
        nuevo_propietario = PropietarioDB(
            nombre=dto.duenoNombre.strip(),
            apellido=dto.duenoApellido.strip(),
            telefono=dto.duenoTelefono.strip(),
            correo=(dto.duenoCorreo or "").strip(),
            direccion=(dto.duenoDireccion or "").strip()
        )
        db.add(nuevo_propietario)
        db.flush()  # Obtenemos el ID sin cerrar la transacción

        # 2. Creamos a la mascota y la enlazamos con su dueño
        nueva_mascota = MascotaDB(
            propietario_id=nuevo_propietario.id,
            codigoExpediente=None,
            nombre=dto.mascotaNombre.strip(),
            especie=dto.mascotaEspecie.strip(),
            raza=(dto.mascotaRaza or "").strip(),
            sexo=(dto.mascotaSexo or "M").strip() or "M",
            activo=True,
        )
        db.add(nueva_mascota)
        db.flush()

        # 3. Código basado en el ID real: evita colisiones si se borran registros
        nueva_mascota.codigoExpediente = f"EXP-{nueva_mascota.id:04d}"
        _auditar(
            db,
            usuario,
            "CREAR",
            "EXPEDIENTE",
            f"idMascota={nueva_mascota.id}; dueno={nuevo_propietario.nombre} {nuevo_propietario.apellido}; mascota={nueva_mascota.nombre}",
        )
        db.commit()
        db.refresh(nueva_mascota)
        db.refresh(nuevo_propietario)
    except Exception:
        db.rollback()
        raise

    return {
        "idMascota": nueva_mascota.id,
        "codigoExpediente": nueva_mascota.codigoExpediente,
        "mensaje": "Expediente creado con éxito"
    }

@app.get("/api/expedientes/{id_mascota}")
def obtener_expediente_por_id(id_mascota: int, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_PACIENTES))):
    m = (
        db.query(MascotaDB)
        .filter(MascotaDB.id == id_mascota, MascotaDB.activo.is_(True))
        .first()
    )
    if not m:
        raise HTTPException(status_code=404, detail="Paciente no encontrado")
    return serializar_mascota(m)


def _validar_datos_expediente(dto: ExpedienteDTO):
    obligatorios = [
        dto.duenoNombre,
        dto.duenoApellido,
        dto.duenoTelefono,
        dto.mascotaNombre,
        dto.mascotaEspecie,
    ]
    if any(not (campo or "").strip() for campo in obligatorios):
        raise HTTPException(
            status_code=400,
            detail="Dueño, teléfono, mascota y especie son obligatorios",
        )


@app.put("/api/expedientes/{id_mascota}")
def actualizar_expediente(
    id_mascota: int,
    dto: ExpedienteDTO,
    db: Session = Depends(get_db),
    usuario: UsuarioDB = Depends(requiere_roles("ADMIN", "VETERINARIO", "RECEPCION")),
):
    """Actualiza los datos del propietario y de la mascota de un expediente."""
    mascota = (
        db.query(MascotaDB)
        .filter(MascotaDB.id == id_mascota, MascotaDB.activo.is_(True))
        .first()
    )
    if not mascota:
        raise HTTPException(status_code=404, detail="Paciente no encontrado")

    _validar_datos_expediente(dto)
    propietario = mascota.propietario
    if not propietario:
        raise HTTPException(status_code=409, detail="El expediente no tiene propietario asociado")

    try:
        propietario.nombre = dto.duenoNombre.strip()
        propietario.apellido = dto.duenoApellido.strip()
        propietario.telefono = dto.duenoTelefono.strip()
        propietario.correo = (dto.duenoCorreo or "").strip()
        propietario.direccion = (dto.duenoDireccion or "").strip()

        mascota.nombre = dto.mascotaNombre.strip()
        mascota.especie = dto.mascotaEspecie.strip()
        mascota.raza = (dto.mascotaRaza or "").strip()
        mascota.sexo = (dto.mascotaSexo or "M").strip() or "M"

        _auditar(
            db,
            usuario,
            "ACTUALIZAR",
            "EXPEDIENTE",
            (
                f"idMascota={mascota.id}; codigo={mascota.codigoExpediente}; "
                f"dueno={propietario.nombre} {propietario.apellido}; "
                f"mascota={mascota.nombre}"
            ),
        )
        db.commit()
        db.refresh(mascota)
        db.refresh(propietario)
    except Exception:
        db.rollback()
        raise

    return serializar_mascota(mascota)


@app.delete("/api/expedientes/{id_mascota}")
def dar_baja_expediente(
    id_mascota: int,
    db: Session = Depends(get_db),
    usuario: UsuarioDB = Depends(requiere_roles("ADMIN", "VETERINARIO", "RECEPCION")),
):
    """Aplica baja lógica: oculta la mascota sin borrar su historial clínico."""
    mascota = (
        db.query(MascotaDB)
        .filter(MascotaDB.id == id_mascota, MascotaDB.activo.is_(True))
        .first()
    )
    if not mascota:
        raise HTTPException(status_code=404, detail="Paciente no encontrado")

    mascota.activo = False
    _auditar(
        db,
        usuario,
        "ELIMINAR",
        "EXPEDIENTE",
        (
            f"idMascota={mascota.id}; codigo={mascota.codigoExpediente}; "
            f"mascota={mascota.nombre}; baja logica"
        ),
    )
    db.commit()
    return {
        "mensaje": "Expediente dado de baja",
        "idMascota": mascota.id,
    }


@app.get("/api/pos/clientes")
def obtener_clientes_pos(
    q: Optional[str] = Query(None, max_length=100),
    limit: int = Query(200, ge=1, le=500),
    db: Session = Depends(get_db),
    _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_POS_CLIENTES)),
):
    """Datos mínimos para asociar una venta sin exponer el expediente clínico."""
    consulta = db.query(MascotaDB).join(
        PropietarioDB, MascotaDB.propietario_id == PropietarioDB.id
    ).filter(MascotaDB.activo.is_(True))
    texto = (q or "").strip()
    if texto:
        patron = f"%{texto}%"
        consulta = consulta.filter(
            MascotaDB.nombre.ilike(patron)
            | PropietarioDB.nombre.ilike(patron)
            | PropietarioDB.apellido.ilike(patron)
        )

    mascotas = (
        consulta.order_by(MascotaDB.nombre.asc(), MascotaDB.id.asc())
        .limit(limit)
        .all()
    )
    return [
        {
            "idMascota": mascota.id,
            "mascotaNombre": mascota.nombre,
            "duenoNombre": " ".join(
                parte
                for parte in (
                    mascota.propietario.nombre if mascota.propietario else "",
                    mascota.propietario.apellido if mascota.propietario else "",
                )
                if parte
            ).strip(),
        }
        for mascota in mascotas
    ]

# ==========================================
# ENDPOINTS: INVENTARIO Y PRODUCTOS
# ==========================================
@app.get("/api/productos")
def obtener_productos(db: Session = Depends(get_db), usuario: UsuarioDB = Depends(requiere_roles(*ROLES_PRODUCTOS_LECTURA))):
    incluir_costo = usuario.rol in ROLES_INVENTARIO
    return [serializar_producto(producto, incluir_costo) for producto in db.query(ProductoDB).all()]

@app.get("/api/productos/{producto_id}")
def obtener_producto(producto_id: int, db: Session = Depends(get_db), usuario: UsuarioDB = Depends(requiere_roles(*ROLES_PRODUCTOS_LECTURA))):
    producto = db.query(ProductoDB).filter(ProductoDB.id == producto_id).first()
    if not producto:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    return serializar_producto(producto, usuario.rol in ROLES_INVENTARIO)

def validar_producto(dto: ProductoDTO):
    if not dto.codigo.strip() or not dto.nombre.strip():
        raise HTTPException(status_code=400, detail="El código y el nombre son obligatorios")
    if not dto.precio.is_finite() or dto.precio < CERO_MONETARIO:
        raise HTTPException(status_code=400, detail="El precio no puede ser negativo")
    if dto.precio > MAX_MONETARIO:
        raise HTTPException(status_code=400, detail="El precio excede el máximo permitido")
    if dto.stock < 0:
        raise HTTPException(status_code=400, detail="El stock no puede ser negativo")
    if dto.precioCompra is not None:
        if not dto.precioCompra.is_finite() or dto.precioCompra < CERO_MONETARIO:
            raise HTTPException(status_code=400, detail="El precio de compra no puede ser negativo")
        if dto.precioCompra > MAX_MONETARIO:
            raise HTTPException(status_code=400, detail="El precio de compra excede el máximo permitido")
    if dto.stockMinimo is not None and dto.stockMinimo < 0:
        raise HTTPException(status_code=400, detail="El stock mínimo no puede ser negativo")

@app.post("/api/productos")
def crear_producto(dto: ProductoDTO, db: Session = Depends(get_db), usuario: UsuarioDB = Depends(requiere_roles(*ROLES_INVENTARIO))):
    validar_producto(dto)
    datos = dto.model_dump()
    datos["codigo"] = dto.codigo.strip()
    datos["nombre"] = dto.nombre.strip()
    datos["precio"] = _redondear_monetario(dto.precio)
    datos["precioCompra"] = (
        _redondear_monetario(dto.precioCompra)
        if dto.precioCompra is not None
        else None
    )
    if db.query(ProductoDB).filter(ProductoDB.codigo == datos["codigo"]).first():
        raise HTTPException(status_code=400, detail="Ya existe un producto con ese código")
    nuevo_prod = ProductoDB(**datos)
    db.add(nuevo_prod)
    db.flush()
    _auditar(
        db,
        usuario,
        "CREAR",
        "PRODUCTO",
        f"id={nuevo_prod.id}; codigo={nuevo_prod.codigo}; nombre={nuevo_prod.nombre}; stock={nuevo_prod.stock}",
    )
    db.commit()
    db.refresh(nuevo_prod)
    return serializar_producto(nuevo_prod, True)

@app.put("/api/productos/{producto_id}")
def actualizar_producto(producto_id: int, dto: ProductoDTO, db: Session = Depends(get_db), usuario: UsuarioDB = Depends(requiere_roles(*ROLES_INVENTARIO))):
    producto = db.query(ProductoDB).filter(ProductoDB.id == producto_id).first()
    if not producto:
        raise HTTPException(status_code=404, detail="Producto no encontrado")

    validar_producto(dto)
    datos = dto.model_dump()
    datos["codigo"] = dto.codigo.strip()
    datos["nombre"] = dto.nombre.strip()
    datos["precio"] = _redondear_monetario(dto.precio)
    datos["precioCompra"] = (
        _redondear_monetario(dto.precioCompra)
        if dto.precioCompra is not None
        else None
    )
    duplicado = db.query(ProductoDB).filter(
        ProductoDB.codigo == datos["codigo"],
        ProductoDB.id != producto_id
    ).first()
    if duplicado:
        raise HTTPException(status_code=400, detail="Ya existe otro producto con ese código")

    for campo, valor in datos.items():
        setattr(producto, campo, valor)
    _auditar(
        db,
        usuario,
        "ACTUALIZAR",
        "PRODUCTO",
        f"id={producto.id}; codigo={producto.codigo}; nombre={producto.nombre}; stock={producto.stock}",
    )
    db.commit()
    db.refresh(producto)
    return serializar_producto(producto, True)

@app.delete("/api/productos/{producto_id}")
def eliminar_producto(producto_id: int, db: Session = Depends(get_db), usuario: UsuarioDB = Depends(requiere_roles(*ROLES_INVENTARIO))):
    producto = db.query(ProductoDB).filter(ProductoDB.id == producto_id).first()
    if not producto:
        raise HTTPException(status_code=404, detail="Producto no encontrado")
    _auditar(
        db,
        usuario,
        "ELIMINAR",
        "PRODUCTO",
        f"id={producto.id}; codigo={producto.codigo}; nombre={producto.nombre}",
    )
    db.delete(producto)
    db.commit()
    return {"mensaje": "Producto eliminado"}

# ==========================================
# ENDPOINTS: HISTORIAL CLÍNICO Y CONSULTAS
# ==========================================
def validar_paciente(id_paciente: int, db: Session):
    if not db.query(MascotaDB).filter(
        MascotaDB.id == id_paciente,
        MascotaDB.activo.is_(True),
    ).first():
        raise HTTPException(status_code=404, detail="Paciente no encontrado")

@app.get("/api/consultas/paciente/{id_paciente}")
def obtener_consultas(id_paciente: int, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS))):
    return db.query(ConsultaDB).filter(ConsultaDB.idPaciente == id_paciente).all()

@app.post("/api/consultas")
def registrar_consulta(dto: ConsultaDTO, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS))):
    validar_paciente(dto.idPaciente, db)
    nueva_consulta = ConsultaDB(**dto.model_dump())
    db.add(nueva_consulta)
    db.commit()
    db.refresh(nueva_consulta)
    return nueva_consulta

@app.get("/api/vacunas/paciente/{id_paciente}")
def obtener_vacunas(id_paciente: int, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS))):
    return db.query(VacunaDB).filter(VacunaDB.idPaciente == id_paciente).all()

@app.post("/api/vacunas")
def registrar_vacuna(dto: AplicacionDTO, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS))):
    validar_paciente(dto.idPaciente, db)
    nueva_vacuna = VacunaDB(**dto.model_dump())
    db.add(nueva_vacuna)
    db.commit()
    db.refresh(nueva_vacuna)
    return nueva_vacuna

# === ERROR CORREGIDO ===
@app.get("/api/desparasitantes/paciente/{id_paciente}")
def obtener_desparasitantes(id_paciente: int, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS))):
    return db.query(DesparasitanteDB).filter(DesparasitanteDB.idPaciente == id_paciente).all()

@app.post("/api/desparasitantes")
def registrar_desparasitante(dto: AplicacionDTO, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS))):
    validar_paciente(dto.idPaciente, db)
    nuevo_desp = DesparasitanteDB(**dto.model_dump())
    db.add(nuevo_desp)
    db.commit()
    db.refresh(nuevo_desp)
    return nuevo_desp

@app.get("/api/consultas")
def obtener_todas_consultas(
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    fecha_inicio: Optional[str] = Query(None),
    fecha_fin: Optional[str] = Query(None),
    fechaInicio: Optional[str] = Query(None, include_in_schema=False),
    fechaFin: Optional[str] = Query(None, include_in_schema=False),
    db: Session = Depends(get_db),
    _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS)),
):
    inicio, fin = _resolver_parametros_fecha(
        fecha_inicio, fecha_fin, fechaInicio, fechaFin
    )
    consulta = db.query(ConsultaDB)
    if inicio:
        consulta = consulta.filter(ConsultaDB.fecha >= inicio)
    if fin:
        dia_siguiente = (
            datetime.strptime(fin, "%Y-%m-%d").date() + timedelta(days=1)
        ).isoformat()
        consulta = consulta.filter(ConsultaDB.fecha < dia_siguiente)
    return (
        consulta
        .order_by(ConsultaDB.id.desc())
        .offset(skip)
        .limit(limit)
        .all()
    )

# ==========================================
# ENDPOINTS: PUNTO DE VENTA
# ==========================================
def _obtener_turno_abierto(db: Session) -> Optional[TurnoCajaDB]:
    return (
        db.query(TurnoCajaDB)
        .filter(TurnoCajaDB.estado == "ABIERTA")
        .order_by(TurnoCajaDB.id.desc())
        .first()
    )


@app.post("/api/ventas")
def registrar_venta(dto: VentaDTO, db: Session = Depends(get_db), usuario: UsuarioDB = Depends(requiere_roles(*ROLES_VENTAS))):
    if not (dto.idCliente or "").strip() or not (dto.metodoPago or "").strip():
        raise HTTPException(status_code=400, detail="El cliente y el método de pago son obligatorios")
    if not dto.productos:
        raise HTTPException(status_code=400, detail="La venta no tiene productos")

    turno_abierto = _obtener_turno_abierto(db)
    if not turno_abierto:
        raise HTTPException(
            status_code=400,
            detail="La caja está cerrada. Abre un turno de caja antes de cobrar.",
        )

    # Agrupamos por producto para que un carrito manipulado no evada el stock.
    cantidades = {}
    for item in dto.productos:
        if item.cantidad <= 0:
            raise HTTPException(status_code=400, detail="Las cantidades deben ser mayores a cero")
        cantidades[item.id] = cantidades.get(item.id, 0) + item.cantidad

    productos_db = {}
    detalle = []
    total = CERO_MONETARIO

    # Primero validamos TODO el carrito; si algo falla, no se descuenta nada.
    for producto_id, cantidad in cantidades.items():
        producto = db.query(ProductoDB).filter(ProductoDB.id == producto_id).first()
        if not producto:
            raise HTTPException(status_code=404, detail=f"Producto {producto_id} no encontrado")
        if producto.stock < cantidad:
            raise HTTPException(
                status_code=400,
                detail=f"Stock insuficiente de {producto.nombre}. Disponible: {producto.stock}"
            )

        precio_unitario = _redondear_monetario(_decimal_monetario(producto.precio))
        subtotal = _redondear_monetario(
            precio_unitario * Decimal(cantidad)
        )
        total += subtotal
        productos_db[producto_id] = producto
        detalle.append({
            "id": producto.id,
            "nombre": producto.nombre,
            "cantidad": cantidad,
            "precio": float(precio_unitario),
            "subtotal": float(subtotal),
        })

    total = _redondear_monetario(total)
    fecha_venta = datetime.now().isoformat(timespec="seconds")

    try:
        for producto_id, cantidad in cantidades.items():
            productos_db[producto_id].stock -= cantidad

        nueva_venta = VentaDB(
            idCliente=dto.idCliente,
            metodoPago=dto.metodoPago,
            totalCobrado=total,  # El servidor manda: se ignora el total del cliente
            fechaVenta=fecha_venta,
            productos=json.dumps(detalle, ensure_ascii=False),
            turno_id=turno_abierto.id,
            estado="COMPLETADA",
            monto_devuelto=CERO_MONETARIO,
        )
        db.add(nueva_venta)
        db.flush()
        _auditar(
            db,
            usuario,
            "CREAR",
            "VENTA",
            f"id={nueva_venta.id}; turno_id={turno_abierto.id}; cliente={dto.idCliente}; metodo={dto.metodoPago}; total={total}; partidas={len(detalle)}",
        )
        db.commit()
        db.refresh(nueva_venta)
    except Exception:
        db.rollback()
        raise

    return {
        "id": nueva_venta.id,
        "idCliente": nueva_venta.idCliente,
        "metodoPago": nueva_venta.metodoPago,
        "totalCobrado": _float_monetario(nueva_venta.totalCobrado),
        "fechaVenta": nueva_venta.fechaVenta,
        "productos": detalle,
        "turno_id": nueva_venta.turno_id,
        "estado": nueva_venta.estado,
        "monto_devuelto": _float_monetario(nueva_venta.monto_devuelto),
    }

def _normalizar_rango_fechas(fecha_inicio: Optional[str], fecha_fin: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    """Valida el formato AAAA-MM-DD y que el rango no esté invertido."""
    inicio = fin = None
    try:
        if fecha_inicio:
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", fecha_inicio):
                raise ValueError
            inicio = datetime.strptime(fecha_inicio, "%Y-%m-%d").date()
        if fecha_fin:
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", fecha_fin):
                raise ValueError
            fin = datetime.strptime(fecha_fin, "%Y-%m-%d").date()
    except ValueError:
        raise HTTPException(status_code=400, detail="Las fechas deben usar el formato AAAA-MM-DD")
    if inicio and fin and inicio > fin:
        raise HTTPException(status_code=400, detail="La fecha inicial no puede ser mayor que la final")
    return (
        inicio.isoformat() if inicio else None,
        fin.isoformat() if fin else None,
    )


def _resolver_parametros_fecha(
    fecha_inicio: Optional[str],
    fecha_fin: Optional[str],
    fechaInicio: Optional[str] = None,
    fechaFin: Optional[str] = None,
) -> tuple[Optional[str], Optional[str]]:
    """Acepta fecha_inicio/fecha_fin y conserva los alias antiguos camelCase."""
    if fecha_inicio and fechaInicio and fecha_inicio != fechaInicio:
        raise HTTPException(
            status_code=400,
            detail="Usa un solo formato para la fecha inicial: fecha_inicio o fechaInicio",
        )
    if fecha_fin and fechaFin and fecha_fin != fechaFin:
        raise HTTPException(
            status_code=400,
            detail="Usa un solo formato para la fecha final: fecha_fin o fechaFin",
        )
    return _normalizar_rango_fechas(
        fecha_inicio or fechaInicio,
        fecha_fin or fechaFin,
    )


def _ventas_en_rango(db: Session, fecha_inicio: Optional[str], fecha_fin: Optional[str]):
    """Filtra ventas con extremos inclusivos; la fecha final abarca todo el día."""
    inicio, fin = _normalizar_rango_fechas(fecha_inicio, fecha_fin)
    consulta = db.query(VentaDB)
    if inicio:
        consulta = consulta.filter(VentaDB.fechaVenta >= inicio)
    if fin:
        dia_siguiente = (datetime.strptime(fin, "%Y-%m-%d").date() + timedelta(days=1)).isoformat()
        consulta = consulta.filter(VentaDB.fechaVenta < dia_siguiente)
    return consulta, inicio, fin


@app.get("/api/ventas")
def obtener_todas_ventas(
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    fecha_inicio: Optional[str] = Query(None),
    fecha_fin: Optional[str] = Query(None),
    fechaInicio: Optional[str] = Query(None, include_in_schema=False),
    fechaFin: Optional[str] = Query(None, include_in_schema=False),
    db: Session = Depends(get_db),
    _admin: UsuarioDB = Depends(requiere_admin),
):
    inicio, fin = _resolver_parametros_fecha(
        fecha_inicio, fecha_fin, fechaInicio, fechaFin
    )
    consulta, _, _ = _ventas_en_rango(db, inicio, fin)
    ventas = consulta.order_by(VentaDB.id.desc()).offset(skip).limit(limit).all()
    return [
        {
            "id": venta.id,
            "idCliente": venta.idCliente,
            "metodoPago": venta.metodoPago,
            "totalCobrado": _float_monetario(venta.totalCobrado),
            "fechaVenta": venta.fechaVenta,
            "productos": venta.productos,
            "turno_id": venta.turno_id,
            "estado": venta.estado,
            "monto_devuelto": _float_monetario(venta.monto_devuelto),
        }
        for venta in ventas
    ]


# ==========================================
# ENDPOINTS: CAJA Y FINANZAS
# ==========================================
def _validar_monto_caja(valor, campo: str, permitir_cero: bool = False) -> Decimal:
    """Convierte y valida montos de caja con precisión de centavos."""
    try:
        monto = _decimal_monetario(valor)
    except (InvalidOperation, ValueError, TypeError):
        raise HTTPException(status_code=400, detail=f"{campo} debe ser un número válido")
    if not monto.is_finite():
        raise HTTPException(status_code=400, detail=f"{campo} debe ser un número válido")
    if monto < CERO_MONETARIO:
        raise HTTPException(status_code=400, detail=f"{campo} no puede ser negativo")
    monto = _redondear_monetario(monto)
    if not permitir_cero and monto <= CERO_MONETARIO:
        raise HTTPException(status_code=400, detail=f"{campo} debe ser mayor a 0.00")
    if monto > MAX_MONETARIO:
        raise HTTPException(status_code=400, detail=f"{campo} excede el máximo permitido")
    return monto


def _calcular_totales_turno(db: Session, turno: TurnoCajaDB) -> dict:
    """Calcula en servidor los totales oficiales de un turno con Decimal."""
    ventas = db.query(VentaDB).filter(VentaDB.turno_id == turno.id).all()
    total_efectivo = CERO_MONETARIO
    total_tarjeta = CERO_MONETARIO
    total_otros = CERO_MONETARIO

    for venta in ventas:
        estado = (venta.estado or "COMPLETADA").strip().upper()
        if estado != "COMPLETADA":
            continue
        cobrado = _redondear_monetario(_decimal_monetario(venta.totalCobrado))
        devuelto = _redondear_monetario(_decimal_monetario(venta.monto_devuelto))
        neto = _redondear_monetario(cobrado - devuelto)
        if neto < CERO_MONETARIO:
            neto = CERO_MONETARIO
        metodo = (venta.metodoPago or "").strip().lower()
        if "efectivo" in metodo:
            total_efectivo += neto
        elif "tarjeta" in metodo:
            total_tarjeta += neto
        else:
            total_otros += neto

    movimientos = (
        db.query(MovimientoCajaDB)
        .filter(MovimientoCajaDB.turno_id == turno.id)
        .all()
    )
    total_entradas = CERO_MONETARIO
    total_salidas = CERO_MONETARIO
    for movimiento in movimientos:
        monto = _redondear_monetario(_decimal_monetario(movimiento.monto))
        tipo = (movimiento.tipo or "").strip().upper()
        if tipo == "ENTRADA":
            total_entradas += monto
        elif tipo == "SALIDA":
            total_salidas += monto

    total_efectivo = _redondear_monetario(total_efectivo)
    total_tarjeta = _redondear_monetario(total_tarjeta)
    total_otros = _redondear_monetario(total_otros)
    total_entradas = _redondear_monetario(total_entradas)
    total_salidas = _redondear_monetario(total_salidas)
    fondo_inicial = _redondear_monetario(_decimal_monetario(turno.fondo_inicial))

    # Preparado para Caja y Finanzas 2: aquí se sumarán abonos y se restarán
    # reembolsos en efectivo sin cambiar la fórmula base.
    efectivo_esperado = _redondear_monetario(
        fondo_inicial + total_efectivo + total_entradas - total_salidas
    )

    return {
        "total_ventas_efectivo": total_efectivo,
        "total_ventas_tarjeta": total_tarjeta,
        "total_ventas_otros": total_otros,
        "total_entradas": total_entradas,
        "total_salidas": total_salidas,
        "efectivo_esperado": efectivo_esperado,
    }


def _serializar_movimiento_caja(movimiento: MovimientoCajaDB) -> dict:
    return {
        "id": movimiento.id,
        "turno_id": movimiento.turno_id,
        "tipo": movimiento.tipo,
        "monto": _float_monetario(movimiento.monto),
        "concepto": movimiento.concepto,
        "usuario_id": movimiento.usuario_id,
        "usuario_nombre": movimiento.usuario_nombre,
        "fecha_hora": movimiento.fecha_hora,
    }


def _serializar_turno_caja(
    turno: TurnoCajaDB,
    totales: Optional[dict] = None,
    movimientos: Optional[list] = None,
) -> dict:
    if totales is None:
        totales = {
            "total_ventas_efectivo": _redondear_monetario(
                _decimal_monetario(turno.total_ventas_efectivo)
            ),
            "total_ventas_tarjeta": _redondear_monetario(
                _decimal_monetario(turno.total_ventas_tarjeta)
            ),
            "total_ventas_otros": _redondear_monetario(
                _decimal_monetario(turno.total_ventas_otros)
            ),
            "total_entradas": _redondear_monetario(
                _decimal_monetario(turno.total_entradas)
            ),
            "total_salidas": _redondear_monetario(
                _decimal_monetario(turno.total_salidas)
            ),
            "efectivo_esperado": (
                _redondear_monetario(_decimal_monetario(turno.efectivo_esperado))
                if turno.efectivo_esperado is not None
                else None
            ),
        }

    datos = {
        "abierta": (turno.estado or "").strip().upper() == "ABIERTA",
        "id": turno.id,
        "usuario_apertura_id": turno.usuario_apertura_id,
        "usuario_apertura_nombre": turno.usuario_apertura_nombre,
        "usuario_cierre_id": turno.usuario_cierre_id,
        "usuario_cierre_nombre": turno.usuario_cierre_nombre,
        "fecha_apertura": turno.fecha_apertura,
        "fecha_cierre": turno.fecha_cierre,
        "fondo_inicial": _float_monetario(turno.fondo_inicial),
        "total_ventas_efectivo": _float_monetario(totales["total_ventas_efectivo"]),
        "total_ventas_tarjeta": _float_monetario(totales["total_ventas_tarjeta"]),
        "total_ventas_otros": _float_monetario(totales["total_ventas_otros"]),
        "total_entradas": _float_monetario(totales["total_entradas"]),
        "total_salidas": _float_monetario(totales["total_salidas"]),
        "efectivo_esperado": _float_monetario(totales["efectivo_esperado"]),
        "efectivo_contado": _float_monetario(turno.efectivo_contado),
        "diferencia": _float_monetario(turno.diferencia),
        "estado": turno.estado,
        "observaciones_cierre": turno.observaciones_cierre or "",
    }
    if movimientos is not None:
        datos["movimientos"] = [
            _serializar_movimiento_caja(movimiento) for movimiento in movimientos
        ]
    return datos


def _respuesta_caja_actual(db: Session, turno: TurnoCajaDB) -> dict:
    totales = _calcular_totales_turno(db, turno)
    movimientos = (
        db.query(MovimientoCajaDB)
        .filter(MovimientoCajaDB.turno_id == turno.id)
        .order_by(MovimientoCajaDB.id.desc())
        .all()
    )
    return _serializar_turno_caja(turno, totales, movimientos)


@app.get("/api/caja/actual")
def obtener_caja_actual(
    db: Session = Depends(get_db),
    _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CAJA)),
):
    turno = _obtener_turno_abierto(db)
    if not turno:
        return {"abierta": False}
    return _respuesta_caja_actual(db, turno)


@app.post("/api/caja/abrir")
def abrir_turno_caja(
    dto: AbrirCajaDTO,
    db: Session = Depends(get_db),
    usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CAJA)),
):
    fondo_inicial = _validar_monto_caja(
        dto.fondo_inicial, "El fondo inicial", permitir_cero=True
    )
    turno_existente = _obtener_turno_abierto(db)
    if turno_existente:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Ya existe un turno de caja abierto (turno #{turno_existente.id}). "
                "Ciérralo antes de abrir otro."
            ),
        )

    turno = TurnoCajaDB(
        usuario_apertura_id=usuario.id,
        usuario_apertura_nombre=usuario.nombre or usuario.username,
        fecha_apertura=datetime.now().isoformat(timespec="seconds"),
        fondo_inicial=fondo_inicial,
        total_ventas_efectivo=CERO_MONETARIO,
        total_ventas_tarjeta=CERO_MONETARIO,
        total_ventas_otros=CERO_MONETARIO,
        total_entradas=CERO_MONETARIO,
        total_salidas=CERO_MONETARIO,
        efectivo_esperado=fondo_inicial,
        estado="ABIERTA",
    )
    try:
        db.add(turno)
        db.flush()
        _auditar(
            db,
            usuario,
            "ABRIR",
            "TURNO_CAJA",
            f"turno_id={turno.id}; fondo_inicial={fondo_inicial}; usuario={usuario.username}",
        )
        db.commit()
        db.refresh(turno)
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail="Ya existe un turno de caja abierto. Ciérralo antes de abrir otro.",
        )
    except Exception:
        db.rollback()
        raise

    return _respuesta_caja_actual(db, turno)


@app.post("/api/caja/movimientos")
def registrar_movimiento_caja(
    dto: MovimientoCajaDTO,
    db: Session = Depends(get_db),
    usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CAJA)),
):
    turno = _obtener_turno_abierto(db)
    if not turno:
        raise HTTPException(
            status_code=400,
            detail="No hay un turno de caja abierto. Abre la caja para registrar movimientos.",
        )

    tipo = (dto.tipo or "").strip().upper()
    if tipo not in ("ENTRADA", "SALIDA"):
        raise HTTPException(
            status_code=400, detail="El tipo de movimiento debe ser ENTRADA o SALIDA"
        )
    concepto = (dto.concepto or "").strip()
    if not concepto:
        raise HTTPException(status_code=400, detail="El concepto es obligatorio")
    if len(concepto) > 500:
        raise HTTPException(
            status_code=400, detail="El concepto no puede exceder 500 caracteres"
        )
    monto = _validar_monto_caja(dto.monto, "El monto", permitir_cero=False)

    movimiento = MovimientoCajaDB(
        turno_id=turno.id,
        tipo=tipo,
        monto=monto,
        concepto=concepto,
        usuario_id=usuario.id,
        usuario_nombre=usuario.nombre or usuario.username,
        fecha_hora=datetime.now().isoformat(timespec="seconds"),
    )
    try:
        db.add(movimiento)
        db.flush()
        _auditar(
            db,
            usuario,
            "CREAR",
            "MOVIMIENTO_CAJA",
            (
                f"movimiento_id={movimiento.id}; turno_id={turno.id}; tipo={tipo}; "
                f"monto={monto}; concepto={concepto[:200]}"
            ),
        )
        db.commit()
        db.refresh(movimiento)
    except Exception:
        db.rollback()
        raise

    return _serializar_movimiento_caja(movimiento)


@app.post("/api/caja/cerrar")
def cerrar_turno_caja(
    dto: CerrarCajaDTO,
    db: Session = Depends(get_db),
    usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CAJA)),
):
    efectivo_contado = _validar_monto_caja(
        dto.efectivo_contado, "El efectivo contado", permitir_cero=True
    )
    observaciones = (dto.observaciones_cierre or "").strip()
    if len(observaciones) > 2000:
        raise HTTPException(
            status_code=400,
            detail="Las observaciones no pueden exceder 2000 caracteres",
        )

    turno = _obtener_turno_abierto(db)
    if not turno:
        raise HTTPException(
            status_code=400,
            detail="No hay un turno de caja abierto para cerrar.",
        )

    try:
        totales = _calcular_totales_turno(db, turno)
        turno.total_ventas_efectivo = totales["total_ventas_efectivo"]
        turno.total_ventas_tarjeta = totales["total_ventas_tarjeta"]
        turno.total_ventas_otros = totales["total_ventas_otros"]
        turno.total_entradas = totales["total_entradas"]
        turno.total_salidas = totales["total_salidas"]
        turno.efectivo_esperado = totales["efectivo_esperado"]
        turno.efectivo_contado = efectivo_contado
        turno.diferencia = _redondear_monetario(
            efectivo_contado - totales["efectivo_esperado"]
        )
        turno.estado = "CERRADA"
        turno.fecha_cierre = datetime.now().isoformat(timespec="seconds")
        turno.usuario_cierre_id = usuario.id
        turno.usuario_cierre_nombre = usuario.nombre or usuario.username
        turno.observaciones_cierre = observaciones
        db.flush()
        _auditar(
            db,
            usuario,
            "CERRAR",
            "TURNO_CAJA",
            (
                f"turno_id={turno.id}; efectivo_esperado={turno.efectivo_esperado}; "
                f"efectivo_contado={turno.efectivo_contado}; "
                f"diferencia={turno.diferencia}; usuario={usuario.username}"
            ),
        )
        db.commit()
        db.refresh(turno)
    except Exception:
        db.rollback()
        raise

    movimientos = (
        db.query(MovimientoCajaDB)
        .filter(MovimientoCajaDB.turno_id == turno.id)
        .order_by(MovimientoCajaDB.id.asc())
        .all()
    )
    totales_oficiales = {
        "total_ventas_efectivo": _redondear_monetario(
            _decimal_monetario(turno.total_ventas_efectivo)
        ),
        "total_ventas_tarjeta": _redondear_monetario(
            _decimal_monetario(turno.total_ventas_tarjeta)
        ),
        "total_ventas_otros": _redondear_monetario(
            _decimal_monetario(turno.total_ventas_otros)
        ),
        "total_entradas": _redondear_monetario(
            _decimal_monetario(turno.total_entradas)
        ),
        "total_salidas": _redondear_monetario(
            _decimal_monetario(turno.total_salidas)
        ),
        "efectivo_esperado": _redondear_monetario(
            _decimal_monetario(turno.efectivo_esperado)
        ),
    }
    return _serializar_turno_caja(turno, totales_oficiales, movimientos)


@app.get("/api/caja/historial")
def obtener_historial_caja(
    fecha_inicio: Optional[str] = Query(None),
    fecha_fin: Optional[str] = Query(None),
    fechaInicio: Optional[str] = Query(None, include_in_schema=False),
    fechaFin: Optional[str] = Query(None, include_in_schema=False),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CAJA)),
):
    inicio, fin = _resolver_parametros_fecha(
        fecha_inicio, fecha_fin, fechaInicio, fechaFin
    )
    consulta = db.query(TurnoCajaDB).filter(TurnoCajaDB.estado == "CERRADA")
    if usuario.rol != "ADMIN":
        # Cajero/Recepción solo consulta los turnos en los que participó.
        consulta = consulta.filter(
            or_(
                TurnoCajaDB.usuario_apertura_id == usuario.id,
                TurnoCajaDB.usuario_cierre_id == usuario.id,
            )
        )
    if inicio:
        consulta = consulta.filter(TurnoCajaDB.fecha_apertura >= inicio)
    if fin:
        dia_siguiente = (
            datetime.strptime(fin, "%Y-%m-%d").date() + timedelta(days=1)
        ).isoformat()
        consulta = consulta.filter(TurnoCajaDB.fecha_apertura < dia_siguiente)

    turnos = (
        consulta.order_by(TurnoCajaDB.fecha_apertura.desc(), TurnoCajaDB.id.desc())
        .offset(skip)
        .limit(limit)
        .all()
    )
    return [_serializar_turno_caja(turno) for turno in turnos]


@app.get("/api/reportes/resumen")
def obtener_resumen_reportes(
    fecha_inicio: Optional[str] = Query(None),
    fecha_fin: Optional[str] = Query(None),
    fechaInicio: Optional[str] = Query(None, include_in_schema=False),
    fechaFin: Optional[str] = Query(None, include_in_schema=False),
    db: Session = Depends(get_db),
    _admin: UsuarioDB = Depends(requiere_admin),
):
    """Agrega las cifras en el servidor para no cargar miles de ventas al navegador."""
    inicio, fin = _resolver_parametros_fecha(
        fecha_inicio, fecha_fin, fechaInicio, fechaFin
    )
    consulta, _, _ = _ventas_en_rango(db, inicio, fin)
    ventas = consulta.all()

    total_ingresos = _redondear_monetario(
        sum((_decimal_monetario(v.totalCobrado) for v in ventas), CERO_MONETARIO)
    )
    metodos_pago: dict[str, Decimal] = {}
    for venta in ventas:
        metodo = (venta.metodoPago or "Sin especificar").strip() or "Sin especificar"
        metodos_pago[metodo] = (
            metodos_pago.get(metodo, CERO_MONETARIO)
            + _decimal_monetario(venta.totalCobrado)
        )

    categorias = (
        db.query(ProductoDB.categoria, func.count(ProductoDB.id))
        .group_by(ProductoDB.categoria)
        .all()
    )
    bajo_stock = (
        db.query(func.count(ProductoDB.id))
        .filter(ProductoDB.stock <= ProductoDB.stockMinimo)
        .scalar()
        or 0
    )

    ticket_promedio = CERO_MONETARIO
    if ventas:
        ticket_promedio = _redondear_monetario(
            total_ingresos / Decimal(len(ventas))
        )

    return {
        "fechaInicio": inicio,
        "fechaFin": fin,
        "cantidadVentas": len(ventas),
        "totalIngresos": float(total_ingresos),
        "ticketPromedio": float(ticket_promedio),
        "metodosPago": {
            metodo: float(_redondear_monetario(total))
            for metodo, total in metodos_pago.items()
        },
        "categorias": {
            (categoria or "Sin categoría"): int(cantidad)
            for categoria, cantidad in categorias
        },
        "productosBajoStock": int(bajo_stock),
    }

def _celda_csv(valor) -> str:
    """Evita que Excel interprete datos de la base como fórmulas."""
    texto = "" if valor is None else str(valor)
    if texto[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + texto
    return texto


def _detalle_venta_csv(productos_json: Optional[str]) -> str:
    try:
        detalle = json.loads(productos_json or "[]")
    except (TypeError, ValueError):
        return ""
    if not isinstance(detalle, list):
        return ""

    partes = []
    for item in detalle:
        if not isinstance(item, dict):
            continue
        cantidad = item.get("cantidad", "")
        nombre = str(item.get("nombre") or "").strip()
        subtotal = item.get("subtotal")
        texto = f"{cantidad} x {nombre}".strip()
        if subtotal is not None:
            try:
                texto += f" (${float(subtotal):.2f})"
            except (TypeError, ValueError):
                pass
        partes.append(texto)
    return " | ".join(partes)


@app.get("/api/reportes/exportar")
def exportar_reporte_financiero(
    fecha_inicio: Optional[str] = Query(None),
    fecha_fin: Optional[str] = Query(None),
    fechaInicio: Optional[str] = Query(None, include_in_schema=False),
    fechaFin: Optional[str] = Query(None, include_in_schema=False),
    db: Session = Depends(get_db),
    _admin: UsuarioDB = Depends(requiere_admin),
):
    """Descarga el reporte financiero en CSV compatible con Excel."""
    inicio, fin = _resolver_parametros_fecha(
        fecha_inicio, fecha_fin, fechaInicio, fechaFin
    )
    consulta, _, _ = _ventas_en_rango(db, inicio, fin)
    ventas = consulta.order_by(VentaDB.id.asc()).all()

    total_ingresos = _redondear_monetario(
        sum((_decimal_monetario(v.totalCobrado) for v in ventas), CERO_MONETARIO)
    )
    ticket_promedio = CERO_MONETARIO
    if ventas:
        ticket_promedio = _redondear_monetario(
            total_ingresos / Decimal(len(ventas))
        )

    metodos_pago: dict[str, Decimal] = {}
    for venta in ventas:
        metodo = (venta.metodoPago or "Sin especificar").strip() or "Sin especificar"
        metodos_pago[metodo] = (
            metodos_pago.get(metodo, CERO_MONETARIO)
            + _decimal_monetario(venta.totalCobrado)
        )

    salida = io.StringIO()
    escritor = csv.writer(
        salida,
        delimiter=";",
        lineterminator="\r\n",
        quoting=csv.QUOTE_MINIMAL,
    )
    escritor.writerow(["Reporte financiero VetSys"])
    escritor.writerow(["Generado", datetime.now().strftime("%Y-%m-%d %H:%M:%S")])
    escritor.writerow(["Fecha inicial", inicio or "Sin límite"])
    escritor.writerow(["Fecha final", fin or "Sin límite"])
    escritor.writerow(["Cantidad de ventas", len(ventas)])
    escritor.writerow(["Ingresos totales", f"{float(total_ingresos):.2f}"])
    escritor.writerow(["Ticket promedio", f"{float(ticket_promedio):.2f}"])
    escritor.writerow([])
    escritor.writerow(["Ingresos por método de pago"])
    escritor.writerow(["Método", "Total"])
    for metodo, total in sorted(metodos_pago.items()):
        escritor.writerow([_celda_csv(metodo), f"{float(total):.2f}"])
    escritor.writerow([])
    escritor.writerow(["Detalle de ventas"])
    escritor.writerow(["ID venta", "Fecha", "Cliente", "Método de pago", "Total", "Productos"])
    for venta in ventas:
        escritor.writerow([
            venta.id,
            _celda_csv(venta.fechaVenta or ""),
            _celda_csv(venta.idCliente or ""),
            _celda_csv(venta.metodoPago or ""),
            f"{float(_redondear_monetario(_decimal_monetario(venta.totalCobrado))):.2f}",
            _celda_csv(_detalle_venta_csv(venta.productos)),
        ])

    contenido = "\ufeff" + salida.getvalue()
    nombre = f"reporte-financiero-{_marca_tiempo()}.csv"
    return Response(
        content=contenido.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{nombre}"',
            "Cache-Control": "no-store",
        },
    )


# ==========================================
# ENDPOINTS: CITAS
# ==========================================
@app.get("/api/citas")
def obtener_citas(db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_AGENDA))):
    return db.query(CitaDB).all()

def preparar_datos_cita(dto: CitaDTO, db: Session, cita_id: Optional[int] = None) -> dict:
    """Valida la mascota, los campos obligatorios y los choques de horario."""
    mascota = None
    if dto.mascotaId is not None:
        mascota = db.query(MascotaDB).filter(
            MascotaDB.id == dto.mascotaId,
            MascotaDB.activo.is_(True),
        ).first()
        if not mascota:
            raise HTTPException(status_code=404, detail="Paciente no encontrado")

    if not mascota and not (dto.paciente or "").strip():
        raise HTTPException(status_code=400, detail="El paciente es obligatorio")
    if not (dto.fecha or "").strip() or not (dto.hora or "").strip() or not (dto.tipo or "").strip():
        raise HTTPException(status_code=400, detail="Fecha, hora y tipo son obligatorios")

    consulta = db.query(CitaDB).filter(
        CitaDB.fecha == dto.fecha.strip(),
        CitaDB.hora == dto.hora.strip(),
    )
    if cita_id is not None:
        consulta = consulta.filter(CitaDB.id != cita_id)
    if consulta.first():
        raise HTTPException(status_code=400, detail="Ya existe una cita en esa fecha y hora")

    datos = dto.model_dump()
    datos["paciente"] = mascota.nombre if mascota else dto.paciente.strip()
    datos["mascotaId"] = mascota.id if mascota else dto.mascotaId
    datos["fecha"] = dto.fecha.strip()
    datos["hora"] = dto.hora.strip()
    datos["tipo"] = dto.tipo.strip()
    datos["motivo"] = (dto.motivo or "").strip()
    return datos

@app.post("/api/citas")
def crear_cita(dto: CitaDTO, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_AGENDA))):
    nueva_cita = CitaDB(**preparar_datos_cita(dto, db))
    db.add(nueva_cita)
    db.commit()
    db.refresh(nueva_cita)
    return nueva_cita

@app.put("/api/citas/{cita_id}")
def actualizar_cita(cita_id: int, dto: CitaDTO, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_AGENDA))):
    cita = db.query(CitaDB).filter(CitaDB.id == cita_id).first()
    if not cita:
        raise HTTPException(status_code=404, detail="Cita no encontrada")
    for campo, valor in preparar_datos_cita(dto, db, cita_id).items():
        setattr(cita, campo, valor)
    db.commit()
    db.refresh(cita)
    return cita

@app.delete("/api/citas/{cita_id}")
def eliminar_cita(cita_id: int, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_AGENDA))):
    cita = db.query(CitaDB).filter(CitaDB.id == cita_id).first()
    if not cita:
        raise HTTPException(status_code=404, detail="Cita no encontrada")
    db.delete(cita)
    db.commit()
    return {"mensaje": "Cita cancelada"}

# ==========================================
# ENDPOINT DE IA FUTURA
# ==========================================
@app.post("/api/ia/procesar-comando")
def procesar_comando_dispositivo(comando: dict, _admin: UsuarioDB = Depends(requiere_admin)):
    texto = comando.get("texto", "")
    return {"status": "success", "mensaje": f"Comando recibido: {texto}"}

class ConfigDTO(BaseModel):
    nombreClinica: str
    direccion: str
    telefono: str
    correo: Optional[str] = ""
    veterinarioResponsable: str
    cedula: str
    impuestoIva: float

@app.get("/api/configuracion")
def obtener_configuracion(db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(usuario_actual)):
    config = db.query(ConfigDB).first()
    if not config:
        config = ConfigDB()
        db.add(config)
        db.commit()
        db.refresh(config)
    return config

@app.put("/api/configuracion")
def actualizar_configuracion(dto: ConfigDTO, db: Session = Depends(get_db), _admin: UsuarioDB = Depends(requiere_admin)):
    obligatorios = [dto.nombreClinica, dto.direccion, dto.telefono, dto.veterinarioResponsable, dto.cedula]
    if any(not (campo or "").strip() for campo in obligatorios):
        raise HTTPException(status_code=400, detail="Nombre, dirección, teléfono, veterinario y cédula son obligatorios")
    if dto.impuestoIva < 0 or dto.impuestoIva > 100:
        raise HTTPException(status_code=400, detail="El IVA debe estar entre 0 y 100")

    datos = dto.model_dump()
    for campo in ("nombreClinica", "direccion", "telefono", "correo", "veterinarioResponsable", "cedula"):
        datos[campo] = (datos[campo] or "").strip()

    config = db.query(ConfigDB).first()
    if not config:
        config = ConfigDB(**datos)
        db.add(config)
    else:
        for campo, valor in datos.items():
            setattr(config, campo, valor)
    
    db.commit()
    db.refresh(config)
    return config


# ==========================================
# ENDPOINTS ADMINISTRATIVOS: RESPALDO Y RESTAURACIÓN
# ==========================================
@app.get("/api/admin/respaldo")
def descargar_respaldo(
    db: Session = Depends(get_db),
    admin: UsuarioDB = Depends(requiere_admin),
):
    """Genera una copia consistente de la base y la entrega como descarga."""
    if not database.ES_SQLITE:
        raise HTTPException(
            status_code=400,
            detail="La descarga de respaldos solo está disponible para SQLite",
        )
    if not DB_PATH.exists():
        raise HTTPException(status_code=404, detail="No se encontró la base de datos de VetSys")

    descriptor, ruta_temporal_txt = tempfile.mkstemp(
        prefix="vetsys-descarga-",
        suffix=".db",
        dir=str(DATA_DIR),
    )
    os.close(descriptor)
    ruta_temporal = Path(ruta_temporal_txt)
    try:
        _copia_segura_sqlite(DB_PATH, ruta_temporal)
        _auditar(
            db,
            admin,
            "RESPALDAR",
            "SISTEMA",
            f"archivo={ruta_temporal.name}",
        )
        db.commit()
    except HTTPException:
        _limpiar_temporal(ruta_temporal)
        raise
    except Exception as exc:
        _limpiar_temporal(ruta_temporal)
        raise HTTPException(
            status_code=500,
            detail="No se pudo generar el respaldo de la base de datos",
        ) from exc

    nombre = f"vetsys-respaldo-{_marca_tiempo()}.db"
    return FileResponse(
        path=str(ruta_temporal),
        media_type=RESPALDO_MEDIA_TYPE,
        filename=nombre,
        headers={"Cache-Control": "no-store"},
        background=BackgroundTask(_limpiar_temporal, ruta_temporal),
    )


@app.post("/api/admin/restaurar")
async def restaurar_respaldo(
    archivo: UploadFile = File(...),
    db: Session = Depends(get_db),
    admin: UsuarioDB = Depends(requiere_admin),
):
    """Valida, respalda y reemplaza la base de datos con el archivo recibido."""
    if not database.ES_SQLITE:
        raise HTTPException(
            status_code=400,
            detail="La restauración solo está disponible para SQLite",
        )

    nombre_archivo = os.path.basename(archivo.filename or "").strip()[:120]
    if not nombre_archivo.lower().endswith(".db"):
        await archivo.close()
        raise HTTPException(
            status_code=400,
            detail="El archivo debe tener extensión .db",
        )
    if archivo.size and archivo.size > MAX_RESPALDO_BYTES:
        await archivo.close()
        raise HTTPException(
            status_code=400,
            detail="El respaldo supera el límite de 100 MB permitido",
        )

    try:
        contenido = await archivo.read(MAX_RESPALDO_BYTES + 1)
    finally:
        await archivo.close()

    if not contenido:
        raise HTTPException(status_code=400, detail="El archivo enviado está vacío")
    if len(contenido) > MAX_RESPALDO_BYTES:
        raise HTTPException(
            status_code=400,
            detail="El respaldo supera el límite de 100 MB permitido",
        )

    admin_username = admin.username
    admin_rol = admin.rol
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    descriptor, ruta_temporal_txt = tempfile.mkstemp(
        prefix="vetsys-restauracion-",
        suffix=".db",
        dir=str(DB_PATH.parent),
    )
    os.close(descriptor)
    ruta_temporal = Path(ruta_temporal_txt)
    respaldo_seguridad: Optional[Path] = None
    base_reemplazada = False
    resumen: dict[str, int] = {}

    try:
        with DB_FILE_LOCK:
            ruta_temporal.write_bytes(contenido)
            _validar_base_restaurable(ruta_temporal)

            # Cerramos las conexiones antes de tocar el archivo en Windows.
            db.close()
            database.engine.dispose()
            _checkpoint_sqlite(DB_PATH)
            database.engine.dispose()
            _eliminar_wal_shm(DB_PATH)

            respaldo_seguridad = _ruta_respaldo_unica("vetsys-pre-restauracion")
            _copia_segura_sqlite(DB_PATH, respaldo_seguridad)
            _eliminar_wal_shm(DB_PATH)

            os.replace(ruta_temporal, DB_PATH)
            base_reemplazada = True
            _eliminar_wal_shm(DB_PATH)
            database.preparar_base_restaurada()

            sesion = SessionLocal()
            try:
                # La restauración invalida todas las sesiones abiertas.
                for usuario_bd in sesion.query(UsuarioDB).all():
                    usuario_bd.token_version = int(usuario_bd.token_version or 0) + 1
                sesion.add(
                    AuditoriaDB(
                        usuario=admin_username,
                        rol=admin_rol,
                        accion="RESTAURAR",
                        entidad="SISTEMA",
                        detalle=(
                            f"archivo={nombre_archivo}; "
                            f"respaldoSeguridad={respaldo_seguridad.name}"
                        ),
                    )
                )
                sesion.commit()
                resumen = {
                    "usuarios": sesion.query(func.count(UsuarioDB.id)).scalar() or 0,
                    "mascotas": sesion.query(func.count(MascotaDB.id)).scalar() or 0,
                    "productos": sesion.query(func.count(ProductoDB.id)).scalar() or 0,
                    "ventas": sesion.query(func.count(VentaDB.id)).scalar() or 0,
                }
            finally:
                sesion.close()
    except HTTPException:
        raise
    except Exception as exc:
        if base_reemplazada and respaldo_seguridad and respaldo_seguridad.exists():
            try:
                database.engine.dispose()
                shutil.copy2(respaldo_seguridad, DB_PATH)
                _eliminar_wal_shm(DB_PATH)
                database.preparar_base_restaurada()
            except Exception:
                # Si el rollback también falla, el respaldo de seguridad sigue disponible.
                pass
        raise HTTPException(
            status_code=500,
            detail=(
                "No se pudo restaurar la base de datos. "
                "La base anterior se conservó o fue recuperada desde el respaldo de seguridad."
            ),
        ) from exc
    finally:
        _limpiar_temporal(ruta_temporal)

    return {
        "mensaje": "Base de datos restaurada correctamente",
        "archivo": nombre_archivo,
        "respaldoSeguridad": respaldo_seguridad.name if respaldo_seguridad else None,
        "requiereLogin": True,
        "resumen": resumen,
    }


@app.get("/api/dashboard/resumen")
def obtener_resumen_dashboard(db: Session = Depends(get_db), usuario: UsuarioDB = Depends(usuario_actual)):
    """Devuelve solo las métricas que el rol puede consultar."""
    hoy = datetime.now().strftime("%Y-%m-%d")
    rol = usuario.rol
    resumen = {"rol": rol}

    if rol in ("ADMIN", "VETERINARIO", "RECEPCION"):
        resumen["pacientes"] = db.query(func.count(MascotaDB.id)).filter(
            MascotaDB.activo.is_(True)
        ).scalar() or 0
        citas = db.query(CitaDB).filter(CitaDB.fecha == hoy).order_by(CitaDB.hora).all()
        resumen["citasHoy"] = [
            {
                "id": cita.id,
                "paciente": cita.paciente,
                "hora": cita.hora,
                "tipo": cita.tipo,
                "motivo": cita.motivo or "",
            }
            for cita in citas
        ]

    if rol in ("ADMIN", "VETERINARIO"):
        resumen["consultasHoy"] = db.query(func.count(ConsultaDB.id)).filter(
            ConsultaDB.fecha.like(f"{hoy}%")
        ).scalar() or 0
        resumen["hospitalizacionesActivas"] = db.query(func.count(HospitalizacionDB.id)).filter(
            HospitalizacionDB.estado == "INTERNADO"
        ).scalar() or 0

    if rol in ("ADMIN", "CAJERO"):
        ventas_hoy = db.query(VentaDB).filter(VentaDB.fechaVenta.like(f"{hoy}%")).all()
        resumen["ventasHoy"] = len(ventas_hoy)
        resumen["ingresosHoy"] = float(_redondear_monetario(
            sum((_decimal_monetario(venta.totalCobrado) for venta in ventas_hoy), CERO_MONETARIO)
        ))

    if rol in ("ADMIN", "INVENTARIO"):
        resumen["productos"] = db.query(func.count(ProductoDB.id)).scalar() or 0
        resumen["stockCritico"] = db.query(func.count(ProductoDB.id)).filter(
            ProductoDB.stock <= func.coalesce(ProductoDB.stockMinimo, 5)
        ).scalar() or 0

    return resumen

# --------------------------------------------------------------------------
# SCHEMAS DTO Y ENDPOINTS DE HOSPITALIZACIÓN
# --------------------------------------------------------------------------


@app.get("/api/hospitalizaciones")
def obtener_hospitalizaciones(db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS))):
    # Traer todos los internamientos activos
    hospitalizados = db.query(HospitalizacionDB).all()
    resultado = []
    for h in hospitalizados:
        mascota = db.query(MascotaDB).filter(MascotaDB.id == h.mascotaId).first()
        dueno = db.query(PropietarioDB).filter(PropietarioDB.id == mascota.propietario_id).first() if mascota else None
        resultado.append({
            "id": h.id,
            "mascotaId": h.mascotaId,
            "mascotaNombre": mascota.nombre if mascota else "Desconocido",
            "especie": mascota.especie if mascota else "",
            "duenoNombre": f"{dueno.nombre} {dueno.apellido}" if dueno else "Desconocido",
            "jaula": h.jaula,
            "motivoIngreso": h.motivoIngreso,
            "fechaIngreso": h.fechaIngreso,
            "fechaAlta": h.fechaAlta,
            "estado": h.estado
        })
    return resultado

@app.post("/api/hospitalizaciones")
def ingresar_paciente(dto: HospitalizarDTO, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS))):
    mascota = db.query(MascotaDB).filter(
        MascotaDB.id == dto.mascotaId,
        MascotaDB.activo.is_(True),
    ).first()
    if not mascota:
        raise HTTPException(status_code=404, detail="Paciente no encontrado")
    if not dto.jaula.strip() or not dto.motivoIngreso.strip():
        raise HTTPException(status_code=400, detail="La jaula y el motivo de ingreso son obligatorios")

    nuevo_ingreso = HospitalizacionDB(
        mascotaId=dto.mascotaId,
        jaula=dto.jaula.strip(),
        motivoIngreso=dto.motivoIngreso.strip(),
        fechaIngreso=datetime.now().strftime("%Y-%m-%d %H:%M"),
        estado="INTERNADO"
    )
    db.add(nuevo_ingreso)
    db.commit()
    db.refresh(nuevo_ingreso)
    return nuevo_ingreso

@app.put("/api/hospitalizaciones/{hosp_id}/alta")
def dar_alta_paciente(hosp_id: int, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS))):
    hosp = db.query(HospitalizacionDB).filter(HospitalizacionDB.id == hosp_id).first()
    if not hosp:
        raise HTTPException(status_code=404, detail="Hospitalización no encontrada")
    hosp.estado = "ALTA"
    hosp.fechaAlta = datetime.now().strftime("%Y-%m-%d %H:%M")
    db.commit()
    return {"mensaje": "Paciente dado de alta"}

@app.get("/api/hospitalizaciones/{hosp_id}/monitoreos")
def obtener_monitoreos(hosp_id: int, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS))):
    return db.query(MonitoreoDB).filter(MonitoreoDB.hospitalizacionId == hosp_id).all()

@app.post("/api/hospitalizaciones/monitoreo")
def agregar_monitoreo(dto: MonitoreoDTO, db: Session = Depends(get_db), _usuario: UsuarioDB = Depends(requiere_roles(*ROLES_CLINICOS))):
    hospitalizacion = db.query(HospitalizacionDB).filter(
        HospitalizacionDB.id == dto.hospitalizacionId
    ).first()
    if not hospitalizacion:
        raise HTTPException(status_code=404, detail="Hospitalización no encontrada")

    nuevo_monitoreo = MonitoreoDB(
        hospitalizacionId=dto.hospitalizacionId,
        fechaHora=datetime.now().strftime("%Y-%m-%d %H:%M"),
        temperatura=dto.temperatura,
        frecuenciaCardiaca=dto.frecuenciaCardiaca,
        frecuenciaRespiratoria=dto.frecuenciaRespiratoria,
        medicamentoAplicado=dto.medicamentoAplicado,
        observaciones=dto.observaciones
    )
    db.add(nuevo_monitoreo)
    db.commit()
    db.refresh(nuevo_monitoreo)
    return nuevo_monitoreo

# --------------------------------------------------------------------------
# SCHEMAS DTO Y ENDPOINTS DE AUTENTICACIÓN Y USUARIOS
# --------------------------------------------------------------------------

class LoginDTO(BaseModel):
    username: str
    password: str

class UsuarioCreateDTO(BaseModel):
    nombre: str
    username: str
    password: str
    rol: str

class CambioPasswordDTO(BaseModel):
    passwordActual: str
    passwordNueva: str

class SetupDTO(BaseModel):
    nombreClinica: str
    direccion: Optional[str] = ""
    telefono: Optional[str] = ""
    correo: Optional[str] = ""
    veterinarioResponsable: Optional[str] = ""
    cedula: Optional[str] = ""
    impuestoIva: float = 16.0
    adminNombre: str
    adminUsername: str
    adminPassword: str


@app.get("/api/setup/estado")
def estado_setup(db: Session = Depends(get_db)):
    """Indica si la instalación todavía no tiene ningún usuario."""
    return {"requiere_setup": db.query(UsuarioDB).count() == 0}


@app.post("/api/setup/inicializar", status_code=201)
def inicializar_setup(dto: SetupDTO, db: Session = Depends(get_db)):
    """Crea la configuración de la clínica y el primer administrador."""
    with SETUP_LOCK:
        if db.query(UsuarioDB).count() > 0:
            raise HTTPException(
                status_code=409,
                detail="La instalación ya fue inicializada. Inicia sesión con tu usuario.",
            )

        nombre_clinica = (dto.nombreClinica or "").strip()
        admin_nombre = (dto.adminNombre or "").strip()
        admin_username = (dto.adminUsername or "").strip()

        if not nombre_clinica:
            raise HTTPException(status_code=400, detail="El nombre de la clínica es obligatorio")
        if not admin_nombre or not admin_username or not dto.adminPassword:
            raise HTTPException(
                status_code=400,
                detail="Nombre, usuario y contraseña del administrador son obligatorios",
            )
        if not re.fullmatch(r"[A-Za-z0-9._-]{3,50}", admin_username):
            raise HTTPException(
                status_code=400,
                detail="El usuario debe tener entre 3 y 50 caracteres: letras, números, punto, guion o guion bajo",
            )
        if dto.impuestoIva < 0 or dto.impuestoIva > 100:
            raise HTTPException(status_code=400, detail="El IVA debe estar entre 0 y 100")
        validar_password(dto.adminPassword)

        try:
            config = db.query(ConfigDB).first()
            if not config:
                config = ConfigDB()
                db.add(config)
            config.nombreClinica = nombre_clinica
            config.direccion = (dto.direccion or "").strip()
            config.telefono = (dto.telefono or "").strip()
            config.correo = (dto.correo or "").strip()
            config.veterinarioResponsable = (
                (dto.veterinarioResponsable or "").strip() or admin_nombre
            )
            config.cedula = (dto.cedula or "").strip()
            config.impuestoIva = float(dto.impuestoIva)

            admin = UsuarioDB(
                nombre=admin_nombre,
                username=admin_username,
                password_hash=hash_password(dto.adminPassword),
                rol="ADMIN",
            )
            db.add(admin)
            db.flush()
            _auditar(
                db,
                admin,
                "CREAR",
                "SISTEMA",
                f"Configuración inicial; clinica={nombre_clinica}; administrador={admin_username}",
            )
            db.commit()
            db.refresh(admin)
        except Exception:
            db.rollback()
            if db.query(UsuarioDB).count() > 0:
                raise HTTPException(
                    status_code=409,
                    detail="La instalación ya fue inicializada. Inicia sesión con tu usuario.",
                )
            raise

        return {
            "mensaje": "Configuración inicial completada",
            "requiere_setup": False,
            "usuario": {
                "id": admin.id,
                "nombre": admin.nombre,
                "username": admin.username,
                "rol": admin.rol,
            },
        }

@app.post("/api/login")
@limiter.limit("5/minute")
def iniciar_sesion(dto: LoginDTO, request: Request, db: Session = Depends(get_db)):
    clave_intentos = _clave_intentos(request, dto.username)
    if _login_bloqueado(clave_intentos):
        raise HTTPException(
            status_code=429,
            detail="Demasiados intentos fallidos. Espera 15 minutos antes de volver a intentar.",
        )

    usuario = db.query(UsuarioDB).filter(UsuarioDB.username == dto.username.strip()).first()
    if not usuario or not verificar_password(dto.password, usuario.password_hash):
        _registrar_intento_fallido(clave_intentos)
        raise HTTPException(status_code=401, detail="Usuario o contraseña incorrectos")

    _limpiar_intentos(clave_intentos)

    if password_necesita_rehash(usuario.password_hash):
        usuario.password_hash = hash_password(dto.password)
        db.commit()
        db.refresh(usuario)

    token, expira = crear_token(usuario)

    return {
        "id": usuario.id,
        "nombre": usuario.nombre,
        "username": usuario.username,
        "rol": usuario.rol,
        "token": token,
        "expiraEn": datetime.fromtimestamp(expira, tz=timezone.utc).isoformat(),
    }

@app.post("/api/logout")
def cerrar_sesion(request: Request, db: Session = Depends(get_db)):
    """Registra el jti cerrado para que el JWT no pueda reutilizarse."""
    jti = getattr(request.state, "jti", None)
    expira = int(getattr(request.state, "jwt_exp", 0) or 0)
    if jti:
        existe = db.query(TokenRevocadoDB).filter(TokenRevocadoDB.jti == jti).first()
        if not existe:
            db.add(TokenRevocadoDB(
                jti=jti,
                expira=expira,
                creado=datetime.now().isoformat(timespec="seconds"),
            ))
    ahora = int(time.time())
    db.query(TokenRevocadoDB).filter(TokenRevocadoDB.expira < ahora).delete(synchronize_session=False)
    db.commit()
    return {"mensaje": "Sesión cerrada"}

@app.get("/api/usuarios")
def listar_usuarios(db: Session = Depends(get_db), _admin: UsuarioDB = Depends(requiere_admin)):
    usuarios = db.query(UsuarioDB).all()
    # Devolvemos los datos omitiendo el password_hash por seguridad
    return [{"id": u.id, "nombre": u.nombre, "username": u.username, "rol": u.rol} for u in usuarios]

@app.post("/api/usuarios")
def crear_usuario(dto: UsuarioCreateDTO, db: Session = Depends(get_db), admin: UsuarioDB = Depends(requiere_admin)):
    if dto.rol not in ROLES_VALIDOS:
        raise HTTPException(status_code=400, detail="Rol inválido")
    limite_usuarios = limite_usuarios_activo()
    if limite_usuarios is None:
        raise HTTPException(
            status_code=402,
            detail="Licencia inactiva o expirada. Active VetSys para continuar.",
        )
    usuarios_actuales = db.query(func.count(UsuarioDB.id)).scalar() or 0
    if usuarios_actuales >= limite_usuarios:
        raise HTTPException(
            status_code=403,
            detail=f"La licencia activa permite hasta {limite_usuarios} usuario(s).",
        )
    nombre = dto.nombre.strip()
    username = dto.username.strip()
    if not nombre or not username or not dto.password:
        raise HTTPException(status_code=400, detail="Nombre, usuario y contraseña son obligatorios")
    if not re.fullmatch(r"[A-Za-z0-9._-]{3,50}", username):
        raise HTTPException(
            status_code=400,
            detail="El usuario debe tener entre 3 y 50 caracteres: letras, números, punto, guion o guion bajo",
        )
    validar_password(dto.password)

    existe = db.query(UsuarioDB).filter(UsuarioDB.username == username).first()
    if existe:
        raise HTTPException(status_code=400, detail="El nombre de usuario ya está registrado")
    
    nuevo = UsuarioDB(
        nombre=nombre,
        username=username,
        password_hash=hash_password(dto.password),
        rol=dto.rol
    )
    db.add(nuevo)
    db.flush()
    _auditar(
        db,
        admin,
        "CREAR",
        "USUARIO",
        f"id={nuevo.id}; username={nuevo.username}; rol={nuevo.rol}",
    )
    db.commit()
    db.refresh(nuevo)
    return {"id": nuevo.id, "nombre": nuevo.nombre, "username": nuevo.username, "rol": nuevo.rol}


@app.post("/api/usuarios/cambiar-password")
def cambiar_password(dto: CambioPasswordDTO, db: Session = Depends(get_db), usuario: UsuarioDB = Depends(usuario_actual)):
    if not verificar_password(dto.passwordActual, usuario.password_hash):
        raise HTTPException(status_code=400, detail="La contraseña actual no es correcta")
    validar_password(dto.passwordNueva)
    if verificar_password(dto.passwordNueva, usuario.password_hash):
        raise HTTPException(status_code=400, detail="La nueva contraseña debe ser diferente a la actual")

    usuario.password_hash = hash_password(dto.passwordNueva)
    # La versión invalida todos los JWT emitidos antes del cambio.
    usuario.token_version = int(usuario.token_version or 0) + 1
    _auditar(
        db,
        usuario,
        "ACTUALIZAR",
        "USUARIO",
        f"id={usuario.id}; username={usuario.username}; cambio de contraseña",
    )
    db.commit()

    return {"mensaje": "Contraseña actualizada. Inicia sesión de nuevo."}

@app.delete("/api/usuarios/{user_id}")
def eliminar_usuario(user_id: int, db: Session = Depends(get_db), admin: UsuarioDB = Depends(requiere_admin)):
    usuario = db.query(UsuarioDB).filter(UsuarioDB.id == user_id).first()
    if not usuario:
        raise HTTPException(status_code=404, detail="Usuario no encontrado")
    if usuario.id == admin.id:
        raise HTTPException(status_code=400, detail="No puedes eliminar tu propio usuario")
    if usuario.rol == "ADMIN":
        administradores = db.query(func.count(UsuarioDB.id)).filter(
            UsuarioDB.rol == "ADMIN"
        ).scalar() or 0
        if administradores <= 1:
            raise HTTPException(
                status_code=400,
                detail="No se puede eliminar al último administrador",
            )

    _auditar(
        db,
        admin,
        "ELIMINAR",
        "USUARIO",
        f"id={usuario.id}; username={usuario.username}; rol={usuario.rol}",
    )
    db.delete(usuario)
    db.commit()

    return {"mensaje": "Usuario eliminado"}