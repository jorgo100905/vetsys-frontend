// ==========================================================================
// CONTROL DE EXPEDIENTES - CRUD CONECTADO A PYTHON FASTAPI
// ==========================================================================

let expedientesGlobal = [];
let expedientesVisibles = [];
let expedientesOffset = 0;
const EXPEDIENTES_LIMITE = 50;
let expedientesHayMas = false;
let expedienteBajaId = null;

document.addEventListener('DOMContentLoaded', async () => {
    await cargarExpedientes();
    configurarCierreDeModales();
});

// --------------------------------------------------------------------------
// LECTURA DE DATOS (paginada de 50 en 50)
// --------------------------------------------------------------------------
async function cargarExpedientes(reiniciar = true) {
    try {
        if (reiniciar) {
            expedientesOffset = 0;
            expedientesGlobal = [];
        }
        const datos = await API.get(
            `expedientes?skip=${expedientesOffset}&limit=${EXPEDIENTES_LIMITE}`
        ) || [];
        expedientesGlobal = reiniciar
            ? datos
            : expedientesGlobal.concat(datos);
        expedientesOffset += datos.length;
        expedientesHayMas = datos.length === EXPEDIENTES_LIMITE;
        renderTablaExpedientes(expedientesGlobal);
        actualizarBotonCargarMas();
    } catch (error) {
        console.error('Error al cargar expedientes:', error);
        showToast('Error de conexión con el servidor', 'error');
    }
}

async function cargarMasExpedientes() {
    if (!expedientesHayMas) return;
    await cargarExpedientes(false);
}

function actualizarBotonCargarMas() {
    const boton = document.getElementById('btnCargarMasExpedientes');
    if (!boton) return;
    boton.classList.toggle('is-hidden', !expedientesHayMas);
}

async function recargarVistaExpedientes() {
    const buscador = document.getElementById('searchInput');
    const query = buscador?.value.trim() || '';
    if (query) {
        await buscarExpedientes(query);
    } else {
        await cargarExpedientes();
    }
}

// --------------------------------------------------------------------------
// BÚSQUEDA CONTRA EL SERVIDOR
// --------------------------------------------------------------------------
async function buscarExpedientes(query) {
    if (!query) {
        await cargarExpedientes();
        return;
    }

    try {
        const filtrados = await API.get(
            `expedientes/buscar?query=${encodeURIComponent(query)}`
        ) || [];
        expedientesHayMas = false;
        actualizarBotonCargarMas();
        renderTablaExpedientes(filtrados);
    } catch (error) {
        console.error('Error en la búsqueda:', error);
        showToast(error.message || 'No se pudo realizar la búsqueda', 'error');
    }
}

async function buscarExpedientesDesdeInput() {
    const query = document.getElementById('searchInput')?.value.trim() || '';
    await buscarExpedientes(query);
}

// --------------------------------------------------------------------------
// RENDERIZADO DE TABLA
// --------------------------------------------------------------------------
function renderTablaExpedientes(datos) {
    const tbody = document.getElementById('patientTableBody');
    if (!tbody) return;

    expedientesVisibles = Array.isArray(datos) ? datos.slice() : [];
    tbody.innerHTML = '';

    if (expedientesVisibles.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" class="expedientes-empty">No hay expedientes registrados</td></tr>';
        return;
    }

    expedientesVisibles.forEach(exp => {
        const id = Number(exp.idMascota);
        const sexo = exp.mascotaSexo === 'H' ? 'Hembra' : 'Macho';
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${escapeHtml(exp.codigoExpediente)}</strong></td>
            <td>${escapeHtml(exp.mascotaNombre)}</td>
            <td>${escapeHtml(exp.mascotaEspecie)} (${escapeHtml(sexo)})<br><small>${escapeHtml(exp.mascotaRaza || '')}</small></td>
            <td>${escapeHtml(exp.duenoNombre)} ${escapeHtml(exp.duenoApellido)}</td>
            <td>${escapeHtml(exp.duenoTelefono)}</td>
            <td>
                <div class="expedientes-actions">
                    <a href="historial.html?id=${id}" class="btn-action" title="Ver historial">📋 Historial</a>
                    <a href="consulta.html?id=${id}" class="btn-action" title="Nueva consulta">🩺 Consulta</a>
                    <button type="button" class="btn-action" onclick="abrirModalEditarExpediente(${id})" title="Editar expediente">✏️ Editar</button>
                    <button type="button" class="btn-action expedientes-action-danger" onclick="abrirModalBajaExpediente(${id})" title="Dar de baja">🗑️ Dar de baja</button>
                </div>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

// --------------------------------------------------------------------------
// BÚSQUEDA EN TIEMPO REAL
// --------------------------------------------------------------------------
const buscadorExp = document.getElementById('searchInput');
if (buscadorExp) {
    buscadorExp.addEventListener('input', debounce(async (e) => {
        const query = e.target.value.trim();
        if (!query) {
            await cargarExpedientes();
            return;
        }
        await buscarExpedientes(query);
    }, 300));
}

// --------------------------------------------------------------------------
// GUARDAR NUEVO PACIENTE
// --------------------------------------------------------------------------
async function guardarExpediente(event) {
    if (event) event.preventDefault();

    const nuevoExpediente = {
        duenoNombre: document.getElementById('duenoNombre')?.value.trim() || '',
        duenoApellido: document.getElementById('duenoApellido')?.value.trim() || '',
        duenoTelefono: document.getElementById('duenoTelefono')?.value.trim() || '',
        duenoCorreo: document.getElementById('duenoCorreo')?.value.trim() || '',
        duenoDireccion: document.getElementById('duenoDireccion')?.value.trim() || '',
        mascotaNombre: document.getElementById('mascotaNombre')?.value.trim() || '',
        mascotaEspecie: document.getElementById('mascotaEspecie')?.value.trim() || '',
        mascotaRaza: document.getElementById('mascotaRaza')?.value.trim() || '',
        mascotaSexo: document.getElementById('mascotaSexo')?.value || 'M'
    };

    if (!nuevoExpediente.duenoNombre || !nuevoExpediente.duenoApellido
        || !nuevoExpediente.duenoTelefono || !nuevoExpediente.mascotaNombre
        || !nuevoExpediente.mascotaEspecie) {
        showToast('Por favor completa todos los campos marcados con *', 'warning');
        return;
    }

    try {
        await API.post('expedientes', nuevoExpediente);

        const form = document.getElementById('expedienteForm');
        if (form) form.reset();
        const campoBusqueda = document.getElementById('searchInput');
        if (campoBusqueda) campoBusqueda.value = '';

        showToast('Expediente guardado exitosamente', 'success');
        await cargarExpedientes();
        switchTab('buscar');
    } catch (error) {
        console.error('Error al guardar:', error);
        showToast(error.message || 'Error al guardar el expediente', 'error');
    }
}

// --------------------------------------------------------------------------
// EDITAR EXPEDIENTE
// --------------------------------------------------------------------------
async function abrirModalEditarExpediente(idMascota) {
    const id = Number(idMascota);
    let expediente = expedientesVisibles.find(exp => Number(exp.idMascota) === id);

    if (!expediente) {
        try {
            expediente = await API.get(`expedientes/${id}`);
        } catch (error) {
            showToast(error.message || 'No se pudo cargar el expediente', 'error');
            return;
        }
    }

    if (!expediente) {
        showToast('No se encontró el expediente solicitado', 'error');
        return;
    }

    document.getElementById('editIdMascota').value = id;
    document.getElementById('editDuenoNombre').value = expediente.duenoNombre || '';
    document.getElementById('editDuenoApellido').value = expediente.duenoApellido || '';
    document.getElementById('editDuenoTelefono').value = expediente.duenoTelefono || '';
    document.getElementById('editDuenoCorreo').value = expediente.duenoCorreo || '';
    document.getElementById('editDuenoDireccion').value = expediente.duenoDireccion || '';
    document.getElementById('editMascotaNombre').value = expediente.mascotaNombre || '';
    document.getElementById('editMascotaEspecie').value = expediente.mascotaEspecie || 'Otro';
    document.getElementById('editMascotaRaza').value = expediente.mascotaRaza || '';
    document.getElementById('editMascotaSexo').value = expediente.mascotaSexo || 'M';

    abrirModal('modalEditarExpediente');
    document.getElementById('editDuenoNombre')?.focus();
}

async function actualizarExpediente(event) {
    if (event) event.preventDefault();

    const id = Number(document.getElementById('editIdMascota')?.value);
    const datos = {
        duenoNombre: document.getElementById('editDuenoNombre')?.value.trim() || '',
        duenoApellido: document.getElementById('editDuenoApellido')?.value.trim() || '',
        duenoTelefono: document.getElementById('editDuenoTelefono')?.value.trim() || '',
        duenoCorreo: document.getElementById('editDuenoCorreo')?.value.trim() || '',
        duenoDireccion: document.getElementById('editDuenoDireccion')?.value.trim() || '',
        mascotaNombre: document.getElementById('editMascotaNombre')?.value.trim() || '',
        mascotaEspecie: document.getElementById('editMascotaEspecie')?.value.trim() || '',
        mascotaRaza: document.getElementById('editMascotaRaza')?.value.trim() || '',
        mascotaSexo: document.getElementById('editMascotaSexo')?.value || 'M'
    };

    if (!id || !datos.duenoNombre || !datos.duenoApellido
        || !datos.duenoTelefono || !datos.mascotaNombre
        || !datos.mascotaEspecie) {
        showToast('Por favor completa todos los campos marcados con *', 'warning');
        return;
    }

    const boton = document.getElementById('btnGuardarEdicionExpediente');
    const textoOriginal = boton?.textContent;
    if (boton) {
        boton.disabled = true;
        boton.textContent = 'Guardando...';
    }

    try {
        await API.put(`expedientes/${id}`, datos);
        cerrarModalEditarExpediente();
        showToast('Expediente actualizado exitosamente', 'success');
        await recargarVistaExpedientes();
    } catch (error) {
        console.error('Error al actualizar:', error);
        showToast(error.message || 'Error al actualizar el expediente', 'error');
    } finally {
        if (boton) {
            boton.disabled = false;
            boton.textContent = textoOriginal || '💾 Guardar cambios';
        }
    }
}

function cerrarModalEditarExpediente() {
    cerrarModal('modalEditarExpediente');
    document.getElementById('formEditarExpediente')?.reset();
}

// --------------------------------------------------------------------------
// BAJA LÓGICA DEL EXPEDIENTE
// --------------------------------------------------------------------------
function abrirModalBajaExpediente(idMascota) {
    const id = Number(idMascota);
    const expediente = expedientesVisibles.find(exp => Number(exp.idMascota) === id);
    if (!expediente) {
        showToast('No se encontró el expediente solicitado', 'error');
        return;
    }

    expedienteBajaId = id;
    document.getElementById('bajaExpedienteNombre').textContent =
        `${expediente.mascotaNombre} — ${expediente.duenoNombre} ${expediente.duenoApellido}`;
    document.getElementById('bajaExpedienteCodigo').textContent =
        `Expediente ${expediente.codigoExpediente || ''}`;
    abrirModal('modalBajaExpediente');
}

function cerrarModalBajaExpediente() {
    expedienteBajaId = null;
    cerrarModal('modalBajaExpediente');
    const boton = document.getElementById('btnConfirmarBajaExpediente');
    if (boton) {
        boton.disabled = false;
        boton.textContent = 'Dar de baja';
    }
}

async function confirmarBajaExpediente() {
    if (!expedienteBajaId) return;

    const boton = document.getElementById('btnConfirmarBajaExpediente');
    if (boton) {
        boton.disabled = true;
        boton.textContent = 'Procesando...';
    }

    try {
        await API.delete(`expedientes/${expedienteBajaId}`);
        cerrarModalBajaExpediente();
        showToast('Expediente dado de baja correctamente', 'success');
        await recargarVistaExpedientes();
    } catch (error) {
        console.error('Error al dar de baja:', error);
        showToast(error.message || 'Error al dar de baja el expediente', 'error');
        if (boton) {
            boton.disabled = false;
            boton.textContent = 'Dar de baja';
        }
    }
}

// --------------------------------------------------------------------------
// CONTROL DE PESTAÑAS Y MODALES
// --------------------------------------------------------------------------
function switchTab(tabId) {
    document.querySelectorAll('.tab-content').forEach(seccion => {
        seccion.classList.remove('active');
    });
    document.querySelectorAll('.tab-btn').forEach(boton => {
        boton.classList.remove('active');
    });

    const seccionSeleccionada = document.getElementById(tabId);
    if (seccionSeleccionada) {
        seccionSeleccionada.classList.add('active');
    }

    const botonPresionado = document.querySelector(`button[onclick="switchTab('${tabId}')"]`);
    if (botonPresionado) {
        botonPresionado.classList.add('active');
    }
}

function abrirModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');
}

function cerrarModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.classList.remove('active');
    modal.setAttribute('aria-hidden', 'true');
}

function configurarCierreDeModales() {
    document.querySelectorAll('.modal').forEach(modal => {
        modal.addEventListener('click', (event) => {
            if (event.target !== modal) return;
            if (modal.id === 'modalEditarExpediente') {
                cerrarModalEditarExpediente();
            } else if (modal.id === 'modalBajaExpediente') {
                cerrarModalBajaExpediente();
            }
        });
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (document.getElementById('modalEditarExpediente')?.classList.contains('active')) {
            cerrarModalEditarExpediente();
        }
        if (document.getElementById('modalBajaExpediente')?.classList.contains('active')) {
            cerrarModalBajaExpediente();
        }
    });
}

window.cargarMasExpedientes = cargarMasExpedientes;
window.buscarExpedientesDesdeInput = buscarExpedientesDesdeInput;
window.guardarExpediente = guardarExpediente;
window.abrirModalEditarExpediente = abrirModalEditarExpediente;
window.cerrarModalEditarExpediente = cerrarModalEditarExpediente;
window.actualizarExpediente = actualizarExpediente;
window.abrirModalBajaExpediente = abrirModalBajaExpediente;
window.cerrarModalBajaExpediente = cerrarModalBajaExpediente;
window.confirmarBajaExpediente = confirmarBajaExpediente;
window.switchTab = switchTab;
