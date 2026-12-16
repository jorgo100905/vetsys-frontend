"""Licenciamiento offline de VetSys basado en Ed25519.

El equipo se identifica con una huella SHA-256 derivada del UUID de la placa
base y del serial del disco de sistema. El backend solo incrusta la llave
pública: la llave privada vive fuera del paquete cliente, en poder del
desarrollador.

La licencia es un JSON firmado:

    {"version": 1, "payload": {...}, "signature": "<base64>"}

La firma cubre ``payload`` serializado en JSON canónico (claves ordenadas,
separadores sin espacios y UTF-8).
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from datetime import date, datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from paths import LICENSE_PATH


# Llave pública Ed25519 del desarrollador. La llave privada correspondiente NO
# se incluye en el código, en el ejecutable ni en el instalador.
PUBLIC_KEY_PEM = """-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAK2YZg6NNdnmumhatC9GXXN3IoAMr6ZgV6jM/H8K+6kE=
-----END PUBLIC KEY-----
"""

LICENSE_VERSION = 1
MAX_LICENSE_BYTES = 64 * 1024
_CAMPOS_LICENCIA = (
    "licencia_id",
    "hardware_id",
    "clinica",
    "expiracion",
    "max_usuarios",
    "emitida",
)


class LicenciaError(Exception):
    """Error controlado de licencia con un estado legible para la API."""

    def __init__(self, mensaje: str, estado: str = "formato_invalido"):
        super().__init__(mensaje)
        self.estado = estado


def serializar_payload(payload: dict[str, Any]) -> bytes:
    """JSON canónico compartido con el generador de licencias."""
    return json.dumps(
        payload,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")


@lru_cache(maxsize=1)
def _llave_publica() -> Ed25519PublicKey:
    try:
        llave = serialization.load_pem_public_key(PUBLIC_KEY_PEM.encode("utf-8"))
    except Exception as exc:  # pragma: no cover - error de configuración
        raise LicenciaError(
            "La llave pública de licencias no es válida.",
            "error",
        ) from exc
    if not isinstance(llave, Ed25519PublicKey):
        raise LicenciaError(
            "La llave pública de licencias no es Ed25519.",
            "error",
        )
    return llave


def normalizar_hardware_id(valor: Any) -> str:
    """Valida y normaliza un Hardware ID con formato XXXX-XXXX-XXXX-XXXX."""
    texto = str(valor or "").strip().upper()
    if re.fullmatch(r"[0-9A-F]{16}", texto):
        return "-".join(texto[i : i + 4] for i in range(0, 16, 4))
    if re.fullmatch(r"[0-9A-F]{4}(?:-[0-9A-F]{4}){3}", texto):
        return texto
    raise LicenciaError(
        "El Hardware ID de la licencia no tiene el formato XXXX-XXXX-XXXX-XXXX.",
        "formato_invalido",
    )


def _normalizar_hardware_calculado(valor: Any) -> str:
    compacto = re.sub(r"[^0-9A-Fa-f]", "", str(valor or "")).upper()
    if len(compacto) != 16:
        raise LicenciaError(
            "El Hardware ID calculado no tiene 16 caracteres hexadecimales.",
            "error",
        )
    return "-".join(compacto[i : i + 4] for i in range(0, 16, 4))


def _script_hardware_windows() -> str:
    """PowerShell: UUID de Win32_ComputerSystemProduct y serial del disco."""
    return r"""
$ErrorActionPreference = 'Stop'
$uuid = [string](Get-CimInstance -ClassName Win32_ComputerSystemProduct -ErrorAction Stop |
    Select-Object -First 1 -ExpandProperty UUID)
$serial = ''
try {
    $logical = Get-CimInstance -ClassName Win32_LogicalDisk -ErrorAction Stop |
        Where-Object { $_.DeviceID -eq $env:SystemDrive } |
        Select-Object -First 1
    if ($logical) {
        foreach ($part in @(Get-CimAssociatedInstance -InputObject $logical -Association Win32_LogicalDiskToPartition -ErrorAction Stop)) {
            foreach ($disk in @(Get-CimAssociatedInstance -InputObject $part -Association Win32_DiskDriveToDiskPartition -ErrorAction Stop)) {
                if (-not [string]::IsNullOrWhiteSpace([string]$disk.SerialNumber)) {
                    $serial = [string]$disk.SerialNumber
                    break
                }
            }
            if (-not [string]::IsNullOrWhiteSpace($serial)) { break }
        }
    }
} catch { }
if ([string]::IsNullOrWhiteSpace($serial)) {
    $serial = [string](Get-CimInstance -ClassName Win32_DiskDrive -ErrorAction Stop |
        Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_.SerialNumber) } |
        Select-Object -First 1 -ExpandProperty SerialNumber)
}
[pscustomobject]@{ uuid = $uuid; disk_serial = $serial } | ConvertTo-Json -Compress
""".strip()


def _leer_hardware_windows() -> dict[str, Any]:
    if os.name != "nt":
        raise LicenciaError(
            "El Hardware ID solo se puede calcular en Windows.",
            "error",
        )

    ejecutable = None
    for candidato in ("powershell.exe", "powershell", "pwsh.exe", "pwsh"):
        ruta = shutil.which(candidato)
        if ruta:
            ejecutable = ruta
            break
    if not ejecutable:
        raise LicenciaError(
            "No se encontró PowerShell para calcular el Hardware ID.",
            "error",
        )

    comando = [
        ejecutable,
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "$OutputEncoding = [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; "
        + _script_hardware_windows(),
    ]
    creacion = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        completado = subprocess.run(
            comando,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=30,
            check=False,
            creationflags=creacion,
        )
    except (OSError, subprocess.SubprocessError) as exc:
        raise LicenciaError(
            "No se pudo ejecutar PowerShell para calcular el Hardware ID.",
            "error",
        ) from exc

    if completado.returncode != 0:
        detalle = (completado.stderr or completado.stdout or "").strip()[:300]
        raise LicenciaError(
            "No se pudo consultar el hardware del equipo"
            + (f": {detalle}" if detalle else "."),
            "error",
        )

    salida = (completado.stdout or "").lstrip("\ufeff").strip()
    try:
        datos = json.loads(salida)
    except json.JSONDecodeError as exc:
        raise LicenciaError(
            "La consulta de hardware devolvió una respuesta inesperada.",
            "error",
        ) from exc
    if not isinstance(datos, dict):
        raise LicenciaError(
            "La consulta de hardware devolvió una respuesta inesperada.",
            "error",
        )
    return datos


@lru_cache(maxsize=1)
def obtener_hardware_id() -> str:
    """Calcula el código de instalación de 16 caracteres para este equipo."""
    if os.name != "nt":
        raise LicenciaError(
            "El Hardware ID solo se puede calcular en Windows.",
            "error",
        )

    datos = _leer_hardware_windows()
    uuid_placa = re.sub(r"\s+", "", str(datos.get("uuid") or "")).strip("{}").upper()
    serial_disco = re.sub(r"\s+", "", str(datos.get("disk_serial") or "")).upper()

    if not uuid_placa and not serial_disco:
        raise LicenciaError(
            "No se pudo obtener el UUID de la placa base ni el serial del disco.",
            "error",
        )

    # En equipos virtuales algún campo puede venir vacío; un marcador estable
    # evita que el Hardware ID cambie entre consultas.
    if not uuid_placa:
        uuid_placa = "SIN_UUID"
    if not serial_disco:
        serial_disco = "SIN_SERIAL"

    huella = hashlib.sha256(
        f"{uuid_placa}|{serial_disco}".encode("utf-8")
    ).hexdigest().upper()[:16]
    return _normalizar_hardware_calculado(huella)


def _decodificar_entrada(contenido: str | bytes) -> dict[str, Any]:
    if isinstance(contenido, bytes):
        if len(contenido) > MAX_LICENSE_BYTES:
            raise LicenciaError("La licencia supera el tamaño máximo permitido.")
        try:
            texto = contenido.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise LicenciaError("La licencia no está codificada en UTF-8.") from exc
    elif isinstance(contenido, str):
        texto = contenido.lstrip("\ufeff")
    else:
        raise LicenciaError("La licencia debe ser texto o un archivo .lic.")

    if len(texto.encode("utf-8")) > MAX_LICENSE_BYTES:
        raise LicenciaError("La licencia supera el tamaño máximo permitido.")
    texto = texto.strip()
    if not texto:
        raise LicenciaError("La licencia está vacía.")

    if texto.lower().startswith("data:"):
        _, separador, resto = texto.partition(",")
        if not separador or ";base64" not in texto[: texto.find(",")].lower():
            raise LicenciaError("La cadena Base64 no tiene un formato válido.")
        texto = resto.strip()

    if texto.startswith("{"):
        try:
            datos = json.loads(texto)
        except json.JSONDecodeError as exc:
            raise LicenciaError("La licencia no contiene un JSON válido.") from exc
    else:
        compacto = re.sub(r"\s+", "", texto)
        if not compacto:
            raise LicenciaError("La licencia está vacía.")
        try:
            binario = base64.b64decode(compacto, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise LicenciaError(
                "La licencia no es un JSON válido ni una cadena Base64 válida."
            ) from exc
        if len(binario) > MAX_LICENSE_BYTES:
            raise LicenciaError("La licencia supera el tamaño máximo permitido.")
        try:
            datos = json.loads(binario.decode("utf-8-sig"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise LicenciaError(
                "La cadena Base64 no contiene una licencia JSON válida."
            ) from exc

    if not isinstance(datos, dict):
        raise LicenciaError("La licencia no tiene la estructura esperada.")
    version = datos.get("version")
    if isinstance(version, bool) or version != LICENSE_VERSION:
        raise LicenciaError("La versión de la licencia no es compatible.")
    if not isinstance(datos.get("payload"), dict):
        raise LicenciaError("La licencia no contiene el bloque payload.")
    if not isinstance(datos.get("signature"), str) or not datos["signature"].strip():
        raise LicenciaError("La licencia no contiene la firma digital.")
    return datos


def _validar_payload(payload: dict[str, Any]) -> dict[str, Any]:
    version = payload.get("version")
    if isinstance(version, bool) or version != LICENSE_VERSION:
        raise LicenciaError("La versión del payload de la licencia no es compatible.")

    hardware_id = normalizar_hardware_id(payload.get("hardware_id"))

    clinica = payload.get("clinica")
    if not isinstance(clinica, str) or not clinica.strip():
        raise LicenciaError("La licencia no contiene el nombre de la clínica.")
    clinica = clinica.strip()
    if len(clinica) > 200:
        raise LicenciaError("El nombre de la clínica de la licencia es demasiado largo.")

    expiracion = payload.get("expiracion")
    if not isinstance(expiracion, str):
        raise LicenciaError("La licencia no contiene una fecha de expiración válida.")
    if expiracion != "PERPETUA":
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", expiracion):
            raise LicenciaError(
                "La expiración de la licencia debe ser YYYY-MM-DD o PERPETUA."
            )
        try:
            date.fromisoformat(expiracion)
        except ValueError as exc:
            raise LicenciaError("La fecha de expiración de la licencia no es válida.") from exc

    max_usuarios = payload.get("max_usuarios")
    if (
        isinstance(max_usuarios, bool)
        or not isinstance(max_usuarios, int)
        or max_usuarios < 1
    ):
        raise LicenciaError("El máximo de usuarios de la licencia no es válido.")

    licencia_id = payload.get("licencia_id")
    if licencia_id is not None and not isinstance(licencia_id, str):
        raise LicenciaError("El identificador de la licencia no es válido.")
    if isinstance(licencia_id, str) and len(licencia_id) > 100:
        raise LicenciaError("El identificador de la licencia es demasiado largo.")

    emitida = payload.get("emitida")
    if emitida is not None and not isinstance(emitida, str):
        raise LicenciaError("La fecha de emisión de la licencia no es válida.")
    if isinstance(emitida, str) and len(emitida) > 60:
        raise LicenciaError("La fecha de emisión de la licencia no es válida.")

    return {
        "version": LICENSE_VERSION,
        "licencia_id": licencia_id,
        "hardware_id": hardware_id,
        "clinica": clinica,
        "expiracion": expiracion,
        "max_usuarios": max_usuarios,
        "emitida": emitida,
    }


def validar_documento(
    contenido: str | bytes,
    hardware_actual: str | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Valida formato, firma, Hardware ID y expiración de una licencia."""
    datos = _decodificar_entrada(contenido)
    payload = datos["payload"]

    try:
        firma = base64.b64decode(datos["signature"].strip(), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise LicenciaError(
            "La firma digital de la licencia no está en Base64 válido.",
            "firma_invalida",
        ) from exc
    if len(firma) != 64:
        raise LicenciaError(
            "La firma digital de la licencia no tiene el tamaño esperado.",
            "firma_invalida",
        )

    try:
        _llave_publica().verify(firma, serializar_payload(payload))
    except InvalidSignature as exc:
        raise LicenciaError(
            "La firma digital de la licencia no es válida.",
            "firma_invalida",
        ) from exc
    except LicenciaError:
        raise
    except Exception as exc:
        raise LicenciaError(
            "No se pudo verificar la firma digital de la licencia.",
            "firma_invalida",
        ) from exc

    payload_normalizado = _validar_payload(payload)

    if payload_normalizado["hardware_id"] != hardware_actual:
        raise LicenciaError(
            "La licencia no corresponde a este equipo (Hardware ID diferente).",
            "hardware_no_coincide",
        )

    expiracion = payload_normalizado["expiracion"]
    if expiracion != "PERPETUA" and date.fromisoformat(expiracion) < date.today():
        raise LicenciaError(
            f"La licencia expiró el {expiracion}.",
            "expirada",
        )

    return datos, payload_normalizado


def _resultado(
    activa: bool,
    estado: str,
    hardware_id: str | None,
    licencia: dict[str, Any] | None,
    mensaje: str,
) -> dict[str, Any]:
    return {
        "activa": activa,
        "estado": estado,
        "hardware_id": hardware_id,
        "licencia": licencia,
        "mensaje": mensaje,
        "fecha_servidor": date.today().isoformat(),
    }


def _datos_publicos_licencia(payload: dict[str, Any]) -> dict[str, Any]:
    datos = {campo: payload.get(campo) for campo in _CAMPOS_LICENCIA}
    expiracion = payload.get("expiracion")
    if expiracion == "PERPETUA":
        datos["dias_restantes"] = None
    else:
        try:
            datos["dias_restantes"] = max(
                0, (date.fromisoformat(expiracion) - date.today()).days
            )
        except ValueError:
            datos["dias_restantes"] = 0
    return datos


def estado_licencia(ruta: Path | None = None) -> dict[str, Any]:
    """Devuelve el estado actual de la licencia instalada."""
    ruta_licencia = ruta or LICENSE_PATH
    hardware_id: str | None
    try:
        hardware_id = obtener_hardware_id()
    except LicenciaError as exc:
        hardware_id = None
        if not ruta_licencia.exists():
            return _resultado(
                False,
                "inactiva",
                None,
                None,
                "No se encontró una licencia activa y no se pudo calcular el "
                f"Hardware ID: {exc}",
            )
        return _resultado(
            False,
            "error",
            None,
            None,
            f"No se pudo calcular el Hardware ID: {exc}",
        )

    if not ruta_licencia.exists():
        return _resultado(
            False,
            "inactiva",
            hardware_id,
            None,
            "No se encontró una licencia activa. Active VetSys con una licencia válida.",
        )

    try:
        contenido = ruta_licencia.read_bytes()
        _, payload = validar_documento(contenido, hardware_actual=hardware_id)
    except LicenciaError as exc:
        return _resultado(
            False,
            exc.estado,
            hardware_id,
            None,
            str(exc),
        )
    except OSError:
        return _resultado(
            False,
            "error",
            hardware_id,
            None,
            "No se pudo leer el archivo de licencia vetsys.lic.",
        )

    datos = _datos_publicos_licencia(payload)
    mensaje = "Licencia activa."
    if payload["expiracion"] != "PERPETUA":
        dias = datos.get("dias_restantes")
        if isinstance(dias, int) and dias <= 30:
            mensaje = f"Licencia activa. Expira en {dias} día(s)."
    return _resultado(True, "activa", hardware_id, datos, mensaje)


def activar_licencia(contenido: str | bytes, ruta: Path | None = None) -> dict[str, Any]:
    """Valida una licencia y la guarda de forma atómica en AppData."""
    ruta_licencia = ruta or LICENSE_PATH
    hardware_id = obtener_hardware_id()
    datos, _ = validar_documento(contenido, hardware_actual=hardware_id)

    salida = json.dumps(datos, ensure_ascii=False, indent=2) + "\n"
    ruta_licencia.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporal = tempfile.mkstemp(
        prefix=".vetsys-lic-",
        suffix=".tmp",
        dir=str(ruta_licencia.parent),
    )
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as archivo:
            archivo.write(salida)
            archivo.flush()
            os.fsync(archivo.fileno())
        os.replace(temporal, ruta_licencia)
        try:
            os.chmod(ruta_licencia, 0o600)
        except OSError:
            pass
    except OSError as exc:
        try:
            os.unlink(temporal)
        except OSError:
            pass
        raise LicenciaError(
            "No se pudo guardar la licencia en el almacenamiento local.",
            "error",
        ) from exc

    estado = estado_licencia(ruta_licencia)
    if not estado.get("activa"):
        raise LicenciaError(
            "La licencia se guardó pero no quedó activa; verifica el archivo.",
            "error",
        )
    return estado


def licencia_activa() -> bool:
    """Atajo booleano para el middleware y las rutas protegidas."""
    return bool(estado_licencia().get("activa"))


def limite_usuarios_activo() -> int | None:
    """Devuelve el máximo de usuarios de la licencia activa, o None."""
    estado = estado_licencia()
    if not estado.get("activa"):
        return None
    try:
        return int(estado["licencia"]["max_usuarios"])
    except (KeyError, TypeError, ValueError):
        return None


def fecha_actual_utc() -> str:
    """Utilidad para diagnóstico de licencias emitidas."""
    return datetime.now(timezone.utc).isoformat()
