"""Arranque programático de VetSys para el ejecutable de escritorio.

Uvicorn se inicia en 127.0.0.1. Electron elige un puerto libre y lo pasa con
--port; si se ejecuta manualmente, se intenta el puerto 8000 y, si está ocupado,
se selecciona otro disponible.

El ejecutable generado con PyInstaller usa --noconsole, por lo que los mensajes
se escriben en %LOCALAPPDATA%\\VetSys\\Data\\vetsys-server.log.
"""

from __future__ import annotations

import argparse
import json
import logging
import multiprocessing
import os
import socket
from logging.handlers import RotatingFileHandler
from pathlib import Path

from paths import DATA_DIR


def _configurar_log(nivel: str) -> Path:
    ruta_log = Path(
        os.getenv("VETSYS_SERVER_LOG") or (DATA_DIR / "vetsys-server.log")
    ).expanduser()
    ruta_log.parent.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(
        ruta_log,
        maxBytes=1_000_000,
        backupCount=3,
        encoding="utf-8",
    )
    handler.setFormatter(
        logging.Formatter(
            "%(asctime)s %(levelname)s [%(name)s] %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        )
    )
    logging.basicConfig(
        level=getattr(logging, nivel.upper(), logging.INFO),
        handlers=[handler],
        force=True,
    )
    return ruta_log


def _puerto_disponible(preferido: int, host: str, estricto: bool = False) -> int:
    """Devuelve el puerto preferido o un puerto libre del sistema."""
    if preferido > 0:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as prueba:
            prueba.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                prueba.bind((host, preferido))
                return preferido
            except OSError as error:
                if estricto:
                    raise RuntimeError(
                        f"El puerto {preferido} no está disponible en {host}"
                    ) from error
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as libre:
        libre.bind((host, 0))
        return int(libre.getsockname()[1])


def _escribir_runtime(puerto: int, host: str) -> Path:
    ruta = DATA_DIR / "server-runtime.json"
    ruta.write_text(
        json.dumps(
            {
                "pid": os.getpid(),
                "host": host,
                "port": puerto,
                "url": f"http://{host}:{puerto}",
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    return ruta


def main() -> int:
    parser = argparse.ArgumentParser(description="Servidor local de VetSys")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument(
        "--strict-port",
        action="store_true",
        help="Falla si el puerto indicado está ocupado, en vez de elegir otro.",
    )
    parser.add_argument(
        "--log-level",
        default=os.getenv("VETSYS_LOG_LEVEL", "info"),
        choices=["critical", "error", "warning", "info", "debug", "trace"],
    )
    args = parser.parse_args()

    ruta_log = _configurar_log(args.log_level)
    logger = logging.getLogger("vetsys.server")
    runtime = None
    try:
        from main import app
        import uvicorn

        puerto = _puerto_disponible(args.port, args.host, args.strict_port)
        runtime = _escribir_runtime(puerto, args.host)
        logger.info(
            "Iniciando VetSys en http://%s:%s (PID %s, log %s)",
            args.host,
            puerto,
            os.getpid(),
            ruta_log,
        )
        configuracion = uvicorn.Config(
            app,
            host=args.host,
            port=puerto,
            log_config=None,
            access_log=False,
            server_header=False,
            log_level=args.log_level,
        )
        uvicorn.Server(configuracion).run()
        logger.info("Servidor detenido")
        return 0
    except Exception:
        logger.exception("No se pudo iniciar el servidor VetSys")
        return 1
    finally:
        if runtime is not None:
            try:
                runtime.unlink(missing_ok=True)
            except OSError:
                pass


if __name__ == "__main__":
    multiprocessing.freeze_support()
    raise SystemExit(main())
