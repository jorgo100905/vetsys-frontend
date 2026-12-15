// ==========================================================================
// HISTORIAL CLÍNICO - Conectado a Python FastAPI y SQLite
// ==========================================================================

let idPacienteActual = null;
let pacienteActual = null;

document.addEventListener('DOMContentLoaded', async () => {
    const urlParams = new URLSearchParams(window.location.search);
    idPacienteActual = urlParams.get('id');

    if (!idPacienteActual) {
        await cargarSelectorHistorial();
        return;
    }

    const btnNuevaConsulta = document.getElementById('btnNuevaConsulta');
    if (btnNuevaConsulta) {
        btnNuevaConsulta.href = `consulta.html?id=${idPacienteActual}`;
    }

    await cargarDatosPaciente(idPacienteActual);
    await Promise.all([
        cargarConsultasPrevias(idPacienteActual),
        cargarVacunas(idPacienteActual),
        cargarDesparasitantes(idPacienteActual)
    ]);
});

// --------------------------------------------------------------------------
// 0. PÁGINA SIN ID: MOSTRAR SELECTOR DE PACIENTES
// --------------------------------------------------------------------------
async function cargarSelectorHistorial() {
    const card = document.getElementById('selectorPacienteHistorial');
    const select = document.getElementById('selectPacienteHistorial');
    const grid = document.querySelector('.historial-grid');

    if (grid) grid.style.display = 'none';
    if (card) card.style.display = 'block';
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

        select.addEventListener('change', () => {
            if (select.value) {
                window.location.href = `historial.html?id=${select.value}`;
            }
        });
    } catch (error) {
        console.error('Error al cargar pacientes para el historial:', error);
        if (typeof showToast === 'function') showToast('No se pudieron cargar los pacientes', 'error');
    }
}

// --------------------------------------------------------------------------
// 1. INFORMACIÓN BÁSICA DEL PACIENTE
// --------------------------------------------------------------------------
async function cargarDatosPaciente(id) {
    try {
        pacienteActual = await API.get(`expedientes/${id}`);

        const elNombre = document.getElementById('lblNombrePaciente');
        const elDueno = document.getElementById('dato-dueno');
        const elTelefono = document.getElementById('dato-telefono');
        const elRaza = document.getElementById('dato-raza');
        const elSexo = document.getElementById('dato-sexo');
        const elEspecie = document.getElementById('lblEspecie');
        const elAvatar = document.getElementById('lblAvatar');

        if (elNombre) elNombre.textContent = pacienteActual.mascotaNombre;
        if (elDueno) elDueno.textContent = `${pacienteActual.duenoNombre} ${pacienteActual.duenoApellido}`;
        if (elTelefono) elTelefono.textContent = pacienteActual.duenoTelefono || '--';
        if (elRaza) elRaza.textContent = `${pacienteActual.mascotaRaza || 'No especificada'} (${pacienteActual.mascotaEspecie})`;
        if (elSexo) elSexo.textContent = pacienteActual.mascotaSexo || 'M';
        if (elEspecie) elEspecie.textContent = pacienteActual.mascotaEspecie || '--';
        if (elAvatar) elAvatar.textContent = pacienteActual.mascotaEspecie === 'Gato' ? '🐱' : '🐶';
    } catch (error) {
        console.error('Error al cargar paciente:', error);
        if (typeof showToast === 'function') showToast('No se pudo cargar el paciente', 'error');
    }
}

// --------------------------------------------------------------------------
// 2. CONSULTAS MÉDICAS
// --------------------------------------------------------------------------
async function cargarConsultasPrevias(id) {
    const contenedor = document.getElementById('consultasTimeline');
    if (!contenedor) return;

    try {
        const consultas = await API.get(`consultas/paciente/${id}`);

        if (consultas.length === 0) {
            contenedor.innerHTML = '<p style="color: #718096; text-align: center; padding: 20px;">No hay consultas previas registradas.</p>';
            return;
        }

        let html = '';
        [...consultas].reverse().forEach(consulta => {
            html += `
                <div style="background: white; border: 1px solid #e2e8f0; border-radius: 8px; padding: 15px; margin-bottom: 15px;">
                    <h4 style="color: var(--primary-color); margin-bottom: 5px;">📅 ${escapeHtml(consulta.fecha || 'Fecha no registrada')}</h4>
                    <p style="font-size: 0.9em; color: #4a5568; margin-bottom: 10px; background: #edf2f7; padding: 4px 8px; border-radius: 4px; display: inline-block;">
                        ⚖️ ${escapeHtml(consulta.peso)}kg | 🌡️ ${escapeHtml(consulta.temperatura)}°C
                    </p>
                    <p style="margin: 4px 0;"><strong>Motivo:</strong> ${escapeHtml(consulta.motivo)}</p>
                    <p style="margin: 4px 0;"><strong>Diagnóstico:</strong> ${escapeHtml(consulta.diagnostico)}</p>
                    <p style="margin: 4px 0;"><strong>Tratamiento:</strong> ${escapeHtml(consulta.tratamiento)}</p>
                </div>
            `;
        });

        contenedor.innerHTML = html;
    } catch (error) {
        console.error('Error al cargar consultas:', error);
        contenedor.innerHTML = '<p style="color: #c53030; text-align: center; padding: 20px;">Error al cargar el historial de consultas.</p>';
    }
}

// --------------------------------------------------------------------------
// 3. VACUNAS
// --------------------------------------------------------------------------
async function cargarVacunas(id) {
    const tbody = document.getElementById('tablaVacunas');
    if (!tbody) return;

    try {
        const vacunas = await API.get(`vacunas/paciente/${id}`);

        if (vacunas.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#718096; padding:16px;">No hay vacunas registradas.</td></tr>';
            return;
        }

        tbody.innerHTML = '';
        vacunas.forEach(vacuna => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${escapeHtml(vacuna.fecha)}</td>
                <td><strong>${escapeHtml(vacuna.nombre)}</strong></td>
                <td>${escapeHtml(vacuna.notas || '--')}</td>
                <td>${escapeHtml(vacuna.proximaDosis || '--')}</td>
                <td>${estadoProximaDosis(vacuna.proximaDosis)}</td>
            `;
            tbody.appendChild(tr);
        });
    } catch (error) {
        console.error('Error al cargar vacunas:', error);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#c53030; padding:16px;">Error al cargar vacunas.</td></tr>';
    }
}

// --------------------------------------------------------------------------
// 4. DESPARASITANTES
// --------------------------------------------------------------------------
async function cargarDesparasitantes(id) {
    const tbody = document.getElementById('tablaDesparasitantes');
    if (!tbody) return;

    try {
        const desparasitantes = await API.get(`desparasitantes/paciente/${id}`);

        if (desparasitantes.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#718096; padding:16px;">No hay desparasitaciones registradas.</td></tr>';
            return;
        }

        tbody.innerHTML = '';
        desparasitantes.forEach(desparasitante => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${escapeHtml(desparasitante.fecha)}</td>
                <td><strong>${escapeHtml(desparasitante.nombre)}</strong></td>
                <td>--</td>
                <td>${escapeHtml(desparasitante.proximaDosis || '--')}</td>
                <td>${estadoProximaDosis(desparasitante.proximaDosis)}</td>
            `;
            tbody.appendChild(tr);
        });
    } catch (error) {
        console.error('Error al cargar desparasitantes:', error);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#c53030; padding:16px;">Error al cargar desparasitaciones.</td></tr>';
    }
}

function estadoProximaDosis(proximaDosis) {
    if (!proximaDosis) {
        return '<span class="badge" style="background:#e2e8f0; color:#4a5568; padding:4px 8px; border-radius:4px;">Aplicada</span>';
    }

    const hoy = new Date().toLocaleDateString('en-CA');
    if (proximaDosis < hoy) {
        return '<span class="badge" style="background:#fed7d7; color:#c53030; padding:4px 8px; border-radius:4px;">Vencida</span>';
    }
    return '<span class="badge" style="background:#c6f6d5; color:#2f855a; padding:4px 8px; border-radius:4px;">Programada</span>';
}

// --------------------------------------------------------------------------
// 5. MODAL PARA REGISTRAR VACUNA / DESPARASITANTE
// --------------------------------------------------------------------------
window.abrirModalAplicacion = function(tipo) {
    const esVacuna = tipo === 'Vacuna';
    const titulo = document.getElementById('modalTituloAplicacion');
    const inputTipo = document.getElementById('aplicacionTipo');
    const form = document.getElementById('formAplicacion');
    const fecha = document.getElementById('aplicacionFecha');

    if (titulo) titulo.textContent = esVacuna ? '💉 Registrar Vacuna' : '🐛 Registrar Desparasitante';
    if (inputTipo) inputTipo.value = tipo;
    if (form) form.reset();
    if (inputTipo) inputTipo.value = tipo;
    if (fecha) fecha.value = new Date().toLocaleDateString('en-CA');

    const modal = document.getElementById('modalAplicacion');
    if (modal) modal.style.display = 'flex';
};

window.cerrarModalAplicacion = function() {
    const modal = document.getElementById('modalAplicacion');
    if (modal) modal.style.display = 'none';
    const form = document.getElementById('formAplicacion');
    if (form) form.reset();
};

window.guardarAplicacion = async function(event) {
    event.preventDefault();

    if (!idPacienteActual) {
        if (typeof showToast === 'function') showToast('No hay un paciente seleccionado', 'error');
        return;
    }

    const tipo = document.getElementById('aplicacionTipo').value;
    const nombre = document.getElementById('aplicacionNombre').value.trim();
    const fecha = document.getElementById('aplicacionFecha').value;
    const proximaDosis = document.getElementById('aplicacionProxima').value || null;
    const notas = document.getElementById('aplicacionNotas').value.trim();

    if (!tipo || !nombre || !fecha) {
        if (typeof showToast === 'function') showToast('Completa el nombre y la fecha de aplicación', 'warning');
        return;
    }

    const payload = {
        idPaciente: Number(idPacienteActual),
        nombre: nombre,
        fecha: fecha,
        proximaDosis: proximaDosis,
        notas: notas
    };

    const endpoint = tipo === 'Vacuna' ? 'vacunas' : 'desparasitantes';

    try {
        await API.post(endpoint, payload);
        cerrarModalAplicacion();

        if (tipo === 'Vacuna') {
            await cargarVacunas(idPacienteActual);
            switchHistorialTab('vacunas');
        } else {
            await cargarDesparasitantes(idPacienteActual);
            switchHistorialTab('desparasitacion');
        }

        if (typeof showToast === 'function') showToast(`${tipo} registrada correctamente`, 'success');
    } catch (error) {
        console.error('Error al guardar aplicación:', error);
        if (typeof showToast === 'function') showToast(error.message || 'Error al guardar el registro', 'error');
    }
};

// --------------------------------------------------------------------------
// 6. CONTROL DE PESTAÑAS
// --------------------------------------------------------------------------
window.switchHistorialTab = function(tabId) {
    const contenidos = document.querySelectorAll('.tab-content');
    contenidos.forEach(seccion => {
        seccion.classList.remove('active');
        seccion.style.display = 'none';
    });

    const botones = document.querySelectorAll('.tab-navigation .tab-btn');
    botones.forEach(btn => btn.classList.remove('active'));

    const seccionSeleccionada = document.getElementById(`tab-${tabId}`);
    if (seccionSeleccionada) {
        seccionSeleccionada.classList.add('active');
        seccionSeleccionada.style.display = 'block';
    }

    const botonPresionado = document.querySelector(`button[onclick="switchHistorialTab('${tabId}')"]`);
    if (botonPresionado) {
        botonPresionado.classList.add('active');
    }
};
