# 🐾 VetSys — Sistema de Gestión Veterinaria

Aplicación de escritorio y web para administrar una clínica veterinaria: expedientes, citas, consultas, historial clínico, inventario, punto de venta, hospitalización y reportes.

- **Escritorio:** Electron + PyInstaller, instalador NSIS para Windows.
- **Frontend:** HTML5, CSS3 y JavaScript vanilla.
- **Backend:** Python + FastAPI.
- **Base de datos:** SQLite + SQLAlchemy (WAL e índices).
- **Gráficas:** Chart.js 4.6.3 local en `libs/`, con mapa de origen y licencia MIT, sin depender de internet.
- **Seguridad:** Argon2id, JWT con expiración, RBAC, auditoría y límite de intentos.
- **Licenciamiento:** offline con Ed25519, vinculado al Hardware ID del equipo y activable en `activacion.html`.
- **Legal:** Aviso de Privacidad Integral (LFPDPPP) y EULA en `legal.html`, disponibles sin conexión; el instalador exige aceptar `EULA.txt`.
- **Datos:** SQLite en `%LOCALAPPDATA%\VetSys\Data` en Windows.

> Versión de código: `20261216-fase6` — Fase 6 (16 de diciembre de 2026).

---

## 1. Requisitos

### Usuario final de la aplicación de escritorio

- Windows 10 u 11 de 64 bits.
- No requiere Python, Node.js ni conexión a Internet.
- El instalador se ejecuta sin privilegios de administrador y crea accesos directos
  en el escritorio y en el menú Inicio.

### Desarrollo y compilación

- Python 3.10 o superior (probado con 3.13.7).
- Node.js 22.12 o superior y npm (probado con Node 26.15.0 y npm 11.21.3).
- PyInstaller 6.x (`vetsys-backend/requirements-desktop.txt`).
- `cryptography` 42–46 (incluido en `requirements.txt` y necesario para el generador de licencias).
- Un navegador moderno para el modo web de desarrollo.
- Opcional: extensión **Live Server** de VS Code, o Python para servir el frontend.

---

## 2. Instalación y arranque

### Aplicación de escritorio (recomendado)

1. Ejecuta `VetSys-Setup-1.0.0.exe`. El asistente muestra el Contrato de Licencia de Usuario Final (`EULA.txt`); debes aceptarlo para continuar.
2. El instalador es por usuario, no requiere administrador y permite cambiar la
   carpeta de instalación. Crea un acceso directo en el escritorio y otro en el
   menú Inicio.
3. Al abrir VetSys, Electron reserva un puerto libre, inicia
   `resources\vetsys-server.exe`, espera a que `GET /api/health` responda `200`
   y abre `login.html` en una ventana maximizada. Si aún no hay una licencia
   activa, la interfaz redirige a `activacion.html`.
4. En `activacion.html` copia el **Hardware ID** del equipo, solicita al
   proveedor su archivo `vetsys.lic` y cárgalo o pégalo (JSON o Base64). Al
   activarse, VetSys habilita las operaciones de escritura y vuelve al login.
   Sin licencia activa o con la licencia expirada, las escrituras responden
   HTTP 402; la consulta de estado, el login y la salud siguen disponibles.
5. Al cerrar la ventana, Electron detiene el lanzador y el servidor hijo con
   `taskkill /pid <PID> /T /F`, limpia el archivo de estado y finaliza sin dejar
   procesos en segundo plano. El puerto se elige de nuevo en cada arranque.
6. El Aviso de Privacidad y el EULA están disponibles sin conexión en
   `legal.html`; los enlaces discretos están en el pie de `login.html` y de
   `config.html`.

Todos los datos de la aplicación se guardan en:

```text
%LOCALAPPDATA%\VetSys\Data\
├── vetsys.db                 # base SQLite
├── .vetsys_secret            # secreto JWT local
├── vetsys.lic                # licencia Ed25519 activada en este equipo
├── respaldos\                # respaldos manuales y automáticos
├── vetsys-server.log         # registro del backend
├── vetsys-electron.log       # registro de arranque y cierre
└── electron\                 # caché y sesión de Chromium/Electron
```

El instalador **no borra** `%LOCALAPPDATA%\VetSys\Data` al desinstalar. Una
actualización sobre la misma instalación conserva la base, el secreto y los
respaldos.

> El instalador no está firmado digitalmente. Windows puede mostrar SmartScreen;
> usa **Más información > Ejecutar de todas formas** solo si el archivo proviene
> de la entrega oficial y su SHA-256 coincide con el publicado.

#### Compilar el instalador

Desde la raíz del proyecto:

```powershell
npm install
python -m pip install -r vetsys-backend\requirements-desktop.txt
npm run build:server
npm run dist
```

`npm run build:server` genera `vetsys-backend\dist\vetsys-server.exe` con
PyInstaller (`--onefile`, sin consola). `npm run dist` vuelve a compilar el
servidor y genera:

```text
dist\VetSys-Setup-1.0.0.exe
```

Para probar la app sin instalador:

```powershell
npm run dist:dir
$env:LOCALAPPDATA = "$env:TEMP\VetSysSmoke"
.\dist\win-unpacked\VetSys.exe --smoke-test
```

El modo `--smoke-test` valida el arranque del backend, la URL inyectada por
`preload.js`, la CORS desde `file://`, el login y el cierre del servidor. El
resultado se escribe en `%TEMP%\vetsys-smoke-test.json`.

En desarrollo, `npm start` usa `vetsys-server.exe` si existe; si no, ejecuta
`python vetsys-backend\run_server.py`. El frontend web también puede seguir
sirviéndose por separado.

> Si el proyecto está dentro de OneDrive y electron-builder falla con `EBUSY`,
> cierra VetSys, espera a que termine la sincronización y reintenta. Como
> alternativa, compila en una carpeta local:
> `.\node_modules\.bin\electron-builder.cmd --win nsis --x64 --config.directories.output="$env:TEMP\vetsys-dist"`
> y copia el instalador generado a `dist`.

### Backend (modo desarrollo web)

```bash
cd vetsys-backend
python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000
```

La API queda disponible en `http://127.0.0.1:8000` y la documentación interactiva en `http://127.0.0.1:8000/docs`.

Variables opcionales del backend:

| Variable | Uso |
|---|---|
| `VETSYS_DATA_DIR` | Carpeta de datos. Por defecto `%LOCALAPPDATA%\VetSys\Data` en Windows. |
| `VETSYS_DB_PATH` | Ruta alternativa para `vetsys.db`. |
| `VETSYS_SECRET_FILE` | Ruta alternativa para `.vetsys_secret`. |
| `VETSYS_SECRET_KEY` | Clave de firma JWT. Si no se define, se genera un secreto en la carpeta de datos. |
| `VETSYS_TOKEN_MINUTOS` | Duración del token en minutos (por defecto `480` = 8 horas). |
| `VETSYS_CORS_ORIGINS` | Orígenes exactos permitidos, separados por coma. Por defecto incluye `null` y `file://` para Electron. |
| `VETSYS_CORS_ORIGIN_REGEX` | Expresión regular adicional para otros orígenes. La app siempre acepta `file://`, `null` y `http://127.0.0.1`/`http://localhost` en cualquier puerto. |
| `VETSYS_DATABASE_URL` | Cadena de conexión; permite cambiar a PostgreSQL. |
| `VETSYS_BACKUP_DIR` | Carpeta de respaldos (por defecto `%LOCALAPPDATA%\VetSys\Data\respaldos`). |
| `VETSYS_LICENSE_FILE` | Ruta alternativa de la licencia (por defecto `%LOCALAPPDATA%\VetSys\Data\vetsys.lic`). |

La primera vez **no se crea ningún usuario automático**. Al abrir el frontend, el sistema
detecta que la tabla `usuarios` está vacía y muestra el asistente de configuración inicial
(`setup.html`). Ahí se registran los datos de la clínica y el primer usuario `ADMIN`.

También se puede abrir directamente:

```text
http://localhost:8765/setup.html
```

El asistente deja de funcionar en cuanto existe el primer usuario. Para crear más usuarios,
entra con la cuenta administradora a **Configuración**.

> Para una instalación comercial, entrega la carpeta sin `vetsys.db` ni `.vetsys_secret`.
> Ambos se generan en la computadora del cliente durante la primera ejecución.

### Frontend

Sirve la carpeta raíz del proyecto con Live Server o con:

```bash
python -m http.server 8765
```

Abre `http://localhost:8765/login.html` e inicia sesión.

Si necesitas apuntar a otra dirección de API, define `window.VETSYS_API_URL` antes de cargar `api.js`:

```html
<script>window.VETSYS_API_URL = "http://192.168.1.10:8000/api";</script>
<script src="api.js"></script>
```

### Actualización desde fases anteriores

1. Detén el backend y crea un respaldo verificable:

   ```bash
   cd vetsys-backend
   python respaldar_db.py
   ```

2. Sustituye el código por la versión Fase 6 e inicia el backend.
3. Al arrancar, la migración automática:
   - agrega `mascotas.activo` con valor inicial `1`;
   - convierte `productos.precio`, `productos.precioCompra` y
     `ventas.totalCobrado` a `NUMERIC(10, 2)`;
   - conserva todas las filas y redondea los importes históricos a dos decimales.
4. Verifica los conteos de usuarios, propietarios, mascotas, productos, ventas,
   consultas y citas antes de continuar operando.

La migración se ejecuta una sola vez y es idempotente. En esta computadora se
crearon respaldos previos en la carpeta
`%LOCALAPPDATA%\VetSys\Data\respaldos` antes de cada fase. Si vienes de una fase
anterior, puedes descargar un respaldo desde **Configuración > Respaldos y
Restauración** antes de actualizar; no hay cambios destructivos de esquema en
Fase 6 (ni en Fase 5, que solo agregó la validación de licencia).

Para la aplicación de escritorio, instala la nueva versión sobre la anterior.
No es necesario desinstalar ni borrar `%LOCALAPPDATA%\VetSys\Data`: la base, el
secreto, los respaldos y la configuración se conservan. La Fase 5 agrega
`vetsys.lic`; si aún no existe, la app pedirá activarla con el Hardware ID del
equipo antes de permitir escrituras. La Fase 6 actualiza activos locales
(Chart.js 4.6.3), agrega la documentación legal y endurece el cierre de
Electron sin cambiar el formato de la licencia ni el backend.

---

## 3. Datos de demostración

El script ya no usa credenciales predeterminadas. Define un usuario `ADMIN` existente:

```powershell
cd vetsys-backend
$env:VETSYS_SEED_USER = "tu_usuario_admin"
$env:VETSYS_SEED_PASSWORD = "tu_contraseña"
python seed_demo.py
```

Crea pacientes, productos, citas, una consulta, una vacuna, un desparasitante y una venta de ejemplo. El script no duplica datos si ya existen.

Para reiniciar la base desde cero en desarrollo:

1. Detén el servidor.
2. Respalda y elimina `%LOCALAPPDATA%\VetSys\Data\vetsys.db` (y sus archivos `-wal`/`-shm` si existen).
3. Vuelve a iniciar el backend; aparecerá de nuevo el asistente de configuración inicial.
4. Conserva `.vetsys_secret` si quieres mantener válidas las sesiones existentes; si también lo eliminas, se generará otro y todos deberán iniciar sesión de nuevo.

---

## 4. Novedades de la Fase 6

- **Operación 100% offline:** todas las páginas cargan sus estilos y scripts
  desde la carpeta local. No hay CDN, fuentes remotas, `@import` externos ni
  peticiones a Internet; `legal.html` también funciona sin conexión.
- **Chart.js 4.6.3 local:** `libs/chart.umd.min.js` se actualizó a la versión
  estable 4.6.3 con su mapa de origen (`libs/chart.umd.min.js.map`) y licencia
  MIT (`libs/CHARTJS_LICENSE.md`). `reportes.html` lo carga localmente con la
  consulta de caché `?v=20261216-fase6`.
- **Aviso de Privacidad Integral (LFPDPPP):** `legal.html`, `legal.css` y
  `legal.js` ofrecen dos pestañas accesibles (teclado, ARIA y enlace directo
  por `#privacidad`/`#eula`). El aviso está adaptado a clínicas veterinarias y
  al almacenamiento local en `%LOCALAPPDATA%\VetSys\Data`, conforme a la
  LFPDPPP vigente en México (2025), con derechos ARCO, medidas de seguridad,
  conservación, transferencias y autoridad competente.
- **Contrato de Licencia de Usuario Final (EULA):** la segunda pestaña contiene
  el contrato completo (licencia por equipo con Hardware ID, firma Ed25519,
  restricciones, datos y respaldos, garantías, responsabilidad, ley mexicana y
  aceptación). El mismo contrato se entrega en `EULA.txt` en la raíz.
- **Aceptación obligatoria en el instalador:** `package.json` declara
  `nsis.license: "EULA.txt"`. El instalador NSIS muestra el texto del EULA como
  página de aceptación obligatoria antes de instalar; `EULA.txt` se guarda en
  UTF-8 con BOM para conservar acentos en el asistente.
- **Enlaces discretos:** `login.html` y `config.html` incluyen un enlace de pie
  a `legal.html` con estilos en `login.css` y `config.css`; el botón «Volver»
  regresa a la pantalla anterior cuando existe navegación local.
- **Cierre limpio reforzado:** `electron-main.js` comparte una limpieza
  idempotente entre el cierre de la ventana principal, `before-quit` y
  `will-quit`. En Windows ejecuta `taskkill /pid <PID> /T /F` sobre el lanzador
  y el PID real del servidor leído de `server-runtime.json`, elimina el runtime
  y sale con `app.exit()` sin dejar `vetsys-server.exe` huérfano.
- **Versionado de activos:** todas las páginas y redirecciones usan
  `?v=20261216-fase6`; el producto y el instalador conservan la versión 1.0.0.
- **Compatibilidad conservada:** no se modificó el backend, el esquema SQLite,
  la licencia Ed25519, los respaldos, el RBAC ni el flujo de activación.

### Fase 5 (resumen)

- **Licenciamiento offline Ed25519:** al iniciar, el backend valida
  `%LOCALAPPDATA%\VetSys\Data\vetsys.lic` (o `VETSYS_LICENSE_FILE`) y registra
  el resultado en el log. `GET /api/licencia/estado` devuelve el estado, el
  Hardware ID del equipo y los datos públicos de la licencia.
- **Hardware ID:** código legible `XXXX-XXXX-XXXX-XXXX` derivado con SHA-256
  del UUID de placa base (`Win32_ComputerSystemProduct`) y del serial del disco
  de sistema (`Win32_LogicalDisk` → partición → `Win32_DiskDrive`, con respaldo
  en `Win32_DiskDrive`). Si un campo viene vacío se usa un marcador estable
  (`SIN_UUID`/`SIN_SERIAL`); solo falla si faltan ambos.
- **Formato firmado:** JSON `{"version": 1, "payload": {...}, "signature": "..."}`.
  La firma Ed25519 cubre el `payload` en JSON canónico (`sort_keys=True`,
  separadores compactos, UTF-8). El `payload` incluye `licencia_id`,
  `hardware_id`, `clinica`, `expiracion`, `max_usuarios` y `emitida`.
- **Vigencia y límite de usuarios:** la fecha `YYYY-MM-DD` es válida durante
  todo ese día y se considera expirada al día siguiente; también se admite
  `PERPETUA`. `max_usuarios` se aplica al crear usuarios: `POST /api/usuarios`
  responde 403 cuando se alcanza el límite.
- **Activación:** `POST /api/licencia/activar` acepta un archivo `.lic`
  multipart, JSON (`licencia`/`base64`) o texto/Base64; valida firma, formato,
  hardware y vigencia antes de guardar de forma atómica. Una activación
  rechazada no sobrescribe una licencia válida existente.
- **Bloqueo HTTP 402:** sin licencia activa o expirada se bloquean las
  escrituras `POST`/`PUT`/`PATCH`/`DELETE` de `/api/*` con HTTP 402, salvo
  `/api/licencia/*`, `/api/login` y `/api/health`. Las lecturas siguen
  disponibles; `/api/setup/inicializar` también queda bloqueado hasta activar.
- **Interfaz de activación:** `activacion.html`, `activacion.css` y
  `activacion.js` muestran estado, Hardware ID con botón de copiar, carga de
  archivo `.lic` o pegado de JSON/Base64. `auth.js` intercepta respuestas 402 y
  redirige a la activación; `login.js` y `setup.js` comprueban la licencia antes
  de continuar. Todo funciona sin Internet y en español.
- **Generador del desarrollador:** `licencias-dev/generar_licencia.py` queda
  fuera del paquete cliente y `electron-builder` excluye `licencias-dev/**`.
  El backend solo incrusta la llave pública; la llave privada
  (`licencias-dev/llaves/private_key.pem`) y los archivos `*.lic` están en
  `.gitignore` y nunca deben incluirse en ZIP, instalador o control de versiones.

Crear o verificar el par de llaves (no sobrescribe uno existente):

```powershell
python licencias-dev\generar_licencia.py --init-keys
```

Emitir una licencia para un equipo:

```powershell
python licencias-dev\generar_licencia.py `
  --hardware-id XXXX-XXXX-XXXX-XXXX `
  --clinica "Nombre de la clínica" `
  --expiracion 2027-12-31 `
  --max-usuarios 10 `
  --output vetsys.lic
```

- `--expiracion` acepta `YYYY-MM-DD` o `PERPETUA`.
- `--max-usuarios` es un entero mayor o igual a 1.
- `--force` sobrescribe la salida; `--key-dir` permite usar otro directorio de
  llaves (pruebas o rotación).
- Respalda `llaves/private_key.pem` en un lugar seguro. Si se pierde, no se
  podrán emitir nuevas licencias para la llave pública actual; si se filtra,
  hay que generar un par nuevo, actualizar `PUBLIC_KEY_PEM` en
  `vetsys-backend/licencia.py`, recompilar el servidor y el instalador, y emitir
  licencias nuevas. Consulta `licencias-dev/README.md`.

### Fase 4 (resumen)

- **Aplicación de escritorio:** Electron carga el frontend local en una ventana
  maximizada y arranca el backend como proceso hijo. La primera pantalla es
  `login.html`; el resto de módulos y roles se conservan sin cambios.
- **Servidor empaquetado:** `run_server.py` inicia Uvicorn en `127.0.0.1` y
  PyInstaller genera `vetsys-server.exe` en modo `--onefile` y `--noconsole`.
  Los mensajes van a `%LOCALAPPDATA%\VetSys\Data\vetsys-server.log`.
- **Puerto dinámico:** Electron reserva un puerto libre con Node `net`, lo pasa
  al servidor con `--port` y `--strict-port`, y espera `GET /api/health` antes
  de mostrar la ventana. La URL se inyecta al renderer mediante `preload.js` y
  `contextBridge`; `api.js` la usa si `window.vetsysDesktop` está disponible.
- **CORS de escritorio:** se aceptan `Origin: null` y `file://` de Electron,
  además de `http://127.0.0.1` y `http://localhost` en cualquier puerto. Los
  orígenes configurados por variable siguen funcionando.
- **Datos centralizados:** Electron define `VETSYS_DATA_DIR`, `VETSYS_DB_PATH`,
  `VETSYS_SECRET_FILE` y `VETSYS_BACKUP_DIR` bajo `%LOCALAPPDATA%\VetSys\Data`.
  La caché y la sesión de Chromium también se guardan en `Data\electron`.
- **Instalador NSIS:** `VetSys-Setup-1.0.0.exe` se instala por usuario, permite
  elegir carpeta y crea accesos directos en el escritorio y en el menú Inicio.
  La desinstalación no borra la base ni los respaldos.
- **Cierre garantizado:** al cerrar la ventana, Electron lee el PID real del
  servidor desde `server-runtime.json` y termina el proceso. Esto cubre el
  lanzador one-file de PyInstaller, que puede dejar vivo un proceso hijo.
- **Prueba de humo:** `VetSys.exe --smoke-test` valida el backend, la CORS desde
  `file://`, la URL del preload, el formulario de login y la limpieza del
  proceso. Se ejecutó sobre la app empaquetada y el instalador.
- **Compatibilidad:** se conservan respaldos/restauración, filtros de fecha,
  exportación CSV, Decimal, respaldos automáticos, RBAC, auditoría, setup/login
  y la interfaz en español de las fases anteriores.

### Fase 3 (resumen)

- **Respaldos desde Configuración:** el administrador puede descargar un archivo
  `.db` consistente generado con la API de respaldo de SQLite, incluso con el WAL
  activo. El archivo se descarga con fecha y hora en el nombre.
- **Restauración validada:** `POST /api/admin/restaurar` acepta un `.db`, verifica
  la cabecera SQLite, `PRAGMA integrity_check`, las tablas y columnas de VetSys y
  la existencia de un administrador válido. Rechaza el archivo si contiene
  disparadores de base de datos.
- **Respaldo de seguridad automático:** antes de reemplazar la base, el servidor
  crea `vetsys-pre-restauracion-AAAAMMDD-HHMMSS.db` en la carpeta de respaldos.
  Si algo falla, intenta recuperar la base anterior y conserva el respaldo.
- **Sesiones invalidadas:** al restaurar se incrementa `tokenVersion` de todos los
  usuarios; la interfaz cierra la sesión y solicita un nuevo inicio de sesión.
- **Filtros por fecha en ventas y consultas:** `GET /api/ventas` y
  `GET /api/consultas` aceptan `fecha_inicio` y `fecha_fin` en formato
  `AAAA-MM-DD`, con extremos inclusivos. Se conservan los alias
  `fechaInicio`/`fechaFin` para los clientes anteriores.
- **Exportación financiera:** `GET /api/reportes/exportar` genera un CSV UTF-8
  con BOM y separador `;`, compatible con Excel. Incluye resumen, ingresos por
  método de pago y el detalle de las ventas del periodo. Las celdas se protegen
  contra inyección de fórmulas.
- **Interfaz separada:** los estilos y eventos nuevos están en `config.css`,
  `config.js`, `reportes.css` y `reportes.js`; no se agregaron bloques `<style>`
  ni atributos `style=` a las páginas modificadas.
- **Dependencia nueva:** `python-multipart` es necesaria para recibir el archivo
  de restauración mediante `multipart/form-data`.

### Fase 2 (resumen)

- **Expedientes completos:** edición de los datos del propietario y de la mascota,
  y baja lógica del expediente.
- **Baja lógica:** `DELETE /api/expedientes/{id}` marca `mascotas.activo = 0`.
  El paciente desaparece de listados, búsqueda, POS, nuevas consultas y nuevas
  citas, pero sus consultas, ventas y demás historial se conservan.
- **Precisión monetaria:** los precios y totales usan `Decimal` en el backend y
  columnas `NUMERIC(10, 2)`. El servidor recalcula precios, stock y total de cada
  venta; no confía en los importes enviados por el navegador.
- **Separación de estilos:** `expedientes.css`, `reportes.css` y
  `hospitalizacion.css` concentran los estilos de esas pantallas.

---

## 5. Módulos principales

| Página | Descripción |
|---|---|
| `index.html` | Dashboard con indicadores del día. |
| `citas.html` | Calendario, alta, reagendamiento y cancelación de citas. |
| `expedientes.html` | Registro, búsqueda, edición y baja lógica de dueños y mascotas. |
| `consulta.html` | Consulta médica y receta imprimible. |
| `historial.html` | Selector de pacientes y consultas, vacunas y desparasitaciones. |
| `inventario.html` | Alta, edición, eliminación y alertas de stock. |
| `pos.html` | Carrito, IVA configurable, cobro y ticket. |
| `reportes.html` | Indicadores, filtros por fecha, gráficas y exportación CSV. |
| `hospitalizacion.html` | Ingresos, monitoreo y altas. |
| `config.html` | Datos de la clínica, IVA, usuarios, respaldos y restauración. |
| `setup.html` | Configuración inicial: clínica y primer administrador. |
| `login.html` | Inicio de sesión. |

---

## 6. Roles y permisos

La autorización se valida en el backend y el frontend oculta los módulos no permitidos. Los roles disponibles son:

| Rol | Dashboard | Citas | Expedientes | Consulta / Historial | Hospitalización | Inventario | Punto de venta | Reportes | Configuración |
|---|---|---|---|---|---|---|---|---|---|
| `ADMIN` | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí | Sí |
| `VETERINARIO` | Sí | Sí | Sí | Sí | Sí | No | No | No | No |
| `RECEPCION` | Sí | Sí | Sí | No | No | No | No | No | No |
| `INVENTARIO` | Sí | No | No | No | No | Sí | No | No | No |
| `CAJERO` | Sí | No | No | No | No | No | Sí | No | No |

\* El cajero usa `GET /api/pos/clientes`, que devuelve únicamente `idMascota`, `mascotaNombre` y `duenoNombre`. No puede consultar teléfonos, direcciones, expedientes completos ni historial clínico.

> El dashboard muestra solo los indicadores que corresponden al rol. Por ejemplo, inventario ve productos y stock crítico; caja ve ventas e ingresos del día.

---

## 7. Seguridad implementada

- Contraseñas con **Argon2id** y sal incorporada. Los hashes SHA-256 antiguos se migran automáticamente al iniciar sesión.
- **JWT firmados** enviados en `Authorization: Bearer ...`, con `exp` de 8 horas, `jti` y versión de token.
- Los cierres de sesión se registran en `tokens_revocados`; el token no puede reutilizarse aunque no haya expirado.
- Al cambiar la contraseña se incrementa `tokenVersion` y se invalidan todos los JWT anteriores del usuario.
- Los endpoints `/api/*` exigen token válido, excepto login, health, licencia y los dos endpoints de setup. Las escrituras sin licencia activa se rechazan antes con HTTP 402, salvo `/api/licencia/*`, `/api/login` y `/api/health`.
- La licencia se valida en cada solicitud de escritura y al arrancar; la firma Ed25519, el Hardware ID y la expiración se verifican localmente sin conexión.
- El backend y el instalador solo contienen la llave pública Ed25519. La llave privada, el generador y las licencias emitidas quedan fuera del paquete cliente y no se versionan.
- El límite `max_usuarios` de la licencia se comprueba al crear usuarios; la UI y el backend conservan RBAC y la sesión sigue siendo obligatoria para leer o escribir.
- `GET /api/setup/estado` y `POST /api/setup/inicializar` solo permiten crear al primer `ADMIN` cuando la tabla `usuarios` está vacía; después responderán `409`.
- Autorización por rol en el backend; el frontend solo oculta la interfaz, no sustituye la validación del servidor.
- Configuración, reportes, gestión de usuarios, respaldos y restauración requieren rol `ADMIN`.
- La restauración valida la cabecera, integridad, esquema y un administrador válido antes de reemplazar la base; crea un respaldo de seguridad y rechaza disparadores no permitidos.
- La exportación CSV neutraliza celdas que comienzan con `=`, `+`, `-` o `@` para reducir el riesgo de inyección de fórmulas al abrir el archivo en Excel.
- El cajero solo accede a datos mínimos del POS mediante `GET /api/pos/clientes`; no puede leer expedientes ni historial clínico.
- Cambio de contraseña desde el menú lateral.
- Límite de **5 intentos de login por minuto e IP** con `slowapi`, más bloqueo de 5 fallos por usuario/IP durante 15 minutos.
- CORS restringido: acepta `null`/`file://` de Electron y `127.0.0.1`/`localhost` en cualquier puerto; los demás orígenes deben configurarse explícitamente.
- El servidor de escritorio escucha solo en `127.0.0.1`; Electron usa `contextIsolation: true`, `nodeIntegration: false` y un `preload.js` mínimo que solo expone la URL de la API.
- Electron elige un puerto libre, exige ese puerto con `--strict-port` y espera el health check antes de mostrar la ventana.
- Al cerrar, Electron ejecuta `taskkill /pid <PID> /T /F` sobre el lanzador y el servidor real, limpia `server-runtime.json` y no deja procesos huérfanos; la limpieza es idempotente entre el cierre de la ventana principal, `before-quit` y `will-quit`, y finaliza con `app.exit()`.
- Validación de ventas en el servidor: precios, total y stock se calculan en el backend con `Decimal`; el cliente no puede alterarlos.
- Importes persistidos como `NUMERIC(10, 2)` y redondeados con `ROUND_HALF_UP`; se rechazan valores negativos, infinitos o fuera del máximo permitido.
- Baja lógica de expedientes: las consultas de listados, búsqueda, POS y creación de citas/consultas excluyen `mascotas.activo = 0`; el historial no se elimina.
- Escape de HTML en las tablas y notificaciones para reducir riesgo de XSS.
- Claves foráneas de SQLite activadas en cada conexión de SQLAlchemy.
- Las citas nuevas guardan `mascotaId`; las citas históricas se vinculan por nombre cuando la coincidencia es única.
- Cabeceras defensivas `X-Content-Type-Options`, `X-Frame-Options` y `Referrer-Policy`.
- La base, `.vetsys_secret`, los respaldos y los registros viven en `%LOCALAPPDATA%\VetSys\Data`; el secreto se genera con `secrets.token_urlsafe(32)` si no existe. La caché de Electron queda en `Data\electron`.
- No se crean usuarios `admin/admin123` automáticamente.
- No se puede eliminar al último administrador ni el usuario puede eliminarse a sí mismo.
- La tabla `auditoria` registra altas, ediciones y bajas de usuarios, productos, ventas y expedientes, junto con el usuario y rol que realizó la acción.

### Limitaciones a considerar

- No hay recuperación de contraseña por correo ni autenticación de dos factores.
- La tabla `auditoria` ya registra eventos, pero todavía no tiene una pantalla de consulta para el administrador.
- El token se conserva en `localStorage`; para producción se recomienda migrar a cookies `HttpOnly` con protección CSRF.
- Para producción se recomienda HTTPS, PostgreSQL y respaldos en una unidad externa o nube.
- La migración de esquema se ejecuta al arrancar: comprueba columnas y, en SQLite, reconstruye una vez las tablas monetarias cuando detecta `FLOAT`. Alembic queda como siguiente mejora para un historial formal de migraciones.
- La baja de expedientes es lógica y no tiene pantalla de restauración. Recuperar un paciente requiere soporte técnico y una actualización controlada de `mascotas.activo`.
- La restauración está disponible solo para SQLite, cierra todas las sesiones y requiere que el archivo contenga un `ADMIN` válido.
- La exportación financiera se entrega en CSV compatible con Excel; no se genera un `.xlsx` nativo.
- El respaldo automático debe activarse una vez con `programar_respaldo.ps1`; el sistema no crea tareas programadas sin autorización.
- El instalador de Windows no está firmado digitalmente; puede aparecer SmartScreen. Para distribución comercial conviene comprar un certificado de firma de código.
- El licenciamiento es offline y está vinculado al UUID de placa base y al serial del disco de sistema. Cambiar la placa o el disco puede modificar el Hardware ID y requerir una licencia nueva.
- No hay servidor de licencias ni revocación remota: una licencia emitida sigue siendo válida hasta su fecha de expiración salvo que se cambie la llave pública en una nueva versión. Si se pierde la llave privada no se pueden emitir licencias nuevas para la llave pública actual.
- No hay actualización automática ni canal de versiones; las nuevas versiones se instalan manualmente sobre la anterior.
- VetSys permite una sola instancia por usuario. Si se fuerza el cierre del proceso, el servidor puede quedar vivo hasta que se cierre la sesión o se vuelva a abrir la app; el siguiente arranque limpia el estado y el instalador no toca los datos.
- El servidor one-file se extrae a una carpeta temporal en cada arranque; el primer inicio puede tardar unos segundos más que los siguientes.

---

## 8. Rendimiento y respaldos

- SQLite trabaja en modo **WAL** con `synchronous=NORMAL` y `busy_timeout=5000` para permitir lecturas mientras se registra una venta.
- Índices en llaves foráneas y columnas de búsqueda: pacientes, consultas, vacunas, citas, ventas, hospitalizaciones y productos.
- Listados paginados: `GET /api/expedientes?skip=0&limit=50`, `GET /api/ventas?...` y `GET /api/consultas?...`.
- Ventas, consultas y reportes aceptan `fecha_inicio`/`fecha_fin` (y los alias `fechaInicio`/`fechaFin`); el resumen y la exportación usan los mismos parámetros y la agregación se hace en el servidor.
- `GET /api/reportes/exportar` entrega un CSV UTF-8 con BOM, separador `;` y detalle de ventas, listo para abrir en Excel.
- Chart.js 4.6.3 se sirve desde `libs/chart.umd.min.js` (con su mapa y licencia MIT); las gráficas funcionan sin internet.
- Respaldo y restauración desde **Configuración > Respaldos y Restauración** (solo `ADMIN`):
  descarga un `.db` consistente o restaura un archivo validado. La restauración
  crea un respaldo de seguridad, reemplaza la base y cierra todas las sesiones.
- Respaldo manual:

  ```bash
  cd vetsys-backend
  python respaldar_db.py
  ```

  Crea `%LOCALAPPDATA%\VetSys\Data\respaldos\vetsys-AAAAMMDD-HHMMSS.db`, verifica `integrity_check` y conserva 7 días.

- Respaldo diario automático a las 22:00 (ejecutar una vez en PowerShell):

  ```powershell
  cd vetsys-backend
  .\programar_respaldo.ps1
  ```

  La tarea se llama **VetSys - Respaldo diario**. Para probarla:
  `Start-ScheduledTask -TaskName "VetSys - Respaldo diario"`.

- Para cambiar a PostgreSQL, define `VETSYS_DATABASE_URL` y instala `psycopg[binary]`; los modelos y endpoints no cambian.

---

## 9. Estructura del proyecto

```text
Programacion web/
├── *.html, *.css, *.js      # Frontend
├── auth.js                  # Protección de páginas, roles y cambio de contraseña
├── api.js                   # Cliente HTTP centralizado (usa la URL del preload en Electron)
├── login.html / login.js    # Inicio de sesión
├── setup.html / setup.js    # Asistente de primera ejecución
├── activacion.html          # Pantalla de activación de licencia
├── activacion.css           # Estilos de la activación
├── activacion.js            # Estado, Hardware ID, carga y pegado de licencia
├── legal.html               # Aviso de Privacidad Integral y EULA (dos pestañas)
├── legal.css                # Estilos de la documentación legal
├── legal.js                 # Pestañas accesibles y navegación de regreso
├── EULA.txt                 # EULA en texto plano para la página del instalador NSIS
├── auth.js                  # Guardia de sesión, interceptor HTTP 402 y roles
├── electron-main.js         # Ciclo de vida de Electron, cierre y limpieza del backend
├── preload.js               # Expone solo la URL de la API al renderer
├── package.json             # Dependencias y configuración de electron-builder/NSIS
├── build/                   # Iconos .ico/.png del instalador y de la ventana
├── dist/                    # Instalador generado (no se versiona)
├── libs/                    # Chart.js 4.6.3 local, mapa de origen y licencia MIT
├── licencias-dev/           # Uso exclusivo del desarrollador (fuera del instalador)
│   ├── generar_licencia.py  # CLI para crear llaves y firmar vetsys.lic
│   ├── README.md            # Procedimiento de emisión y rotación
│   └── llaves/              # public_key.pem; private_key.pem ignorada por Git
└── vetsys-backend/
    ├── main.py              # API FastAPI, JWT, RBAC, setup, licencia y auditoría
    ├── licencia.py          # Validación Ed25519, Hardware ID y activación
    ├── database.py          # Modelos, índices, WAL y migración ligera
    ├── paths.py             # Rutas persistentes en AppData (incluye vetsys.lic)
    ├── run_server.py        # Arranque de Uvicorn para el ejecutable
    ├── vetsys-server.spec   # Especificación de PyInstaller (incluye cryptography)
    ├── requirements.txt
    ├── requirements-desktop.txt
    ├── respaldar_db.py      # Respaldo verificable de SQLite
    ├── programar_respaldo.ps1
    ├── seed_demo.py         # Datos de ejemplo (requiere credenciales por variables)
    └── (sin base de datos)  # La base vive en %LOCALAPPDATA%\VetSys\Data
```

---

## 10. Notas de entrega

- El módulo de reportes usa Chart.js 4.6.3 local (`libs/chart.umd.min.js`); las gráficas funcionan sin internet y ninguna página depende de CDN.
- En desarrollo, la base se genera en `%LOCALAPPDATA%\VetSys\Data\vetsys.db`; no se versiona en Git.
- Para una entrega comercial, no incluyas `vetsys.db` ni `.vetsys_secret`: el instalador los crea en la máquina del cliente.
- El instalador final es `dist\VetSys-Setup-1.0.0.exe`. No incluyas `node_modules`, `dist\win-unpacked` ni la carpeta `vetsys-backend\build` en el código fuente entregado.
- En modo web, verifica que el puerto `8000` esté libre y que el backend esté encendido. La app de escritorio elige un puerto libre automáticamente.
- El respaldo automático no se activa solo: ejecuta `programar_respaldo.ps1` una vez en la computadora de la clínica.
- La verificación detallada de esta fase está en `VERIFICACION_FASE6_2026-12-16.txt` (y la de Fase 5 en `VERIFICACION_FASE5_2026-12-15.txt`).
- La documentación legal (Aviso de Privacidad y EULA) está en `legal.html`; el instalador exige aceptar `EULA.txt`. El Responsable debe mantener actualizados sus datos de contacto en Configuración y revisar el aviso conforme a su operación real.
- El SHA-256 del instalador y del servidor se publican en la entrega y en `HASHES_ENTREGA.txt`.
- `python-multipart` debe estar instalado para que funcione la restauración de archivos.
- Para el licenciamiento, `cryptography` debe estar instalada (ya incluida en `requirements.txt` y `requirements-desktop.txt`). Nunca incluyas `licencias-dev/llaves/private_key.pem` ni archivos `*.lic` en un ZIP o instalador de cliente.
- Antes de publicar, cambia cualquier contraseña de demostración o heredada que siga activa en la base local. La credencial temporal de administrador debe rotarse o eliminarse después de configurar la clínica.
