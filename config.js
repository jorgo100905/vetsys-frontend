// ==========================================================================
// MÓDULO DE CONFIGURACIÓN DEL SISTEMA - Conectado a FastAPI y SQLite
// ==========================================================================

const MAX_RESPALDO_BYTES = 100 * 1024 * 1024;

document.addEventListener("DOMContentLoaded", () => {
    inicializarEventosConfiguracion();
    cargarConfiguracion();
    cargarUsuarios();
});

function inicializarEventosConfiguracion() {
    document.getElementById('formConfig')?.addEventListener('submit', guardarConfiguracion);
    document.getElementById('formNuevoUsuario')?.addEventListener('submit', crearUsuario);
    document.getElementById('listaUsuarios')?.addEventListener('click', manejarClickListaUsuarios);
    document.getElementById('btnDescargarRespaldo')?.addEventListener('click', descargarRespaldo);
    document.getElementById('btnRestaurar')?.addEventListener('click', restaurarRespaldo);
    document.getElementById('archivoRestaurar')?.addEventListener('change', actualizarArchivoSeleccionado);
}

// 1. Cargar datos desde SQLite a través del backend
async function cargarConfiguracion() {
    try {
        const config = await API.get('configuracion');

        document.getElementById('clinicaNombre').value = config.nombreClinica || "";
        document.getElementById('clinicaDireccion').value = config.direccion || "";
        document.getElementById('clinicaTelefono').value = config.telefono || "";
        document.getElementById('clinicaCorreo').value = config.correo || "";
        document.getElementById('medicoNombre').value = config.veterinarioResponsable || "";
        document.getElementById('medicoCedula').value = config.cedula || "";
        document.getElementById('impuestoIva').value = config.impuestoIva ?? 16;
    } catch (error) {
        console.error("Error al cargar la configuración desde el servidor:", error);
        notificar("Error al cargar configuración desde la base de datos", "error");
    }
}

// 2. Guardar los cambios directamente en SQLite
async function guardarConfiguracion(e) {
    e.preventDefault();

    const btnSubmit = e.target.querySelector('button[type="submit"]');
    if (btnSubmit) {
        btnSubmit.classList.add('btn-loading');
        btnSubmit.disabled = true;
    }

    const payload = {
        nombreClinica: document.getElementById('clinicaNombre').value.trim(),
        direccion: document.getElementById('clinicaDireccion').value.trim(),
        telefono: document.getElementById('clinicaTelefono').value.trim(),
        correo: document.getElementById('clinicaCorreo').value.trim(),
        veterinarioResponsable: document.getElementById('medicoNombre').value.trim(),
        cedula: document.getElementById('medicoCedula').value.trim(),
        impuestoIva: parseFloat(document.getElementById('impuestoIva').value) || 0
    };

    try {
        await API.put('configuracion', payload);

        notificar("Configuración guardada exitosamente en la base de datos", "success");
    } catch (error) {
        console.error("Error al actualizar la configuración:", error);
        notificar(error.message || "Error al guardar en el servidor", "error");
    } finally {
        if (btnSubmit) {
            btnSubmit.classList.remove('btn-loading');
            btnSubmit.disabled = false;
        }
    }
}

// ==========================================================================
// GESTIÓN DE USUARIOS DEL SISTEMA
// ==========================================================================

let usuariosGlobal = [];

async function cargarUsuarios() {
    const tbody = document.getElementById('listaUsuarios');
    if (!tbody) return;

    try {
        const usuarios = await API.get('usuarios');
        usuariosGlobal = usuarios;
        tbody.innerHTML = '';

        usuarios.forEach(u => {
            const tr = document.createElement('tr');
            const esAdminPrincipal = u.username === 'admin';

            tr.innerHTML = `
                <td>${escapeHtml(u.nombre)}</td>
                <td><strong>${escapeHtml(u.username)}</strong></td>
                <td><span class="badge-rol">${escapeHtml(u.rol)}</span></td>
                <td>
                    ${esAdminPrincipal
                        ? '<span class="text-muted">Principal</span>'
                        : `<button type="button" class="btn-eliminar-user" data-usuario-id="${Number(u.id)}">🗑️ Eliminar</button>`
                    }
                </td>
            `;
            tbody.appendChild(tr);
        });
    } catch (error) {
        console.error('Error al cargar usuarios:', error);
        notificar(error.message || 'No se pudieron cargar los usuarios', 'error');
    }
}

function manejarClickListaUsuarios(evento) {
    const boton = evento.target.closest('button[data-usuario-id]');
    if (!boton) return;

    const id = Number(boton.dataset.usuarioId);
    if (Number.isFinite(id)) {
        eliminarUsuario(id);
    }
}

async function crearUsuario(e) {
    e.preventDefault();

    const payload = {
        nombre: document.getElementById('nuevoNombre').value.trim(),
        username: document.getElementById('nuevoUsername').value.trim(),
        password: document.getElementById('nuevoPassword').value,
        rol: document.getElementById('nuevoRol').value
    };

    try {
        await API.post('usuarios', payload);
        notificar('Usuario registrado correctamente', 'success');
        document.getElementById('formNuevoUsuario').reset();
        await cargarUsuarios();
    } catch (error) {
        console.error('Error al crear usuario:', error);
        notificar(error.message || 'No se pudo crear el usuario', 'error');
    }
}

async function eliminarUsuario(id) {
    const usuario = usuariosGlobal.find(u => u.id === id);
    if (!usuario) return;

    if (!confirm(`¿Seguro que deseas eliminar al usuario "${usuario.username}"?`)) return;

    try {
        await API.delete(`usuarios/${id}`);
        notificar('Usuario eliminado', 'success');
        await cargarUsuarios();
    } catch (error) {
        console.error('Error al eliminar usuario:', error);
        notificar(error.message || 'No se pudo eliminar el usuario', 'error');
    }
}

// ==========================================================================
// RESPALDOS Y RESTAURACIÓN
// ==========================================================================

function cabecerasAutenticadas() {
    const token = obtenerToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
}

function irALogin() {
    localStorage.removeItem('vetsys_usuario');
    localStorage.removeItem('vetsys_token');
    window.location.href = 'login.html?v=20261210-fase2';
}

function notificar(mensaje, tipo) {
    if (typeof showToast === 'function') {
        showToast(mensaje, tipo);
    } else {
        console.warn(mensaje);
    }
}

function mostrarEstadoRespaldo(mensaje, tipo = '') {
    const estado = document.getElementById('estadoRespaldo');
    if (!estado) return;

    estado.textContent = mensaje;
    estado.classList.remove('error', 'success');
    if (tipo) estado.classList.add(tipo);
}

function obtenerNombreDescarga(respuesta, predeterminado) {
    const disposicion = respuesta.headers.get('Content-Disposition') || '';
    const coincidencia = /filename\*?=(?:UTF-8''|")?([^";]+)/i.exec(disposicion);
    if (!coincidencia) return predeterminado;

    try {
        return decodeURIComponent(coincidencia[1].replace(/"/g, '').trim());
    } catch {
        return predeterminado;
    }
}

function descargarBlob(blob, nombre) {
    const enlace = document.createElement('a');
    const url = URL.createObjectURL(blob);
    enlace.href = url;
    enlace.download = nombre;
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function descargarRespaldo() {
    const boton = document.getElementById('btnDescargarRespaldo');
    if (!boton) return;

    boton.disabled = true;
    boton.classList.add('btn-loading');
    mostrarEstadoRespaldo('Generando un respaldo consistente de la base de datos...');

    try {
        const respuesta = await fetch(`${API_BASE_URL}/admin/respaldo`, {
            headers: cabecerasAutenticadas()
        });

        if (respuesta.status === 401) {
            irALogin();
            return;
        }
        if (!respuesta.ok) {
            throw new Error(await mensajeDeError(respuesta));
        }

        const blob = await respuesta.blob();
        if (!blob.size) {
            throw new Error('El servidor devolvió un archivo vacío');
        }

        const nombre = obtenerNombreDescarga(respuesta, 'vetsys-respaldo.db');
        descargarBlob(blob, nombre);
        mostrarEstadoRespaldo(`Respaldo descargado: ${nombre}`, 'success');
        notificar('Respaldo descargado correctamente', 'success');
    } catch (error) {
        console.error('Error al descargar el respaldo:', error);
        mostrarEstadoRespaldo(error.message || 'No se pudo descargar el respaldo', 'error');
        notificar(error.message || 'No se pudo descargar el respaldo', 'error');
    } finally {
        boton.disabled = false;
        boton.classList.remove('btn-loading');
    }
}

function actualizarArchivoSeleccionado() {
    const input = document.getElementById('archivoRestaurar');
    const nombre = document.getElementById('nombreArchivoRestaurar');
    const boton = document.getElementById('btnRestaurar');
    if (!input || !nombre || !boton) return;

    const archivo = input.files?.[0];
    if (!archivo) {
        nombre.textContent = 'Ningún archivo seleccionado';
        boton.disabled = true;
        return;
    }

    if (!archivo.name.toLowerCase().endsWith('.db')) {
        notificar('Selecciona un archivo con extensión .db', 'error');
        input.value = '';
        nombre.textContent = 'Ningún archivo seleccionado';
        boton.disabled = true;
        return;
    }

    if (archivo.size > MAX_RESPALDO_BYTES) {
        notificar('El archivo supera el límite de 100 MB', 'error');
        input.value = '';
        nombre.textContent = 'Ningún archivo seleccionado';
        boton.disabled = true;
        return;
    }

    const tamanioMb = (archivo.size / (1024 * 1024)).toFixed(2);
    nombre.textContent = `${archivo.name} (${tamanioMb} MB)`;
    boton.disabled = false;
    mostrarEstadoRespaldo('Archivo listo para restaurar. Revisa la advertencia antes de continuar.');
}

async function restaurarRespaldo() {
    const input = document.getElementById('archivoRestaurar');
    const boton = document.getElementById('btnRestaurar');
    const archivo = input?.files?.[0];
    if (!archivo || !boton) return;

    const confirmado = confirm(
        `¿Restaurar la base de datos desde "${archivo.name}"?\n\n` +
        'La información actual será reemplazada. Antes de hacerlo se creará ' +
        'un respaldo automático de seguridad y se cerrarán todas las sesiones.'
    );
    if (!confirmado) return;

    const formulario = new FormData();
    formulario.append('archivo', archivo, archivo.name);

    boton.disabled = true;
    boton.classList.add('btn-loading');
    mostrarEstadoRespaldo('Validando y restaurando la base de datos. No cierres esta ventana...');

    try {
        const respuesta = await fetch(`${API_BASE_URL}/admin/restaurar`, {
            method: 'POST',
            headers: cabecerasAutenticadas(),
            body: formulario
        });

        if (respuesta.status === 401) {
            irALogin();
            return;
        }
        if (!respuesta.ok) {
            throw new Error(await mensajeDeError(respuesta));
        }

        const resultado = await respuesta.json();
        const detalleRespaldo = resultado.respaldoSeguridad
            ? `\nRespaldo de seguridad: ${resultado.respaldoSeguridad}`
            : '';

        alert(
            'La base de datos se restauró correctamente.\n' +
            'Inicia sesión de nuevo para continuar.' +
            detalleRespaldo
        );
        localStorage.removeItem('vetsys_usuario');
        localStorage.removeItem('vetsys_token');
        window.location.href = 'login.html?v=20261210-fase2';
    } catch (error) {
        console.error('Error al restaurar el respaldo:', error);
        mostrarEstadoRespaldo(error.message || 'No se pudo restaurar la base de datos', 'error');
        notificar(error.message || 'No se pudo restaurar la base de datos', 'error');
    } finally {
        boton.disabled = false;
        boton.classList.remove('btn-loading');
    }
}
