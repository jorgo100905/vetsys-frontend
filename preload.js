const { contextBridge } = require('electron');

function obtenerApiUrl() {
  const argumento = process.argv.find((valor) =>
    valor.startsWith('--vetsys-api-url=')
  );
  if (argumento) {
    return argumento.slice('--vetsys-api-url='.length);
  }
  return 'http://127.0.0.1:8000/api';
}

contextBridge.exposeInMainWorld('vetsysDesktop', {
  apiUrl: obtenerApiUrl(),
  isDesktop: true,
  platform: process.platform,
});
