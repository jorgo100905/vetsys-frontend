// ==========================================================================
// VETSYS - ACTIVACIÓN DE LICENCIA OFFLINE
// ==========================================================================

const VERSION_ASSETS = '?v=20261223-caja1';

const ETIQUETAS_LICENCIA = {
    activa: 'Licencia activa',
    inactiva: 'Licencia inactiva',
    expirada: 'Licencia expirada',
    firma_invalida: 'Firma inválida',
    hardware_no_coincide: 'Otro equipo',
    formato_invalido: 'Formato inválido',
    error: 'Error de licencia'
};

function formatearFechaLicencia(fecha) {
    if (!fecha) return '—';
    if (String(fecha).toUpperCase() === 'PERPETUA') return 'Perpetua (sin vencimiento)';
    const partes = String(fecha).split('-');
    if (partes.length !== 3) return fecha;
    return `${partes[2]}/${partes[1]}/${partes[0]}`;
}

document.addEventListener('DOMContentLoaded', () => {
    const tarjeta = document.getElementById('estadoLicenciaCard');
    const badge = document.getElementById('estadoBadge');
    const titulo = document.getElementById('estadoTitulo');
    const mensaje = document.getElementById('estadoMensaje');
    const detalle = document.getElementById('detalleLicencia');
    const detalleClinica = document.getElementById('detalleClinica');
    const detalleExpiracion = document.getElementById('detalleExpiracion');
    const detalleMaxUsuarios = document.getElementById('detalleMaxUsuarios');
    const hardwareEl = document.getElementById('hardwareId');
    const btnCopiar = document.getElementById('btnCopiarHardware');
    const form = document.getElementById('formActivacion');
    const archivoInput = document.getElementById('archivoLicencia');
    const archivoNombre = document.getElementById('archivoNombre');
    const textarea = document.getElementById('licenciaTexto');
    const errorDiv = document.getElementById('activacionError');
    const exitoDiv = document.getElementById('activacionExito');
    const btnActivar = document.getElementById('btnActivar');

    let estadoActual = null;

    const mostrarError = (texto) => {
        errorDiv.textContent = texto;
        errorDiv.style.display = 'block';
        exitoDiv.style.display = 'none';
        exitoDiv.textContent = '';
    };

    const mostrarExito = (texto) => {
        exitoDiv.textContent = texto;
        exitoDiv.style.display = 'block';
        errorDiv.style.display = 'none';
        errorDiv.textContent = '';
    };

    const limpiarMensajes = () => {
        errorDiv.style.display = 'none';
        errorDiv.textContent = '';
        exitoDiv.style.display = 'none';
        exitoDiv.textContent = '';
    };

    const renderizarEstado = (estado) => {
        estadoActual = estado || {};
        const activa = Boolean(estadoActual.activa);
        const claveEstado = activa
            ? 'activa'
            : (estadoActual.estado || 'inactiva');

        tarjeta.dataset.estado = claveEstado;
        badge.textContent = activa
            ? '● Licencia activa'
            : `● ${ETIQUETAS_LICENCIA[claveEstado] || 'Licencia inactiva'}`;

        if (activa) {
            titulo.textContent = 'VetSys está activado en este equipo';
            mensaje.textContent = estadoActual.mensaje || 'La licencia es válida para este equipo.';
        } else if (claveEstado === 'inactiva') {
            titulo.textContent = 'Este equipo aún no tiene una licencia activa';
            mensaje.textContent = 'Pega o carga tu llave de activación para habilitar las operaciones de escritura de VetSys.';
        } else if (claveEstado === 'expirada') {
            titulo.textContent = 'La licencia de este equipo expiró';
            mensaje.textContent = estadoActual.mensaje || 'Solicita una licencia renovada al proveedor de VetSys.';
        } else if (claveEstado === 'hardware_no_coincide') {
            titulo.textContent = 'La licencia pertenece a otro equipo';
            mensaje.textContent = estadoActual.mensaje || 'Solicita una licencia para el Hardware ID de este equipo.';
        } else if (claveEstado === 'firma_invalida') {
            titulo.textContent = 'La licencia no es auténtica';
            mensaje.textContent = estadoActual.mensaje || 'El archivo fue alterado o no fue emitido por el proveedor.';
        } else {
            titulo.textContent = 'No se pudo validar la licencia';
            mensaje.textContent = estadoActual.mensaje || 'Revisa el archivo e inténtalo de nuevo.';
        }

        hardwareEl.textContent = estadoActual.hardware_id || 'No disponible';
        hardwareEl.title = estadoActual.hardware_id
            ? 'Código de instalación de este equipo'
            : 'No se pudo calcular el Hardware ID';

        const licencia = estadoActual.licencia;
        if (activa && licencia) {
            detalle.hidden = false;
            detalleClinica.textContent = licencia.clinica || '—';
            const textoExpiracion = formatearFechaLicencia(licencia.expiracion);
            const dias = licencia.dias_restantes;
            detalleExpiracion.textContent = (
                typeof dias === 'number' && dias <= 30
                    ? `${textoExpiracion} (${dias} día${dias === 1 ? '' : 's'})`
                    : textoExpiracion
            );
            detalleMaxUsuarios.textContent = licencia.max_usuarios
                ? `${licencia.max_usuarios} usuario${licencia.max_usuarios === 1 ? '' : 's'}`
                : '—';
        } else {
            detalle.hidden = true;
        }
    };

    const consultarEstado = async () => {
        try {
            const estado = await API.get('licencia/estado');
            renderizarEstado(estado);
            return estado;
        } catch (error) {
            tarjeta.dataset.estado = 'error';
            badge.textContent = '● Sin conexión';
            titulo.textContent = 'No se pudo consultar la licencia';
            mensaje.textContent = error.message || 'Verifica que el servidor local de VetSys esté disponible.';
            hardwareEl.textContent = 'No disponible';
            detalle.hidden = true;
            console.error('Error al consultar licencia:', error);
            return null;
        }
    };

    btnCopiar.addEventListener('click', async () => {
        const codigo = (estadoActual && estadoActual.hardware_id) || '';
        if (!/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/.test(codigo)) {
            mostrarError('El Hardware ID todavía no está disponible.');
            return;
        }
        let copiado = false;
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(codigo);
                copiado = true;
            }
        } catch {
            copiado = false;
        }
        if (!copiado) {
            const temporal = document.createElement('textarea');
            temporal.value = codigo;
            temporal.setAttribute('readonly', '');
            temporal.style.position = 'fixed';
            temporal.style.opacity = '0';
            document.body.appendChild(temporal);
            temporal.select();
            try {
                copiado = document.execCommand('copy');
            } catch {
                copiado = false;
            }
            temporal.remove();
        }
        if (copiado) {
            const textoOriginal = btnCopiar.textContent;
            btnCopiar.textContent = '✅ Copiado';
            setTimeout(() => {
                btnCopiar.textContent = textoOriginal;
            }, 1800);
        } else {
            mostrarError('No se pudo copiar automáticamente. Selecciona el código y cópialo con Ctrl+C.');
        }
    });

    archivoInput.addEventListener('change', async () => {
        limpiarMensajes();
        const archivo = archivoInput.files && archivoInput.files[0];
        if (!archivo) {
            archivoNombre.textContent = 'Ningún archivo seleccionado';
            return;
        }
        if (archivo.size > 64 * 1024) {
            archivoNombre.textContent = 'Archivo demasiado grande';
            archivoInput.value = '';
            mostrarError('El archivo de licencia supera el tamaño máximo permitido (64 KB).');
            return;
        }
        archivoNombre.textContent = archivo.name;
        try {
            textarea.value = (await archivo.text()).trim();
        } catch {
            mostrarError('No se pudo leer el archivo seleccionado.');
        }
    });

    textarea.addEventListener('input', limpiarMensajes);

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        limpiarMensajes();

        const contenido = textarea.value.trim();
        if (!contenido) {
            mostrarError('Selecciona un archivo .lic o pega la llave de activación.');
            textarea.focus();
            return;
        }

        btnActivar.disabled = true;
        const textoOriginal = btnActivar.textContent;
        btnActivar.textContent = 'Validando licencia…';

        try {
            await API.post('licencia/activar', { licencia: contenido });
            const estado = await consultarEstado();
            mostrarExito('Licencia activada correctamente. Ya puedes iniciar sesión en VetSys.');
            textarea.value = '';
            archivoInput.value = '';
            archivoNombre.textContent = 'Ningún archivo seleccionado';
            if (estado && estado.activa) {
                setTimeout(() => {
                    window.location.href = `login.html${VERSION_ASSETS}`;
                }, 2200);
            }
        } catch (error) {
            mostrarError(error.message || 'No se pudo activar la licencia. Verifica el archivo y el Hardware ID.');
        } finally {
            btnActivar.disabled = false;
            btnActivar.textContent = textoOriginal;
        }
    });

    consultarEstado();
    // En caso de que la consulta inicial falle y el backend vuelva a estar disponible.
    window.addEventListener('focus', () => {
        if (!estadoActual || !estadoActual.hardware_id) consultarEstado();
    });
});
