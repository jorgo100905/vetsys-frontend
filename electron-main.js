'use strict';

const { app, BrowserWindow, dialog, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');

const APP_ID = 'com.vetsys.desktop';
const SMOKE_TEST = process.argv.includes('--smoke-test');

let ventanaPrincipal = null;
let procesoBackend = null;
let puertoBackend = null;
let pidServidorReal = null;
let cerrando = false;
let cierreIniciado = false;
let rutaLogBackend = null;

function rutaDataUsuario() {
  const base = process.env.LOCALAPPDATA || app.getPath('appData');
  return path.join(base, 'VetSys', 'Data');
}

const DATA_DIR = rutaDataUsuario();
const ELECTRON_DATA_DIR = path.join(DATA_DIR, 'electron');
const RUNTIME_FILE = path.join(DATA_DIR, 'server-runtime.json');
const LOG_ELECTRON = path.join(DATA_DIR, 'vetsys-electron.log');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(ELECTRON_DATA_DIR, { recursive: true });

function registrar(mensaje) {
  try {
    fs.appendFileSync(
      LOG_ELECTRON,
      `${new Date().toISOString()} ${mensaje}\n`,
      'utf8'
    );
  } catch (_) {
    // El registro es auxiliar; no debe impedir el arranque.
  }
}

// Chromium también debe guardar caché y sesión dentro de Data, no en Program Files.
app.setPath('userData', ELECTRON_DATA_DIR);
app.setPath('sessionData', ELECTRON_DATA_DIR);

function rutaServidorEmpaquetado() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'vetsys-server.exe');
  }
  return path.join(__dirname, 'vetsys-backend', 'dist', 'vetsys-server.exe');
}

function obtenerPlanServidor(puerto) {
  const ejecutable = rutaServidorEmpaquetado();
  if (fs.existsSync(ejecutable)) {
    return {
      comando: ejecutable,
      argumentos: ['--host', '127.0.0.1', '--port', String(puerto), '--strict-port'],
      cwd: path.dirname(ejecutable),
    };
  }

  const script = path.join(__dirname, 'vetsys-backend', 'run_server.py');
  if (!fs.existsSync(script)) {
    throw new Error(
      'No se encontró vetsys-server.exe ni vetsys-backend/run_server.py. ' +
      'Ejecuta primero: npm run build:server'
    );
  }
  return {
    comando: process.env.VETSYS_PYTHON || 'python',
    argumentos: [script, '--host', '127.0.0.1', '--port', String(puerto), '--strict-port'],
    cwd: path.dirname(script),
  };
}

function puertoLibre() {
  return new Promise((resolve, reject) => {
    const servidor = net.createServer();
    servidor.unref();
    servidor.on('error', reject);
    servidor.listen(0, '127.0.0.1', () => {
      const puerto = servidor.address().port;
      servidor.close(() => resolve(puerto));
    });
  });
}

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function leerPidServidor() {
  try {
    const datos = JSON.parse(fs.readFileSync(RUNTIME_FILE, 'utf8'));
    const pid = Number(datos.pid);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch (_) {
    return null;
  }
}

async function esperarSalud(puerto, timeoutMs = 60000) {
  const inicio = Date.now();
  let ultimoError = null;
  while (Date.now() - inicio < timeoutMs) {
    if (procesoBackend && procesoBackend.exitCode !== null) {
      throw new Error(
        `El servidor se cerró antes de estar listo (código ${procesoBackend.exitCode}).`
      );
    }
    try {
      const respuesta = await fetch(`http://127.0.0.1:${puerto}/api/health`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(2000),
      });
      if (respuesta.ok) {
        const datos = await respuesta.json();
        if (datos && datos.status === 'ok') {
          return;
        }
      }
      ultimoError = new Error(`HTTP ${respuesta.status}`);
    } catch (error) {
      ultimoError = error;
    }
    await esperar(300);
  }
  throw new Error(
    `El servidor no respondió en ${timeoutMs / 1000} segundos. ` +
    `${ultimoError ? ultimoError.message : ''}`
  );
}

async function iniciarBackend() {
  puertoBackend = await puertoLibre();
  const plan = obtenerPlanServidor(puertoBackend);
  rutaLogBackend = path.join(DATA_DIR, 'vetsys-server.log');
  try {
    fs.unlinkSync(RUNTIME_FILE);
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.warn('No se pudo limpiar server-runtime.json:', error.message);
    }
  }

  const entorno = {
    ...process.env,
    VETSYS_DATA_DIR: DATA_DIR,
    VETSYS_DB_PATH: path.join(DATA_DIR, 'vetsys.db'),
    VETSYS_SECRET_FILE: path.join(DATA_DIR, '.vetsys_secret'),
    VETSYS_BACKUP_DIR: path.join(DATA_DIR, 'respaldos'),
    VETSYS_SERVER_LOG: rutaLogBackend,
    VETSYS_LOG_LEVEL: 'info',
    PYTHONUNBUFFERED: '1',
    PYTHONIOENCODING: 'utf-8',
  };

  procesoBackend = spawn(plan.comando, plan.argumentos, {
    cwd: plan.cwd,
    env: entorno,
    windowsHide: true,
    stdio: 'ignore',
  });
  registrar(`Backend lanzado: ${plan.comando} (PID lanzador ${procesoBackend.pid || 'desconocido'})`);

  procesoBackend.on('error', (error) => {
    if (!cerrando) {
      console.error('No se pudo iniciar el backend:', error);
    }
  });

  procesoBackend.on('exit', (codigo, senal) => {
    if (!cerrando && codigo !== 0) {
      console.error(`El backend terminó (código ${codigo}, señal ${senal}).`);
      if (!SMOKE_TEST) {
        dialog.showErrorBox(
          'VetSys se detuvo',
          'El servidor local dejó de funcionar. Revisa el archivo:\n' +
          `${rutaLogBackend || path.join(DATA_DIR, 'vetsys-server.log')}`
        );
        app.quit();
      }
    }
  });

  await esperarSalud(puertoBackend);
  pidServidorReal = leerPidServidor();
  registrar(`Backend listo en puerto ${puertoBackend} (PID servidor ${pidServidorReal || 'desconocido'})`);
  return puertoBackend;
}

function crearVentana(puerto, visible = true) {
  const ventana = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#f7fafc',
    title: 'VetSys',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      additionalArguments: [`--vetsys-api-url=http://127.0.0.1:${puerto}/api`],
    },
  });

  ventana.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('file://')) {
      return { action: 'allow' };
    }
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  ventana.webContents.on('will-navigate', (evento, url) => {
    if (url.startsWith('file://') || url.startsWith('http://127.0.0.1:')) {
      return;
    }
    evento.preventDefault();
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
  });

  ventana.on('closed', () => {
    if (ventanaPrincipal === ventana) {
      ventanaPrincipal = null;
      registrar('Ventana principal cerrada');
      if (!SMOKE_TEST) {
        app.quit();
      }
    }
  });

  const login = path.join(__dirname, 'login.html');
  const carga = ventana.loadFile(login).then(() => {
    if (visible) {
      ventana.maximize();
      ventana.show();
    }
  }).catch((error) => {
    console.error('No se pudo cargar login.html:', error);
    throw error;
  });

  return { ventana, carga };
}

async function ejecutarPruebaHumo(puerto) {
  const { ventana, carga } = crearVentana(puerto, false);
  try {
    await carga;
    const resultado = await ventana.webContents.executeJavaScript(`
      (async () => {
        const apiUrl = window.vetsysDesktop && window.vetsysDesktop.apiUrl;
        const respuesta = await fetch(apiUrl + '/health', { cache: 'no-store' });
        return {
          apiUrl,
          healthStatus: respuesta.status,
          healthOk: respuesta.ok,
          hasLoginForm: Boolean(document.querySelector('#formLogin')),
          title: document.title
        };
      })()
    `);
    const archivo = path.join(app.getPath('temp'), 'vetsys-smoke-test.json');
    const salida = { ok: Boolean(resultado.healthOk && resultado.hasLoginForm), puerto, ...resultado };
    fs.writeFileSync(archivo, JSON.stringify(salida, null, 2), 'utf8');
    console.log('SMOKE_TEST', JSON.stringify(salida));
    if (!salida.ok) {
      process.exitCode = 1;
    }
  } catch (error) {
    const archivo = path.join(app.getPath('temp'), 'vetsys-smoke-test.json');
    fs.writeFileSync(
      archivo,
      JSON.stringify({ ok: false, error: String(error) }, null, 2),
      'utf8'
    );
    console.error('SMOKE_TEST_ERROR', error);
    process.exitCode = 1;
  } finally {
    ventana.destroy();
  }
}

function limpiarRuntime() {
  return (async () => {
    for (let intento = 0; intento < 10; intento += 1) {
      try {
        await fs.promises.unlink(RUNTIME_FILE);
        return;
      } catch (error) {
        if (error.code === 'ENOENT') {
          return;
        }
        if (intento === 9) {
          console.warn('No se pudo eliminar server-runtime.json:', error.message);
          return;
        }
      }
      await esperar(120);
    }
  })();
}

function terminarProceso(pid) {
  return new Promise((resolve) => {
    if (!pid || pid === process.pid) {
      resolve();
      return;
    }
    if (process.platform === 'win32') {
      registrar(`Ejecutando taskkill /pid ${pid} /T /F sobre vetsys-server.exe`);
      const killer = spawn(
        'taskkill',
        ['/pid', String(pid), '/T', '/F'],
        { windowsHide: true, stdio: 'ignore' }
      );
      killer.on('close', (codigo) => {
        registrar(`taskkill /pid ${pid} /T /F terminó con código ${codigo}`);
        resolve();
      });
      killer.on('error', (error) => {
        registrar(`taskkill /pid ${pid} /T /F falló: ${error.message}`);
        resolve();
      });
      return;
    }
    try {
      process.kill(pid, 'SIGTERM');
    } catch (_) {
      // El proceso ya no existe.
    }
    resolve();
  });
}

function detenerBackend() {
  const pids = new Set();
  if (procesoBackend && procesoBackend.exitCode === null && procesoBackend.pid) {
    pids.add(procesoBackend.pid);
  }
  const pidActual = leerPidServidor();
  if (pidActual) {
    pids.add(pidActual);
  }
  if (pidServidorReal) {
    pids.add(pidServidorReal);
  }
  registrar(`Deteniendo backend. PIDs: ${[...pids].join(', ') || 'ninguno'}`);

  if (pids.size === 0) {
    return limpiarRuntime();
  }

  return Promise.race([
    Promise.all([...pids].map(terminarProceso)),
    esperar(5000),
  ]).then(async () => {
    procesoBackend = null;
    pidServidorReal = null;
    await limpiarRuntime();
    registrar('Backend detenido y runtime limpio');
  });
}

async function iniciarAplicacion() {
  await app.whenReady();
  app.setAppUserModelId(APP_ID);

  const puerto = await iniciarBackend();
  if (SMOKE_TEST) {
    await ejecutarPruebaHumo(puerto);
    app.quit();
    return;
  }

  const creada = crearVentana(puerto, true);
  ventanaPrincipal = creada.ventana;
}

const bloqueoInstancia = app.requestSingleInstanceLock();
if (!bloqueoInstancia) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (ventanaPrincipal) {
      if (ventanaPrincipal.isMinimized()) ventanaPrincipal.restore();
      ventanaPrincipal.focus();
    }
  });

  app.whenReady().then(iniciarAplicacion).catch((error) => {
    console.error('Error fatal al iniciar VetSys:', error);
    dialog.showErrorBox(
      'VetSys no pudo iniciar',
      `${error.message}\n\nRevisa el archivo:\n` +
      `${rutaLogBackend || path.join(DATA_DIR, 'vetsys-server.log')}`
    );
    process.exitCode = 1;
    app.quit();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });

  function iniciarCierre(evento, origen) {
    registrar(`${origen} recibido (cerrando=${cerrando})`);
    // Mientras el backend se detiene, cualquier nuevo intento de cierre
    // debe esperar; solo app.exit() finaliza el proceso.
    evento.preventDefault();
    if (cierreIniciado) return;
    cierreIniciado = true;
    cerrando = true;
    detenerBackend()
      .catch((error) => {
        registrar(`Error al detener el backend: ${error && error.message ? error.message : error}`);
      })
      .finally(() => {
        registrar('Cerrando Electron');
        app.exit(process.exitCode || 0);
      });
  }

  // Al cerrar la ventana principal se dispara app.quit(); before-quit y
  // will-quit comparten la misma limpieza idempotente para evitar que
  // vetsys-server.exe quede huérfano en segundo plano.
  app.on('before-quit', (evento) => iniciarCierre(evento, 'before-quit'));
  app.on('will-quit', (evento) => iniciarCierre(evento, 'will-quit'));
}
