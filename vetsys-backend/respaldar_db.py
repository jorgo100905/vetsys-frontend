"""
Respaldo diario de VetSys.

Copia la base SQLite de forma consistente (incluye cambios pendientes en WAL),
verifica su integridad y conserva los respaldos de los últimos 7 días.

Por defecto usa %LOCALAPPDATA%\\VetSys\\Data\\vetsys.db y guarda en
%LOCALAPPDATA%\\VetSys\\Data\\respaldos.

Uso:
    python respaldar_db.py
    python respaldar_db.py --dias 14
"""

from __future__ import annotations

import argparse
import sqlite3
from datetime import datetime, timedelta
from pathlib import Path

from paths import BACKUP_DIR, DB_PATH


def _limpiar_respaldos(dias: int) -> int:
    """Elimina archivos de respaldo más antiguos que el periodo indicado."""
    if dias < 1 or not BACKUP_DIR.exists():
        return 0
    limite = datetime.now() - timedelta(days=dias)
    eliminados = 0
    for archivo in BACKUP_DIR.glob("vetsys-*.db"):
        try:
            if datetime.fromtimestamp(archivo.stat().st_mtime) < limite:
                archivo.unlink()
                eliminados += 1
        except OSError:
            # Un archivo bloqueado se conserva; se intentará en la siguiente ejecución.
            continue
    return eliminados


def crear_respaldo(dias: int = 7) -> Path:
    if not DB_PATH.exists():
        raise FileNotFoundError(f"No se encontró la base de datos: {DB_PATH}")

    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    marca = datetime.now().strftime("%Y%m%d-%H%M%S")
    destino = BACKUP_DIR / f"vetsys-{marca}.db"

    origen = sqlite3.connect(str(DB_PATH), timeout=10)
    respaldo = sqlite3.connect(str(destino))
    try:
        origen.backup(respaldo)
        respaldo.commit()
        resultado = respaldo.execute("PRAGMA integrity_check").fetchone()
        if not resultado or resultado[0] != "ok":
            raise RuntimeError(f"El respaldo no pasó la verificación: {resultado}")
    except Exception:
        respaldo.close()
        origen.close()
        destino.unlink(missing_ok=True)
        raise
    finally:
        try:
            respaldo.close()
        except Exception:
            pass
        try:
            origen.close()
        except Exception:
            pass

    eliminados = _limpiar_respaldos(dias)
    print(f"Respaldo creado: {destino}")
    print(f"Integridad: correcta | Respaldos antiguos eliminados: {eliminados}")
    return destino


def main() -> None:
    parser = argparse.ArgumentParser(description="Respalda la base de datos de VetSys")
    parser.add_argument(
        "--dias",
        type=int,
        default=7,
        help="Días de respaldo que se conservarán (por defecto: 7)",
    )
    args = parser.parse_args()
    crear_respaldo(max(1, args.dias))


if __name__ == "__main__":
    main()
