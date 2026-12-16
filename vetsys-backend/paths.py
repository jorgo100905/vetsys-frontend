"""
Rutas persistentes de VetSys.

En Windows los datos se guardan en %LOCALAPPDATA%\\VetSys\\Data para que la
aplicación pueda actualizarse sin tocar Program Files y sin perder información.

Se puede cambiar la ubicación con VETSYS_DATA_DIR (útil para pruebas o para
instalaciones administradas). VETSYS_DB_PATH, VETSYS_SECRET_FILE,
VETSYS_BACKUP_DIR y VETSYS_LICENSE_FILE permiten ajustar cada archivo por
separado.
"""

from __future__ import annotations

import os
from pathlib import Path


def _directorio_base_local() -> Path:
    if os.name == "nt":
        local_app_data = (os.getenv("LOCALAPPDATA") or "").strip()
        if local_app_data:
            return Path(local_app_data)
        return Path.home() / "AppData" / "Local"

    xdg_data_home = (os.getenv("XDG_DATA_HOME") or "").strip()
    if xdg_data_home:
        return Path(xdg_data_home)
    return Path.home() / ".local" / "share"


def _resolver(ruta: str | os.PathLike[str]) -> Path:
    return Path(ruta).expanduser().resolve()


DATA_DIR = _resolver(
    os.getenv("VETSYS_DATA_DIR") or (_directorio_base_local() / "VetSys" / "Data")
)
DB_PATH = _resolver(os.getenv("VETSYS_DB_PATH") or (DATA_DIR / "vetsys.db"))
SECRET_PATH = _resolver(
    os.getenv("VETSYS_SECRET_FILE") or (DATA_DIR / ".vetsys_secret")
)
BACKUP_DIR = _resolver(os.getenv("VETSYS_BACKUP_DIR") or (DATA_DIR / "respaldos"))
LICENSE_PATH = _resolver(
    os.getenv("VETSYS_LICENSE_FILE") or (DATA_DIR / "vetsys.lic")
)

# La carpeta de datos debe existir antes de crear la base o el secreto.
DATA_DIR.mkdir(parents=True, exist_ok=True)
