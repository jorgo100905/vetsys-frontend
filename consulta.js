// ==========================================================================
// CONSULTA MÉDICA - Conectado a Python FastAPI y SQLite
// ==========================================================================

let idPacienteActual = null;
let pacienteSeleccionado = null;

document.addEventListener('DOMContentLoaded', async () => {
    const select = document.getElementById('selectPaciente');

    // 1. Cargar todos los pacientes en el selector
    await cargarPacientes();

    if (select) {
        select.addEventListener('change', () => seleccionarPaciente(select.value));
    }

    // 2. Si venimos desde el expediente con ?id=3, preseleccionar al paciente
    const urlParams = new URLSearchParams(window.location.search);
    const urlId = urlParams.get('id');

    if (urlId) {
        if (select) select.value = urlId;
        await seleccionarPaciente(urlId);
    } else {
        renderPacienteInfo(null);
    }
});

// --------------------------------------------------------------------------
// 1. CARGAR PACIENTES Y MOSTRAR SUS DATOS
// --------------------------------------------------------------------------
async function cargarPacientes() {
    const select = document.getElementById('selectPaciente');
    if (!select) return;

    try {
        const expedientes = await API.get('expedientes?limit=200');

        select.innerHTML = '<option value="" disabled selected>Seleccione un paciente registrado...</option>';

        expedientes.forEach(exp => {
            const option = document.createElement('option');
            option.value = exp.idMascota;
            option.textContent = `${exp.mascotaNombre} (${exp.mascotaEspecie}) - Dueño: ${exp.duenoNombre} ${exp.duenoApellido}`;
            select.appendChild(option);
        });

        if (expedientes.length === 0) {
            const option = document.createElement('option');
            option.value = '';
            option.disabled = true;
            option.textContent = 'No hay pacientes registrados. Crea uno en Expedientes.';
            select.appendChild(option);
        }
    } catch (error) {
        console.error('Error al cargar pacientes:', error);
        if (typeof showToast === 'function') showToast('No se pudieron cargar los pacientes', 'error');
    }
}

async function seleccionarPaciente(id) {
    if (!id) {
        idPacienteActual = null;
        pacienteSeleccionado = null;
        renderPacienteInfo(null);
        return;
    }

    idPacienteActual = Number(id);

    try {
        pacienteSeleccionado = await API.get(`expedientes/${idPacienteActual}`);
        renderPacienteInfo(pacienteSeleccionado);
    } catch (error) {
        console.error('Error al cargar paciente:', error);
        pacienteSeleccionado = null;
        renderPacienteInfo(null);
        if (typeof showToast === 'function') showToast('Error al cargar la información del paciente', 'error');
    }
}

function renderPacienteInfo(paciente) {
    const infoDiv = document.getElementById('patientInfo');
    if (!infoDiv) return;

    if (!paciente) {
        infoDiv.innerHTML = '<span style="color: #718096;">Selecciona un paciente para ver sus datos.</span>';
        return;
    }

    infoDiv.innerHTML = `
        <div style="background: #ebf8ff; border-left: 4px solid #2b6cb0; padding: 10px 12px; border-radius: 6px;">
            <strong style="color: #2b6cb0;">🐾 ${escapeHtml(paciente.mascotaNombre)}</strong>
            <span style="color: #4a5568;"> — ${escapeHtml(paciente.mascotaEspecie || '')} ${escapeHtml(paciente.mascotaRaza || '')}</span>
            <br>
            <span style="font-size: 0.9rem; color: #4a5568;">
                Dueño: <strong>${escapeHtml(paciente.duenoNombre)} ${escapeHtml(paciente.duenoApellido)}</strong>
                | Tel: ${escapeHtml(paciente.duenoTelefono || '--')}
                | Expediente: ${escapeHtml(paciente.codigoExpediente || '--')}
            </span>
        </div>
    `;
}

// --------------------------------------------------------------------------
// 2. GUARDAR CONSULTA
// --------------------------------------------------------------------------
async function guardarConsulta(event) {
    if (event) event.preventDefault();

    if (!idPacienteActual || !pacienteSeleccionado) {
        if (typeof showToast === 'function') showToast('Selecciona un paciente antes de guardar la consulta', 'warning');
        return;
    }

    // 1. Recolectar datos del formulario
    const peso = document.getElementById('peso')?.value;
    const temperatura = document.getElementById('temp')?.value;
    const frecuenciaCardiaca = document.getElementById('fc')?.value || null;
    const frecuenciaRespiratoria = document.getElementById('fr')?.value || null;
    const motivo = document.getElementById('motivo')?.value.trim();
    const diagnostico = document.getElementById('diagnostico')?.value.trim();
    const tratamiento = document.getElementById('tratamiento')?.value.trim();

    // 2. Validar campos obligatorios
    if (!peso || !temperatura || !motivo || !diagnostico || !tratamiento) {
        if (typeof showToast === 'function') showToast('Por favor completa los campos obligatorios (*)', 'warning');
        return;
    }

    // 3. Preparar el objeto para enviarlo a Python
    const nuevaConsulta = {
        idPaciente: Number(idPacienteActual),
        peso: parseFloat(peso),
        temperatura: parseFloat(temperatura),
        frecuenciaCardiaca: frecuenciaCardiaca ? parseInt(frecuenciaCardiaca) : null,
        frecuenciaRespiratoria: frecuenciaRespiratoria ? parseInt(frecuenciaRespiratoria) : null,
        motivo: motivo,
        diagnostico: diagnostico,
        tratamiento: tratamiento,
        fecha: new Date().toLocaleDateString('en-CA') // Formato YYYY-MM-DD
    };

    const botonGuardar = document.querySelector('#consultaForm button[type="submit"]');
    if (botonGuardar) botonGuardar.disabled = true;

    try {
        await API.post('consultas', nuevaConsulta);

        if (typeof showToast === 'function') {
            showToast('Consulta registrada exitosamente', 'success');
        }

        // Abrir la receta médica en pantalla con los datos reales del paciente
        await abrirRecetaModal(nuevaConsulta, pacienteSeleccionado);

        // Limpiar solo los campos de la consulta, conservando el paciente seleccionado
        document.querySelectorAll('#consultaForm input, #consultaForm textarea').forEach(el => {
            if (el.type !== 'hidden') el.value = '';
        });

    } catch (error) {
        console.error('Error al guardar la consulta:', error);
        if (typeof showToast === 'function') {
            showToast(error.message || 'Error al registrar la consulta en el servidor', 'error');
        }
    } finally {
        if (botonGuardar) botonGuardar.disabled = false;
    }
}

// --------------------------------------------------------------------------
// 3. GENERACIÓN E IMPRESIÓN DE RECETA MÉDICA
// --------------------------------------------------------------------------
window.abrirRecetaModal = async function(datosConsulta, datosPaciente) {
    if (!datosPaciente) {
        if (typeof showToast === 'function') showToast('No se encontraron los datos del paciente para la receta', 'error');
        return;
    }

    try {
        // 1. Obtener la configuración actual de la clínica desde SQLite
        const config = await API.get('configuracion');

        // 2. Llenar los datos de la clínica y el médico
        document.getElementById('recetaClinicaNombre').textContent = config.nombreClinica || '🐾 VetSys';
        document.getElementById('recetaClinicaDireccion').textContent = config.direccion || '';
        document.getElementById('recetaClinicaTelefono').textContent = `Tel: ${config.telefono || ''}`;
        document.getElementById('recetaMedicoNombre').textContent = config.veterinarioResponsable || 'Dr. Médico Veterinario';
        document.getElementById('recetaMedicoCedula').textContent = `Céd. Prof. ${config.cedula || ''}`;
        document.getElementById('recetaFirmaMedico').textContent = config.veterinarioResponsable || 'Firma del Veterinario';
        document.getElementById('recetaFecha').textContent = `Fecha: ${datosConsulta.fecha || new Date().toLocaleDateString('es-MX')}`;

        // 3. Llenar los datos del paciente y dueño
        document.getElementById('recetaPaciente').textContent = datosPaciente.mascotaNombre || 'Paciente';
        document.getElementById('recetaEspecieRaza').textContent = `${datosPaciente.mascotaEspecie || ''} ${datosPaciente.mascotaRaza ? '- ' + datosPaciente.mascotaRaza : ''}`;
        document.getElementById('recetaDueno').textContent = `${datosPaciente.duenoNombre || ''} ${datosPaciente.duenoApellido || ''}`;
        document.getElementById('recetaPeso').textContent = datosConsulta.peso ?? '--';
        document.getElementById('recetaTemp').textContent = datosConsulta.temperatura ?? '--';

        // 4. Llenar diagnóstico y tratamiento
        document.getElementById('recetaDiagnostico').textContent = datosConsulta.diagnostico || 'Sin diagnóstico registrado';
        document.getElementById('recetaTratamiento').textContent = datosConsulta.tratamiento || 'Sin indicación de tratamiento';

        // 5. Mostrar Modal
        const modal = document.getElementById('modalReceta');
        if (modal) modal.style.display = 'flex';

    } catch (error) {
        console.error('Error al generar la receta:', error);
        if (typeof showToast === 'function') showToast('Error al cargar datos para la receta', 'error');
    }
};

window.previsualizarReceta = async function() {
    if (!pacienteSeleccionado) {
        if (typeof showToast === 'function') showToast('Selecciona un paciente para generar la receta', 'warning');
        return;
    }

    const datos = {
        fecha: new Date().toLocaleDateString('en-CA'),
        peso: document.getElementById('peso')?.value || '--',
        temperatura: document.getElementById('temp')?.value || '--',
        diagnostico: document.getElementById('diagnostico')?.value || 'Sin diagnóstico registrado',
        tratamiento: document.getElementById('tratamiento')?.value || 'Sin indicación de tratamiento'
    };

    await abrirRecetaModal(datos, pacienteSeleccionado);
    setTimeout(() => window.print(), 250);
};

window.cerrarModalReceta = function() {
    const modal = document.getElementById('modalReceta');
    if (modal) modal.style.display = 'none';

    // Redirigir al historial del paciente activo tras cerrar la receta
    if (idPacienteActual) {
        window.location.href = `historial.html?id=${idPacienteActual}`;
    } else {
        window.location.href = 'expedientes.html?v=20261210-fase2';
    }
};

window.imprimirReceta = function() {
    window.print();
};
