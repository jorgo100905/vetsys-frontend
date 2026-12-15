// ==========================================================================
// AGENDA DE CITAS - Conectado a Python FastAPI y SQLite
// ==========================================================================

let fechaActual = new Date();
let citasBD = []; // Aquí guardaremos las citas reales de la base de datos
let citaSeleccionada = null;

document.addEventListener('DOMContentLoaded', async () => {
    await cargarPacientesParaSelect();
    await cargarCitas();
    renderizarCalendario();
});

// --------------------------------------------------------------------------
// 1. CARGAR PACIENTES REALES PARA EL FORMULARIO
// --------------------------------------------------------------------------
async function cargarPacientesParaSelect() {
    try {
        const expedientes = await API.get('expedientes?limit=200');
        const select = document.getElementById('citaPaciente');
        if (!select) return;

        // Limpiar opciones falsas/hardcodeadas del HTML
        select.innerHTML = '<option value="" disabled selected>Seleccione un paciente registrado...</option>';

        // Llenar con pacientes de la Base de Datos
        expedientes.forEach(exp => {
            const option = document.createElement('option');
            // El valor es el ID real de la mascota; el nombre solo se usa para mostrar.
            option.value = exp.idMascota;
            option.dataset.nombre = exp.mascotaNombre;
            option.textContent = `${exp.mascotaNombre} (${exp.mascotaEspecie}) - Dueño: ${exp.duenoNombre} ${exp.duenoApellido}`;
            select.appendChild(option);
        });
    } catch (error) {
        console.error('Error al cargar pacientes:', error);
    }
}

// --------------------------------------------------------------------------
// 2. CARGAR CITAS Y DIBUJAR CALENDARIO
// --------------------------------------------------------------------------
async function cargarCitas() {
    try {
        citasBD = await API.get('citas');
    } catch (error) {
        console.error('Error al cargar citas:', error);
        citasBD = [];
    }
}

function renderizarCalendario() {
    const mesAnioVisual = document.getElementById('mesAnioVisual');
    const diasCalendario = document.getElementById('diasCalendario');

    const year = fechaActual.getFullYear();
    const month = fechaActual.getMonth();

    const nombresMeses = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
    if (mesAnioVisual) mesAnioVisual.textContent = `${nombresMeses[month]} ${year}`;

    if (!diasCalendario) return;
    diasCalendario.innerHTML = '';

    const primerDiaMes = new Date(year, month, 1).getDay();
    const diasEnMes = new Date(year, month + 1, 0).getDate();

    // Rellenar días vacíos al inicio del mes
    for (let i = 0; i < primerDiaMes; i++) {
        const emptyDiv = document.createElement('div');
        emptyDiv.className = 'calendar-day empty';
        diasCalendario.appendChild(emptyDiv);
    }

    // Dibujar los días reales y sus citas
    for (let i = 1; i <= diasEnMes; i++) {
        const dayDiv = document.createElement('div');
        dayDiv.className = 'calendar-day';
        dayDiv.innerHTML = `<span style="font-weight: bold; margin-bottom: 5px; display: block;">${i}</span>`;

        // Buscar citas específicas para este día
        const fechaStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
        const citasDelDia = citasBD.filter(c => c.fecha === fechaStr);

        citasDelDia.forEach(cita => {
            const citaDiv = document.createElement('div');
            // Aplicar colores según el diseño de tu HTML
            const colores = obtenerEstilosPorTipo(cita.tipo);
            citaDiv.style.cssText = `background-color: ${colores.bg}; color: ${colores.text}; padding: 4px; margin-bottom: 4px; border-radius: 4px; font-size: 0.8em; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;`;
            citaDiv.textContent = `${cita.hora} - ${cita.paciente}`;
            citaDiv.title = `${cita.hora} - ${cita.paciente} (${cita.tipo})`;
            citaDiv.addEventListener('click', (evento) => {
                evento.stopPropagation();
                abrirModalDetalle(cita);
            });

            dayDiv.appendChild(citaDiv);
        });

        diasCalendario.appendChild(dayDiv);
    }
}

function obtenerEstilosPorTipo(tipo) {
    if (tipo === 'Consulta') return { bg: '#ebf8ff', text: '#2b6cb0' };
    if (tipo === 'Estetica') return { bg: '#faf5ff', text: '#6b46c1' };
    if (tipo === 'Cirugia') return { bg: '#fed7d7', text: '#c53030' };
    return { bg: '#e6fffa', text: '#2c7a7b' }; // Vacunación
}

window.cambiarMes = function(offset) {
    fechaActual.setMonth(fechaActual.getMonth() + offset);
    renderizarCalendario();
};

// --------------------------------------------------------------------------
// 3. CONTROL DEL MODAL DE NUEVA CITA
// --------------------------------------------------------------------------
window.abrirModalCita = function() {
    const modal = document.getElementById('modalCita');
    const inputFecha = document.getElementById('citaFecha');
    if (inputFecha && !inputFecha.value) {
        inputFecha.value = new Date().toLocaleDateString('en-CA');
    }
    if (modal) modal.style.display = 'flex';
};

window.cerrarModalCita = function() {
    const modal = document.getElementById('modalCita');
    if (modal) modal.style.display = 'none';
    const form = document.getElementById('formCita');
    if (form) form.reset();
};

window.guardarCita = async function(event) {
    event.preventDefault();

    const selectPaciente = document.getElementById('citaPaciente');
    const mascotaId = Number(selectPaciente.value);
    const paciente = selectPaciente.selectedOptions[0]?.dataset.nombre || selectPaciente.selectedOptions[0]?.textContent || '';
    const fecha = document.getElementById('citaFecha').value;
    const hora = document.getElementById('citaHora').value;
    const tipo = document.getElementById('citaTipo').value;
    const motivo = document.getElementById('citaMotivo').value.trim();

    if (!mascotaId || !fecha || !hora || !tipo) {
        if (typeof showToast === 'function') showToast('Completa paciente, fecha, hora y tipo de cita', 'warning');
        return;
    }

    const nuevaCita = {
        mascotaId: mascotaId,
        paciente: paciente,
        fecha: fecha,
        hora: hora,
        tipo: tipo,
        motivo: motivo
    };

    try {
        await API.post('citas', nuevaCita);
        cerrarModalCita();

        // Recargar las citas desde la Base de Datos para ver el cambio inmediato
        await cargarCitas();
        renderizarCalendario();

        if (typeof showToast === 'function') showToast('Cita guardada correctamente', 'success');
    } catch (error) {
        console.error('Error al guardar cita:', error);
        if (typeof showToast === 'function') showToast(error.message || 'Error al agendar la cita', 'error');
    }
};

// --------------------------------------------------------------------------
// 4. VER, REAGENDAR Y CANCELAR UNA CITA EXISTENTE
// --------------------------------------------------------------------------
window.abrirModalDetalle = function(cita) {
    if (!cita) return;
    citaSeleccionada = cita;

    document.getElementById('detallePaciente').textContent = cita.paciente || 'Sin paciente';
    document.getElementById('detalleTipo').textContent = cita.tipo || 'Sin tipo';
    document.getElementById('detalleFecha').value = cita.fecha || '';
    document.getElementById('detalleHora').value = cita.hora || '';

    const modal = document.getElementById('modalDetalleCita');
    if (modal) modal.style.display = 'flex';
};

window.cerrarModalDetalle = function() {
    const modal = document.getElementById('modalDetalleCita');
    if (modal) modal.style.display = 'none';
    citaSeleccionada = null;
};

window.guardarReagendamiento = async function() {
    if (!citaSeleccionada) {
        if (typeof showToast === 'function') showToast('No hay una cita seleccionada', 'warning');
        return;
    }

    const fecha = document.getElementById('detalleFecha').value;
    const hora = document.getElementById('detalleHora').value;

    if (!fecha || !hora) {
        if (typeof showToast === 'function') showToast('Selecciona la nueva fecha y hora', 'warning');
        return;
    }

    const citaActualizada = {
        mascotaId: citaSeleccionada.mascotaId ?? null,
        paciente: citaSeleccionada.paciente,
        fecha: fecha,
        hora: hora,
        tipo: citaSeleccionada.tipo,
        motivo: citaSeleccionada.motivo || ''
    };

    try {
        await API.put(`citas/${citaSeleccionada.id}`, citaActualizada);
        cerrarModalDetalle();
        await cargarCitas();
        renderizarCalendario();
        if (typeof showToast === 'function') showToast('Cita reagendada correctamente', 'success');
    } catch (error) {
        console.error('Error al reagendar cita:', error);
        if (typeof showToast === 'function') showToast(error.message || 'Error al reagendar la cita', 'error');
    }
};

window.cancelarCita = async function() {
    if (!citaSeleccionada) {
        if (typeof showToast === 'function') showToast('No hay una cita seleccionada', 'warning');
        return;
    }

    if (!confirm(`¿Cancelar la cita de ${citaSeleccionada.paciente} a las ${citaSeleccionada.hora}?`)) {
        return;
    }

    try {
        await API.delete(`citas/${citaSeleccionada.id}`);
        cerrarModalDetalle();
        await cargarCitas();
        renderizarCalendario();
        if (typeof showToast === 'function') showToast('Cita cancelada', 'success');
    } catch (error) {
        console.error('Error al cancelar cita:', error);
        if (typeof showToast === 'function') showToast(error.message || 'Error al cancelar la cita', 'error');
    }
};
