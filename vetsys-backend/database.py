import os
from datetime import datetime, timezone
from decimal import Decimal
from sqlalchemy import (
    Boolean,
    create_engine,
    Column,
    DateTime,
    Integer,
    Numeric,
    String,
    Float,
    ForeignKey,
    inspect,
    text,
    event,
)
from sqlalchemy.orm import declarative_base, sessionmaker, relationship

from paths import DB_PATH

# La URL puede cambiarse a PostgreSQL sin tocar los modelos:
#   set VETSYS_DATABASE_URL=postgresql+psycopg://usuario:clave@localhost/vetsys
# En Windows, por defecto la base vive en %LOCALAPPDATA%\VetSys\Data\vetsys.db.
SQLALCHEMY_DATABASE_URL = os.getenv("VETSYS_DATABASE_URL") or (
    f"sqlite:///{DB_PATH.as_posix()}"
)
ES_SQLITE = SQLALCHEMY_DATABASE_URL.startswith("sqlite")

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False} if ES_SQLITE else {},
    pool_pre_ping=True,
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


@event.listens_for(engine, "connect")
def _configurar_sqlite(dbapi_connection, connection_record):
    """Activa llaves foráneas y WAL para lecturas y escrituras concurrentes."""
    if not ES_SQLITE:
        return
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA synchronous=NORMAL")
    cursor.execute("PRAGMA busy_timeout=5000")
    cursor.close()

# 1. TABLA DE DUEÑOS (PROPIETARIOS)
class PropietarioDB(Base):
    __tablename__ = "propietarios"
    id = Column(Integer, primary_key=True, index=True)
    nombre = Column(String, index=True)
    apellido = Column(String, index=True)
    telefono = Column(String, index=True)
    correo = Column(String, nullable=True)
    direccion = Column(String, nullable=True)

    # Relación: Un dueño puede tener varias mascotas
    mascotas = relationship("MascotaDB", back_populates="propietario")

# 2. TABLA DE MASCOTAS (PACIENTES)
class MascotaDB(Base):
    __tablename__ = "mascotas"
    id = Column(Integer, primary_key=True, index=True)
    propietario_id = Column(Integer, ForeignKey("propietarios.id"), index=True)
    codigoExpediente = Column(String, unique=True, index=True)
    nombre = Column(String, index=True)
    especie = Column(String, index=True)
    raza = Column(String)
    sexo = Column(String)
    activo = Column(
        Boolean,
        nullable=False,
        default=True,
        server_default=text("1"),
        index=True,
    )
    
    # Relaciones
    propietario = relationship("PropietarioDB", back_populates="mascotas")
    consultas = relationship("ConsultaDB", back_populates="mascota")
    vacunas = relationship("VacunaDB", back_populates="mascota")
    desparasitantes = relationship("DesparasitanteDB", back_populates="mascota")
    citas = relationship("CitaDB", back_populates="mascota")

class ProductoDB(Base):
    __tablename__ = "productos"
    id = Column(Integer, primary_key=True, index=True)
    codigo = Column(String, unique=True, index=True)
    nombre = Column(String, index=True)
    precio = Column(Numeric(10, 2))
    stock = Column(Integer)
    categoria = Column(String, index=True)
    precioCompra = Column(Numeric(10, 2), nullable=True)
    stockMinimo = Column(Integer, default=5)

class ConsultaDB(Base):
    __tablename__ = "consultas"
    id = Column(Integer, primary_key=True, index=True)
    idPaciente = Column(Integer, ForeignKey("mascotas.id"), index=True)
    peso = Column(Float)
    temperatura = Column(Float)
    frecuenciaCardiaca = Column(Integer, nullable=True)
    frecuenciaRespiratoria = Column(Integer, nullable=True)
    motivo = Column(String)
    diagnostico = Column(String)
    tratamiento = Column(String)
    fecha = Column(String, index=True)

    mascota = relationship("MascotaDB", back_populates="consultas")

class VacunaDB(Base):
    __tablename__ = "vacunas"
    id = Column(Integer, primary_key=True, index=True)
    idPaciente = Column(Integer, ForeignKey("mascotas.id"), index=True)
    nombre = Column(String)
    fecha = Column(String, index=True)
    proximaDosis = Column(String, nullable=True)
    notas = Column(String, nullable=True)

    mascota = relationship("MascotaDB", back_populates="vacunas")

class DesparasitanteDB(Base):
    __tablename__ = "desparasitantes"
    id = Column(Integer, primary_key=True, index=True)
    idPaciente = Column(Integer, ForeignKey("mascotas.id"), index=True)
    nombre = Column(String)
    fecha = Column(String, index=True)
    proximaDosis = Column(String, nullable=True)
    notas = Column(String, nullable=True)

    mascota = relationship("MascotaDB", back_populates="desparasitantes")

class CitaDB(Base):
    __tablename__ = "citas"
    id = Column(Integer, primary_key=True, index=True)
    paciente = Column(String)
    mascotaId = Column(Integer, ForeignKey("mascotas.id"), nullable=True, index=True)
    fecha = Column(String, index=True)
    hora = Column(String)
    tipo = Column(String)
    motivo = Column(String, nullable=True)

    mascota = relationship("MascotaDB", back_populates="citas")

class TurnoCajaDB(Base):
    __tablename__ = "turnos_caja"

    id = Column(Integer, primary_key=True, index=True)
    usuario_apertura_id = Column(Integer, nullable=False, index=True)
    usuario_apertura_nombre = Column(String, nullable=False)
    usuario_cierre_id = Column(Integer, nullable=True, index=True)
    usuario_cierre_nombre = Column(String, nullable=True)
    fecha_apertura = Column(String, nullable=False, index=True)
    fecha_cierre = Column(String, nullable=True, index=True)
    fondo_inicial = Column(
        Numeric(10, 2),
        nullable=False,
        default=Decimal("0.00"),
        server_default=text("0.00"),
    )
    total_ventas_efectivo = Column(
        Numeric(10, 2),
        nullable=False,
        default=Decimal("0.00"),
        server_default=text("0.00"),
    )
    total_ventas_tarjeta = Column(
        Numeric(10, 2),
        nullable=False,
        default=Decimal("0.00"),
        server_default=text("0.00"),
    )
    total_ventas_otros = Column(
        Numeric(10, 2),
        nullable=False,
        default=Decimal("0.00"),
        server_default=text("0.00"),
    )
    total_entradas = Column(
        Numeric(10, 2),
        nullable=False,
        default=Decimal("0.00"),
        server_default=text("0.00"),
    )
    total_salidas = Column(
        Numeric(10, 2),
        nullable=False,
        default=Decimal("0.00"),
        server_default=text("0.00"),
    )
    efectivo_esperado = Column(Numeric(10, 2), nullable=True)
    efectivo_contado = Column(Numeric(10, 2), nullable=True)
    diferencia = Column(Numeric(10, 2), nullable=True)
    estado = Column(
        String,
        nullable=False,
        default="ABIERTA",
        server_default=text("'ABIERTA'"),
        index=True,
    )
    observaciones_cierre = Column(String, nullable=True)


class MovimientoCajaDB(Base):
    __tablename__ = "movimientos_caja"

    id = Column(Integer, primary_key=True, index=True)
    turno_id = Column(Integer, ForeignKey("turnos_caja.id"), nullable=False, index=True)
    tipo = Column(String, nullable=False, index=True)
    monto = Column(Numeric(10, 2), nullable=False)
    concepto = Column(String, nullable=False)
    usuario_id = Column(Integer, nullable=False, index=True)
    usuario_nombre = Column(String, nullable=False)
    fecha_hora = Column(String, nullable=False, index=True)


class VentaDB(Base):
    __tablename__ = "ventas"
    id = Column(Integer, primary_key=True, index=True)
    idCliente = Column(String, index=True)
    metodoPago = Column(String, index=True)
    totalCobrado = Column(Numeric(10, 2))
    fechaVenta = Column(String, index=True)
    productos = Column(String)
    turno_id = Column(Integer, ForeignKey("turnos_caja.id"), nullable=True, index=True)
    estado = Column(
        String,
        nullable=False,
        default="COMPLETADA",
        server_default=text("'COMPLETADA'"),
        index=True,
    )
    monto_devuelto = Column(
        Numeric(10, 2),
        nullable=False,
        default=Decimal("0.00"),
        server_default=text("0.00"),
    )

class ConfigDB(Base):
    __tablename__ = "configuracion"
    id = Column(Integer, primary_key=True, index=True)
    nombreClinica = Column(String, default="")
    direccion = Column(String, default="")
    telefono = Column(String, default="")
    correo = Column(String, default="", nullable=True)
    veterinarioResponsable = Column(String, default="")
    cedula = Column(String, default="")
    impuestoIva = Column(Float, default=16.0)

class HospitalizacionDB(Base):
    __tablename__ = "hospitalizaciones"
    
    # CORREGIDO: primary_key=True (en lugar de primary_primary=True)
    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    mascotaId = Column(Integer, ForeignKey("mascotas.id"), nullable=False, index=True)
    jaula = Column(String, default="Jaula 1")
    motivoIngreso = Column(String, nullable=False)
    fechaIngreso = Column(String, nullable=False)
    fechaAlta = Column(String, nullable=True)
    estado = Column(String, default="INTERNADO", index=True)

class MonitoreoDB(Base):
    __tablename__ = "monitoreos_hospitalizacion"
    
    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    hospitalizacionId = Column(Integer, ForeignKey("hospitalizaciones.id"), nullable=False, index=True)
    fechaHora = Column(String, nullable=False, index=True)
    temperatura = Column(Float, nullable=True)
    frecuenciaCardiaca = Column(Integer, nullable=True)
    frecuenciaRespiratoria = Column(Integer, nullable=True)
    medicamentoAplicado = Column(String, nullable=True)
    observaciones = Column(String, nullable=True)   

class UsuarioDB(Base):
    __tablename__ = "usuarios"
    
    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    nombre = Column(String, nullable=False)
    username = Column(String, unique=True, index=True, nullable=False)
    password_hash = Column(String, nullable=False)
    rol = Column(String, default="VETERINARIO", index=True)  # ADMIN, VETERINARIO, RECEPCION, INVENTARIO, CAJERO
    token_version = Column("tokenVersion", Integer, default=0, nullable=False)

class TokenRevocadoDB(Base):
    """Tokens JWT cerrados explícitamente; se conservan hasta su expiración."""
    __tablename__ = "tokens_revocados"

    id = Column(Integer, primary_key=True, index=True)
    jti = Column(String, unique=True, index=True, nullable=False)
    expira = Column(Integer, index=True, nullable=False)
    creado = Column(String, nullable=False)


class AuditoriaDB(Base):
    """Registro de acciones relevantes para trazabilidad y soporte."""
    __tablename__ = "auditoria"

    id = Column(Integer, primary_key=True, index=True)
    usuario = Column(String, nullable=False, index=True)
    rol = Column(String, nullable=False, index=True)
    accion = Column(String, nullable=False, index=True)
    entidad = Column(String, nullable=False, index=True)
    detalle = Column(String, nullable=True)
    fechaHora = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
        index=True,
    )


Base.metadata.create_all(bind=engine)


def migrar_esquema_productos():
    """Agrega columnas nuevas a bases de datos creadas antes de este cambio."""
    inspector = inspect(engine)
    if "productos" not in inspector.get_table_names():
        return

    columnas = {columna["name"] for columna in inspector.get_columns("productos")}
    with engine.begin() as conexion:
        if "precioCompra" not in columnas:
            conexion.execute(text("ALTER TABLE productos ADD COLUMN precioCompra NUMERIC(10, 2)"))
        if "stockMinimo" not in columnas:
            conexion.execute(text("ALTER TABLE productos ADD COLUMN stockMinimo INTEGER DEFAULT 5"))


def migrar_esquema_mascotas():
    """Agrega la baja lógica a mascotas creadas antes de la Fase 2."""
    inspector = inspect(engine)
    if "mascotas" not in inspector.get_table_names():
        return

    columnas = {columna["name"] for columna in inspector.get_columns("mascotas")}
    if "activo" not in columnas:
        with engine.begin() as conexion:
            conexion.execute(
                text(
                    "ALTER TABLE mascotas "
                    "ADD COLUMN activo BOOLEAN NOT NULL DEFAULT 1"
                )
            )
            conexion.execute(
                text("UPDATE mascotas SET activo = 1 WHERE activo IS NULL")
            )


def _columna_es_numerica(tabla: str, columna: str) -> bool:
    """Detecta si una columna monetaria ya usa NUMERIC/DECIMAL."""
    inspector = inspect(engine)
    if tabla not in inspector.get_table_names():
        return True
    for datos in inspector.get_columns(tabla):
        if datos["name"] == columna:
            tipo = str(datos["type"]).upper()
            return tipo.startswith("NUMERIC") or tipo.startswith("DECIMAL")
    return True


def migrar_esquema_monetario():
    """Convierte columnas FLOAT históricas a NUMERIC(10, 2) sin perder filas.

    SQLite no permite cambiar el tipo de una columna con ALTER TABLE, así que
    se recrea la tabla y se copian los valores redondeados a dos decimales.
    """
    if not ES_SQLITE:
        return

    tablas = set(inspect(engine).get_table_names())
    productos_desactualizados = "productos" in tablas and (
        not _columna_es_numerica("productos", "precio")
        or not _columna_es_numerica("productos", "precioCompra")
    )
    if productos_desactualizados:
        with engine.begin() as conexion:
            conexion.execute(text("DROP TABLE IF EXISTS productos_nueva"))
            conexion.execute(text(
                """
                CREATE TABLE productos_nueva (
                    id INTEGER NOT NULL PRIMARY KEY,
                    codigo VARCHAR,
                    nombre VARCHAR,
                    precio NUMERIC(10, 2),
                    stock INTEGER,
                    categoria VARCHAR,
                    precioCompra NUMERIC(10, 2),
                    stockMinimo INTEGER DEFAULT 5
                )
                """
            ))
            conexion.execute(text(
                """
                INSERT INTO productos_nueva
                    (id, codigo, nombre, precio, stock, categoria, precioCompra, stockMinimo)
                SELECT
                    id,
                    codigo,
                    nombre,
                    CASE WHEN precio IS NULL THEN NULL ELSE ROUND(precio, 2) END,
                    stock,
                    categoria,
                    CASE WHEN precioCompra IS NULL THEN NULL ELSE ROUND(precioCompra, 2) END,
                    COALESCE(stockMinimo, 5)
                FROM productos
                """
            ))
            conexion.execute(text("DROP TABLE productos"))
            conexion.execute(text("ALTER TABLE productos_nueva RENAME TO productos"))

    if "ventas" in tablas and not _columna_es_numerica("ventas", "totalCobrado"):
        with engine.begin() as conexion:
            conexion.execute(text("DROP TABLE IF EXISTS ventas_nueva"))
            conexion.execute(text(
                """
                CREATE TABLE ventas_nueva (
                    id INTEGER NOT NULL PRIMARY KEY,
                    idCliente VARCHAR,
                    metodoPago VARCHAR,
                    totalCobrado NUMERIC(10, 2),
                    fechaVenta VARCHAR,
                    productos VARCHAR
                )
                """
            ))
            conexion.execute(text(
                """
                INSERT INTO ventas_nueva
                    (id, idCliente, metodoPago, totalCobrado, fechaVenta, productos)
                SELECT
                    id,
                    idCliente,
                    metodoPago,
                    CASE WHEN totalCobrado IS NULL THEN NULL ELSE ROUND(totalCobrado, 2) END,
                    fechaVenta,
                    productos
                FROM ventas
                """
            ))
            conexion.execute(text("DROP TABLE ventas"))
            conexion.execute(text("ALTER TABLE ventas_nueva RENAME TO ventas"))


def migrar_esquema_caja():
    """Agrega columnas de caja a ventas creadas antes de Caja y Finanzas."""
    inspector = inspect(engine)
    if "ventas" not in inspector.get_table_names():
        return

    columnas = {columna["name"] for columna in inspector.get_columns("ventas")}
    with engine.begin() as conexion:
        if "turno_id" not in columnas:
            conexion.execute(
                text("ALTER TABLE ventas ADD COLUMN turno_id INTEGER REFERENCES turnos_caja(id)")
            )
        if "estado" not in columnas:
            conexion.execute(
                text(
                    "ALTER TABLE ventas "
                    "ADD COLUMN estado VARCHAR NOT NULL DEFAULT 'COMPLETADA'"
                )
            )
        if "monto_devuelto" not in columnas:
            conexion.execute(
                text(
                    "ALTER TABLE ventas "
                    "ADD COLUMN monto_devuelto NUMERIC(10, 2) NOT NULL DEFAULT 0.00"
                )
            )
        conexion.execute(
            text(
                "UPDATE ventas SET estado = 'COMPLETADA' "
                "WHERE estado IS NULL OR TRIM(estado) = ''"
            )
        )
        conexion.execute(
            text("UPDATE ventas SET monto_devuelto = 0.00 WHERE monto_devuelto IS NULL")
        )


def migrar_esquema_citas():
    """Agrega mascotaId y vincula las citas históricas cuando el nombre es único."""
    inspector = inspect(engine)
    if "citas" not in inspector.get_table_names():
        return

    columnas = {columna["name"] for columna in inspector.get_columns("citas")}
    if "mascotaId" not in columnas:
        with engine.begin() as conexion:
            conexion.execute(
                text("ALTER TABLE citas ADD COLUMN mascotaId INTEGER REFERENCES mascotas(id)")
            )

    with engine.begin() as conexion:
        pendientes = conexion.execute(
            text("SELECT id, paciente FROM citas WHERE mascotaId IS NULL")
        ).fetchall()
        for cita_id, paciente in pendientes:
            if not (paciente or "").strip():
                continue
            coincidencias = conexion.execute(
                text("SELECT id FROM mascotas WHERE nombre = :nombre"),
                {"nombre": paciente.strip()},
            ).fetchall()
            if len(coincidencias) == 1:
                conexion.execute(
                    text("UPDATE citas SET mascotaId = :mascota_id WHERE id = :cita_id"),
                    {"mascota_id": coincidencias[0][0], "cita_id": cita_id},
                )


def migrar_esquema_usuarios():
    """Agrega la versión de token usada para invalidar JWT al cambiar contraseña."""
    inspector = inspect(engine)
    if "usuarios" not in inspector.get_table_names():
        return
    columnas = {columna["name"] for columna in inspector.get_columns("usuarios")}
    if "tokenVersion" not in columnas:
        with engine.begin() as conexion:
            conexion.execute(
                text("ALTER TABLE usuarios ADD COLUMN tokenVersion INTEGER NOT NULL DEFAULT 0")
            )


def migrar_indices():
    """Crea índices en bases existentes; en bases nuevas los crea SQLAlchemy."""
    if not ES_SQLITE:
        return
    indices = [
        "CREATE INDEX IF NOT EXISTS ix_propietarios_nombre ON propietarios (nombre)",
        "CREATE INDEX IF NOT EXISTS ix_propietarios_apellido ON propietarios (apellido)",
        "CREATE INDEX IF NOT EXISTS ix_propietarios_telefono ON propietarios (telefono)",
        "CREATE INDEX IF NOT EXISTS ix_mascotas_propietario_id ON mascotas (propietario_id)",
        "CREATE INDEX IF NOT EXISTS ix_mascotas_nombre ON mascotas (nombre)",
        "CREATE INDEX IF NOT EXISTS ix_mascotas_especie ON mascotas (especie)",
        "CREATE INDEX IF NOT EXISTS ix_mascotas_activo ON mascotas (activo)",
        'CREATE UNIQUE INDEX IF NOT EXISTS ix_mascotas_codigoExpediente ON mascotas ("codigoExpediente")',
        'CREATE INDEX IF NOT EXISTS ix_consultas_idPaciente ON consultas ("idPaciente")',
        "CREATE INDEX IF NOT EXISTS ix_consultas_fecha ON consultas (fecha)",
        'CREATE INDEX IF NOT EXISTS ix_vacunas_idPaciente ON vacunas ("idPaciente")',
        "CREATE INDEX IF NOT EXISTS ix_vacunas_fecha ON vacunas (fecha)",
        'CREATE INDEX IF NOT EXISTS ix_desparasitantes_idPaciente ON desparasitantes ("idPaciente")',
        "CREATE INDEX IF NOT EXISTS ix_desparasitantes_fecha ON desparasitantes (fecha)",
        'CREATE INDEX IF NOT EXISTS ix_citas_mascotaId ON citas ("mascotaId")',
        "CREATE INDEX IF NOT EXISTS ix_citas_fecha ON citas (fecha)",
        "CREATE INDEX IF NOT EXISTS ix_citas_fecha_hora ON citas (fecha, hora)",
        'CREATE INDEX IF NOT EXISTS ix_hospitalizaciones_mascotaId ON hospitalizaciones ("mascotaId")',
        "CREATE INDEX IF NOT EXISTS ix_hospitalizaciones_estado ON hospitalizaciones (estado)",
        'CREATE INDEX IF NOT EXISTS ix_monitoreos_hospitalizacion_hospitalizacionId ON monitoreos_hospitalizacion ("hospitalizacionId")',
        'CREATE INDEX IF NOT EXISTS ix_monitoreos_hospitalizacion_fechaHora ON monitoreos_hospitalizacion ("fechaHora")',
        'CREATE INDEX IF NOT EXISTS ix_ventas_idCliente ON ventas ("idCliente")',
        'CREATE INDEX IF NOT EXISTS ix_ventas_metodoPago ON ventas ("metodoPago")',
        'CREATE INDEX IF NOT EXISTS ix_ventas_fechaVenta ON ventas ("fechaVenta")',
        "CREATE INDEX IF NOT EXISTS ix_ventas_id ON ventas (id)",
        "CREATE INDEX IF NOT EXISTS ix_ventas_turno_id ON ventas (turno_id)",
        "CREATE INDEX IF NOT EXISTS ix_ventas_estado ON ventas (estado)",
        "CREATE INDEX IF NOT EXISTS ix_turnos_caja_estado ON turnos_caja (estado)",
        "CREATE INDEX IF NOT EXISTS ix_turnos_caja_fecha_apertura ON turnos_caja (fecha_apertura)",
        "CREATE INDEX IF NOT EXISTS ix_turnos_caja_fecha_cierre ON turnos_caja (fecha_cierre)",
        "CREATE INDEX IF NOT EXISTS ix_turnos_caja_usuario_apertura_id ON turnos_caja (usuario_apertura_id)",
        "CREATE INDEX IF NOT EXISTS ix_turnos_caja_usuario_cierre_id ON turnos_caja (usuario_cierre_id)",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_turnos_caja_una_abierta ON turnos_caja (estado) WHERE estado = 'ABIERTA'",
        "CREATE INDEX IF NOT EXISTS ix_movimientos_caja_turno_id ON movimientos_caja (turno_id)",
        "CREATE INDEX IF NOT EXISTS ix_movimientos_caja_tipo ON movimientos_caja (tipo)",
        "CREATE INDEX IF NOT EXISTS ix_movimientos_caja_usuario_id ON movimientos_caja (usuario_id)",
        "CREATE INDEX IF NOT EXISTS ix_movimientos_caja_fecha_hora ON movimientos_caja (fecha_hora)",
        "CREATE INDEX IF NOT EXISTS ix_productos_nombre ON productos (nombre)",
        "CREATE INDEX IF NOT EXISTS ix_productos_categoria ON productos (categoria)",
        "CREATE INDEX IF NOT EXISTS ix_productos_id ON productos (id)",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_productos_codigo ON productos (codigo)",
        "CREATE INDEX IF NOT EXISTS ix_usuarios_rol ON usuarios (rol)",
        "CREATE INDEX IF NOT EXISTS ix_tokens_revocados_jti ON tokens_revocados (jti)",
        "CREATE INDEX IF NOT EXISTS ix_tokens_revocados_expira ON tokens_revocados (expira)",
        "CREATE INDEX IF NOT EXISTS ix_auditoria_usuario ON auditoria (usuario)",
        "CREATE INDEX IF NOT EXISTS ix_auditoria_rol ON auditoria (rol)",
        "CREATE INDEX IF NOT EXISTS ix_auditoria_accion ON auditoria (accion)",
        "CREATE INDEX IF NOT EXISTS ix_auditoria_entidad ON auditoria (entidad)",
        'CREATE INDEX IF NOT EXISTS ix_auditoria_fechaHora ON auditoria ("fechaHora")',
    ]
    with engine.begin() as conexion:
        for sentencia in indices:
            conexion.execute(text(sentencia))


def preparar_base_restaurada():
    """Recarga el esquema después de reemplazar vetsys.db en caliente.

    La restauración puede traer un respaldo de una fase anterior, por lo que
    se crean las tablas faltantes y se ejecutan las migraciones idempotentes.
    """
    engine.dispose()
    Base.metadata.create_all(bind=engine)
    migrar_esquema_productos()
    migrar_esquema_mascotas()
    migrar_esquema_monetario()
    migrar_esquema_caja()
    migrar_esquema_citas()
    migrar_esquema_usuarios()
    migrar_indices()


migrar_esquema_productos()
migrar_esquema_mascotas()
migrar_esquema_monetario()
migrar_esquema_caja()
migrar_esquema_citas()
migrar_esquema_usuarios()
migrar_indices()
