#!/usr/bin/env python3
"""Generador de licencias offline de VetSys (uso exclusivo del desarrollador).

Este script NO forma parte del paquete cliente. Mantiene la llave privada fuera
del ejecutable y del instalador; el backend solo contiene la llave pública.

Ejemplos:
    python generar_licencia.py --init-keys
    python generar_licencia.py --hardware-id ABCD-1234-EF56-7890 \
        --clinica "Clínica Veterinaria Ejemplo" \
        --expiracion 2027-12-31 --max-usuarios 5 \
        --output vetsys.lic

La licencia generada es un JSON firmado con Ed25519. La firma cubre el payload
serializado de forma canónica (JSON con claves ordenadas y sin espacios).
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import sys
import uuid
from datetime import date, datetime, timezone
from pathlib import Path

try:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
except ImportError as exc:  # pragma: no cover - mensaje para el desarrollador
    raise SystemExit(
        "Falta la dependencia 'cryptography'. Instálala con: "
        "python -m pip install 'cryptography>=42,<47'"
    ) from exc


BASE_DIR = Path(__file__).resolve().parent
DEFAULT_KEY_DIR = BASE_DIR / "llaves"
PRIVATE_KEY_NAME = "private_key.pem"
PUBLIC_KEY_NAME = "public_key.pem"
LICENSE_VERSION = 1


def serializar_payload(payload: dict) -> bytes:
    """Serialización canónica compartida con el backend."""
    return json.dumps(
        payload,
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")


def normalizar_hardware_id(valor: str) -> str:
    compacto = re.sub(r"[^0-9A-Fa-f]", "", valor or "").upper()
    if len(compacto) != 16:
        raise ValueError(
            "El Hardware ID debe tener 16 caracteres hexadecimales, "
            "por ejemplo ABCD-1234-EF56-7890."
        )
    return "-".join(compacto[i : i + 4] for i in range(0, 16, 4))


def normalizar_expiracion(valor: str) -> str:
    valor = (valor or "").strip()
    if valor.upper() == "PERPETUA":
        return "PERPETUA"
    try:
        fecha = date.fromisoformat(valor)
    except ValueError as exc:
        raise ValueError(
            "La expiración debe ser una fecha YYYY-MM-DD o la palabra PERPETUA."
        ) from exc
    return fecha.isoformat()


def cargar_llave_privada(ruta: Path) -> Ed25519PrivateKey:
    try:
        llave = serialization.load_pem_private_key(
            ruta.read_bytes(),
            password=None,
        )
    except Exception as exc:
        raise SystemExit(f"No se pudo leer la llave privada {ruta}: {exc}") from exc
    if not isinstance(llave, Ed25519PrivateKey):
        raise SystemExit(f"La llave {ruta} no es una llave Ed25519.")
    return llave


def pem_publica(llave_privada: Ed25519PrivateKey) -> bytes:
    return llave_privada.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )


def asegurar_llaves(directorio: Path) -> tuple[Path, Path, bool]:
    """Crea el par Ed25519 si no existe. Devuelve (privada, pública, creada)."""
    directorio.mkdir(parents=True, exist_ok=True)
    privada = directorio / PRIVATE_KEY_NAME
    publica = directorio / PUBLIC_KEY_NAME

    if privada.exists() and publica.exists():
        llave = cargar_llave_privada(privada)
        esperada = pem_publica(llave)
        if publica.read_bytes().strip() != esperada.strip():
            raise SystemExit(
                "public_key.pem no corresponde a private_key.pem. "
                "Restaura el par correcto antes de firmar licencias."
            )
        return privada, publica, False

    if privada.exists() and not publica.exists():
        llave = cargar_llave_privada(privada)
        publica.write_bytes(pem_publica(llave))
        os.chmod(publica, 0o644)
        return privada, publica, False

    if publica.exists() and not privada.exists():
        raise SystemExit(
            "Existe public_key.pem pero falta private_key.pem. "
            "Restaura la llave privada desde tu respaldo; no se generará un par "
            "nuevo porque invalidaría las licencias ya emitidas."
        )

    llave = Ed25519PrivateKey.generate()
    privada.write_bytes(
        llave.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.PKCS8,
            encryption_algorithm=serialization.NoEncryption(),
        )
    )
    publica.write_bytes(pem_publica(llave))
    try:
        os.chmod(privada, 0o600)
        os.chmod(publica, 0o644)
    except OSError:
        pass
    return privada, publica, True


def crear_licencia(
    llave_privada: Ed25519PrivateKey,
    hardware_id: str,
    clinica: str,
    expiracion: str,
    max_usuarios: int,
) -> dict:
    payload = {
        "version": LICENSE_VERSION,
        "licencia_id": uuid.uuid4().hex,
        "hardware_id": normalizar_hardware_id(hardware_id),
        "clinica": clinica.strip(),
        "expiracion": normalizar_expiracion(expiracion),
        "max_usuarios": max_usuarios,
        "emitida": datetime.now(timezone.utc)
        .replace(microsecond=0)
        .isoformat()
        .replace("+00:00", "Z"),
    }
    firma = llave_privada.sign(serializar_payload(payload))
    return {
        "version": LICENSE_VERSION,
        "payload": payload,
        "signature": base64.b64encode(firma).decode("ascii"),
    }


def imprimir_llave_publica(publica: Path) -> None:
    print("\nLlave pública (debe coincidir con PUBLIC_KEY_PEM del backend):")
    print(publica.read_text(encoding="utf-8").strip())
    print()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Genera llaves Ed25519 y licencias offline para VetSys.",
    )
    parser.add_argument(
        "--key-dir",
        type=Path,
        default=DEFAULT_KEY_DIR,
        help=f"Directorio de llaves (por defecto: {DEFAULT_KEY_DIR})",
    )
    parser.add_argument(
        "--init-keys",
        action="store_true",
        help="Solo crea o verifica el par de llaves y muestra la llave pública.",
    )
    parser.add_argument("--hardware-id", help="Hardware ID de 16 caracteres (XXXX-XXXX-XXXX-XXXX).")
    parser.add_argument("--clinica", help="Nombre de la clínica o cliente.")
    parser.add_argument(
        "--expiracion",
        help="Fecha YYYY-MM-DD o PERPETUA.",
    )
    parser.add_argument("--max-usuarios", type=int, help="Número máximo de usuarios.")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("vetsys.lic"),
        help="Archivo de salida (por defecto: vetsys.lic).",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Sobrescribe el archivo de salida si ya existe.",
    )
    parser.add_argument(
        "--print-public-key",
        action="store_true",
        help="Muestra la llave pública después de crearla o verificarla.",
    )
    args = parser.parse_args(argv)

    privada, publica, creada = asegurar_llaves(args.key_dir)

    if args.init_keys or not args.hardware_id:
        if creada:
            print(f"Par de llaves Ed25519 creado en {args.key_dir}")
            print(
                "IMPORTANTE: copia public_key.pem en PUBLIC_KEY_PEM de "
                "vetsys-backend/licencia.py y recompila el backend."
            )
        else:
            print(f"Par de llaves existente en {args.key_dir}")
        if args.print_public_key or args.init_keys:
            imprimir_llave_publica(publica)
        return 0

    if not args.clinica or not args.expiracion or args.max_usuarios is None:
        parser.error(
            "Para generar una licencia se requieren --hardware-id, --clinica, "
            "--expiracion y --max-usuarios."
        )
    if args.max_usuarios < 1:
        parser.error("--max-usuarios debe ser un entero mayor o igual a 1.")
    clinica = args.clinica.strip()
    if not clinica:
        parser.error("--clinica no puede estar vacío.")

    try:
        expiracion = normalizar_expiracion(args.expiracion)
        hardware_id = normalizar_hardware_id(args.hardware_id)
    except ValueError as exc:
        parser.error(str(exc))

    llave = cargar_llave_privada(privada)
    licencia = crear_licencia(
        llave,
        hardware_id,
        clinica,
        expiracion,
        args.max_usuarios,
    )

    salida = args.output.expanduser().resolve()
    if salida.exists() and not args.force:
        raise SystemExit(
            f"El archivo {salida} ya existe. Usa --force para sobrescribirlo."
        )
    salida.parent.mkdir(parents=True, exist_ok=True)
    salida.write_text(
        json.dumps(licencia, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    print("Licencia generada correctamente.")
    print(f"  Archivo:      {salida}")
    print(f"  Clínica:      {licencia['payload']['clinica']}")
    print(f"  Hardware ID:  {licencia['payload']['hardware_id']}")
    print(f"  Expiración:   {licencia['payload']['expiracion']}")
    print(f"  Máx. usuarios:{licencia['payload']['max_usuarios']:>3}")
    if expiracion != "PERPETUA" and date.fromisoformat(expiracion) < date.today():
        print("  ADVERTENCIA: la fecha de expiración ya pasó; la licencia no será aceptada.")
    if args.print_public_key:
        imprimir_llave_publica(publica)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print("\nCancelado.", file=sys.stderr)
        raise SystemExit(130)
