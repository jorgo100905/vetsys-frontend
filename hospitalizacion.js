// ==========================================================================
// MÓDULO DE HOSPITALIZACIÓN - Conectado a FastAPI y SQLite
// ==========================================================================

let hospitalizaciones = [];
let expedientes = [];

document.addEventListener('DOMContentLoaded', async () => {
    await cargarDatos();
});

async function cargarDatos() {
    try {
        const [hospData, expData] = await Promise.all([
            API.get('hospitalizaciones'),
            API.get('expedientes?limit=200')
        ]);
        hospitalizaciones = hospData;
        expedientes = expData;

        renderGrid();
        poblarSelectMascotas();
    } catch (error) {
        console.error('Error al cargar hospitalizaciones:', error);
        if (typeof showToast === 'function') showToast('Error de conexión con el servidor', 'error');
    }
}

function renderGrid() {
    const grid = document.getElementById('gridHospitalizados');
    if (!grid) return;
    grid.innerHTML = '';

    if (hospitalizaciones.length === 0) {
        grid.innerHTML = '<p style="grid-column: 1/-1; text-align: center; color: #718096; padding: 2rem;">No hay pacientes internados actualmente. 🐾</p>';
        return;
    }

    hospitalizaciones.forEach(h => {
        const card = document.createElement('div');
        const esAlta = h.estado === 'ALTA';
        card.className = `patient-card ${esAlta ? 'alta' : ''}`;

        card.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: flex-start;">
                <span class="jaula-tag">📍 ${escapeHtml(h.jaula)}</span>
                <span class="badge" style="background: ${esAlta ? '#e2e8f0' : '#c6f6d5'}; color: ${esAlta ? '#4a5568' : '#22543d'}; font-size: 0.75rem;">
                    ${escapeHtml(h.estado)}
                </span>
            </div>
            <h3 style="margin: 0.75rem 0 0.25rem;">🐶 ${escapeHtml(h.mascotaNombre)}</h3>
            <p style="margin: 0; font-size: 0.85rem; color: #718096;">Dueño: <strong>${escapeHtml(h.duenoNombre)}</strong></p>
            <p style="margin: 0.5rem 0; font-size: 0.9rem; color: #4a5568;"><strong>Motivo:</strong> ${escapeHtml(h.motivoIngreso)}</p>
            <p style="margin: 0 0 1rem; font-size: 0.8rem; color: #a0aec0;">Ingreso: ${escapeHtml(h.fechaIngreso)}</p>
            
            <div style="display: flex; gap: 8px;">
                <button class="btn btn-secondary" style="font-size: 0.8rem; padding: 4px 8px;" onclick="abrirMonitoreo(${h.id})">🩺 Monitorear</button>
                ${!esAlta ? `<button class="btn btn-primary" style="font-size: 0.8rem; padding: 4px 8px;" onclick="darAlta(${h.id})">✅ Dar de Alta</button>` : ''}
            </div>
        `;
        grid.appendChild(card);
    });
}

function poblarSelectMascotas() {
    const select = document.getElementById('selectMascota');
    if (!select) return;
    select.innerHTML = '<option value="">-- Seleccionar Paciente --</option>';

    expedientes.forEach(e => {
        const option = document.createElement('option');
        option.value = e.idMascota;
        option.textContent = `${e.mascotaNombre} (${e.duenoNombre} ${e.duenoApellido})`;
        select.appendChild(option);
    });
}

// --------------------------------------------------------------------------
// INGRESAR PACIENTE
// --------------------------------------------------------------------------
window.abrirModalIngreso = () => {
    const form = document.getElementById('formIngreso');
    if (form) form.reset();
    const modal = document.getElementById('modalIngreso');
    if (modal) modal.style.display = 'flex';
};

window.cerrarModalIngreso = () => {
    const modal = document.getElementById('modalIngreso');
    if (modal) modal.style.display = 'none';
    const form = document.getElementById('formIngreso');
    if (form) form.reset();
};

window.guardarIngreso = async (e) => {
    e.preventDefault();
    const selectMascota = document.getElementById('selectMascota');
    const mascotaId = parseInt(selectMascota.value, 10);
    const jaula = document.getElementById('inputJaula').value.trim();
    const motivoIngreso = document.getElementById('inputMotivo').value.trim();

    if (!mascotaId || !jaula || !motivoIngreso) {
        if (typeof showToast === 'function') showToast('Selecciona un paciente y completa jaula y motivo', 'warning');
        return;
    }

    const payload = { mascotaId, jaula, motivoIngreso };

    try {
        await API.post('hospitalizaciones', payload);
        if (typeof showToast === 'function') showToast('Paciente hospitalizado correctamente', 'success');
        cerrarModalIngreso();
        await cargarDatos();
    } catch (error) {
        console.error('Error al ingresar:', error);
        if (typeof showToast === 'function') showToast(error.message || 'Error al registrar ingreso', 'error');
    }
};

// --------------------------------------------------------------------------
// HOJA DE MONITOREO
// --------------------------------------------------------------------------
window.abrirMonitoreo = async (hospId) => {
    const hospitalizacion = hospitalizaciones.find(h => h.id === hospId);
    const nombreMascota = hospitalizacion?.mascotaNombre || 'Paciente';

    document.getElementById('monitoreoTitulo').textContent = `🩺 Monitoreo de ${nombreMascota}`;
    document.getElementById('monitoreoHospId').value = hospId;

    await cargarHistorialMonitoreo(hospId);
    document.getElementById('modalMonitoreo').style.display = 'flex';
};

window.cerrarModalMonitoreo = () => document.getElementById('modalMonitoreo').style.display = 'none';

async function cargarHistorialMonitoreo(hospId) {
    const divHistorial = document.getElementById('monitoreoHistorial');
    divHistorial.innerHTML = 'Cargando monitoreos...';

    try {
        const monitoreos = await API.get(`hospitalizaciones/${hospId}/monitoreos`);
        if (monitoreos.length === 0) {
            divHistorial.innerHTML = '<p style="color:#718096; text-align:center;">Sin registros de constantes aún.</p>';
            return;
        }

        divHistorial.innerHTML = '';
        monitoreos.forEach(m => {
            const item = document.createElement('div');
            item.style.cssText = 'border-bottom: 1px solid #edf2f7; padding: 6px 0;';
            item.innerHTML = `
                <strong style="color:#2b6cb0;">${escapeHtml(m.fechaHora)}</strong> - 
                <span>Temp: ${m.temperatura ? escapeHtml(m.temperatura) + '°C' : '--'} | FC: ${escapeHtml(m.frecuenciaCardiaca || '--')} | FR: ${escapeHtml(m.frecuenciaRespiratoria || '--')}</span>
                ${m.medicamentoAplicado ? `<br><small style="color:#2f855a;">💊 ${escapeHtml(m.medicamentoAplicado)}</small>` : ''}
                ${m.observaciones ? `<br><small style="color:#718096;">📝 ${escapeHtml(m.observaciones)}</small>` : ''}
            `;
            divHistorial.appendChild(item);
        });
    } catch (error) {
        divHistorial.innerHTML = '<p style="color:#c53030;">Error al cargar registros.</p>';
    }
}

window.guardarMonitoreo = async (e) => {
    e.preventDefault();
    const hospId = parseInt(document.getElementById('monitoreoHospId').value);
    const payload = {
        hospitalizacionId: hospId,
        temperatura: parseFloat(document.getElementById('inputTemp').value) || null,
        frecuenciaCardiaca: parseInt(document.getElementById('inputFC').value) || null,
        frecuenciaRespiratoria: parseInt(document.getElementById('inputFR').value) || null,
        medicamentoAplicado: document.getElementById('inputMedicamento').value.trim(),
        observaciones: document.getElementById('inputObs').value.trim()
    };

    try {
        await API.post('hospitalizaciones/monitoreo', payload);
        if (typeof showToast === 'function') showToast('Signos vitales registrados', 'success');
        
        // Limpiar sub-formulario y recargar historial interno
        document.getElementById('inputTemp').value = '';
        document.getElementById('inputFC').value = '';
        document.getElementById('inputFR').value = '';
        document.getElementById('inputMedicamento').value = '';
        document.getElementById('inputObs').value = '';
        
        await cargarHistorialMonitoreo(hospId);
    } catch (error) {
        console.error('Error al guardar monitoreo:', error);
        if (typeof showToast === 'function') showToast('Error al guardar monitoreo', 'error');
    }
};

// --------------------------------------------------------------------------
// DAR DE ALTA
// --------------------------------------------------------------------------
window.darAlta = async (hospId) => {
    if (!confirm('¿Confirmas dar de alta al paciente de hospitalización?')) return;

    try {
        await API.put(`hospitalizaciones/${hospId}/alta`, {});
        if (typeof showToast === 'function') showToast('Paciente dado de alta', 'success');
        await cargarDatos();
    } catch (error) {
        console.error('Error al dar de alta:', error);
        if (typeof showToast === 'function') showToast('Error al dar de alta', 'error');
    }
};