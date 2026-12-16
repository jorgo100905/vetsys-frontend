# VetSys · Licenciamiento offline (uso del desarrollador)

Este directorio **no forma parte del paquete cliente**. El instalador de VetSys
solo incluye la llave pública dentro de `vetsys-server.exe`; la llave privada y
este generador se quedan del lado del desarrollador.

## Requisitos

- Python 3.11 o superior.
- `cryptography` (`python -m pip install "cryptography>=42,<47"`).

## Archivos

- `generar_licencia.py`: CLI para crear el par de llaves Ed25519 y firmar
  archivos `vetsys.lic`.
- `llaves/private_key.pem`: **llave privada del desarrollador**. No debe
  versionarse, copiarse al cliente ni incluirse en ningún ZIP de entrega.
- `llaves/public_key.pem`: llave pública. Debe coincidir con `PUBLIC_KEY_PEM`
  en `vetsys-backend/licencia.py`.

Respalda `llaves/private_key.pem` en un lugar seguro. Si se pierde, no se
pueden emitir nuevas licencias para los equipos ya activados; si se filtra,
cualquiera podría emitir licencias y sería necesario rotar la llave pública y
recompilar el backend.

## Uso

Crear o verificar las llaves (no sobrescribe un par existente):

```powershell
python licencias-dev\generar_licencia.py --init-keys
```

Emitir una licencia para un equipo:

```powershell
python licencias-dev\generar_licencia.py `
  --hardware-id C8A9-FB40-8604-A6F6 `
  --clinica "Clínica Veterinaria Ejemplo" `
  --expiracion 2027-12-31 `
  --max-usuarios 5 `
  --output licencias-dev\vetsys.lic
```

- `--expiracion`: fecha `YYYY-MM-DD` o `PERPETUA`.
- `--max-usuarios`: entero mayor o igual a 1. El backend bloquea la creación de
  más usuarios cuando se alcanza el límite.
- `--output`: por defecto `vetsys.lic` en el directorio actual. Usa `--force`
  para sobrescribir.
- `--key-dir`: permite usar otro directorio de llaves (útil para pruebas).

El archivo generado es un JSON con `payload` y `signature` (Ed25519). El cliente
lo carga desde la pantalla de activación (`activacion.html`) o lo pega como
JSON/Base64. El backend lo guarda en:

`%LOCALAPPDATA%\VetSys\Data\vetsys.lic`

## Rotación de llaves

Si se necesita rotar el par:

1. Respalda y retira la llave privada anterior.
2. Genera un par nuevo en un directorio limpio.
3. Copia el contenido de `public_key.pem` en `PUBLIC_KEY_PEM` de
   `vetsys-backend/licencia.py`.
4. Recompila `vetsys-server.exe` y el instalador.
5. Emite licencias nuevas para los equipos; las licencias anteriores dejarán de
   ser válidas.
