// ==========================================================================
// DASHBOARD PRINCIPAL - Conectado a Python FastAPI y SQLite
// ==========================================================================

document.addEventListener('DOMContentLoaded', async () => {
    mostrarFechaHoy();
    mostrarNombreUsuario();
    await cargarMetricasDashboard();
});

// --------------------------------------------------------------------------
// 1. FECHA ACTUAL EN EL ENCABEZADO
// --------------------------------------------------------------------------
function mostrarFechaHoy() {
    const elFecha = document.getElementById('fechaActual');
    if (!elFecha) return;

    const opciones = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
    const hoyTexto = new Date().toLocaleDateString('es-MX', opciones);
    // Capitalizar primera letra
    elFecha.textContent = hoyTexto.charAt(0).toUpperCase() + hoyTexto.slice(1);
}

function mostrarNombreUsuario() {
    const elNombre = document.getElementById('bienvenidaUsuario');
    if (!elNombre) return;

    try {
        const usuario = JSON.parse(localStorage.getItem('vetsys_usuario') || '{}');
        if (usuario.nombre) {
            elNombre.textContent = `👋 Hola, ${usuario.nombre}`;
        }
    } catch {
        // Si el usuario local no es válido, auth.js se encarga de redirigir.
    }
}

function mostrarKpi(cardId, titleId, valueId, titulo, valor) {
    const card = document.getElementById(cardId);
    const title = document.getElementById(titleId);
    const value = document.getElementById(valueId);
    if (!card || !title || !value) return;

    title.textContent = titulo;
    value.textContent = valor;
    card.style.display = '';
}

function ocultarKpi(cardId) {
    const card = document.getElementById(cardId);
    if (card) card.style.display = 'none';
}

// --------------------------------------------------------------------------
// 2. CONSULTAR RESUMEN DEL SERVIDOR
// --------------------------------------------------------------------------
async function cargarMetricasDashboard() {
    try {
        const resumen = await API.get('dashboard/resumen');
        if (!resumen) return;

        // Ocultamos todo y mostramos solo lo que el rol tiene permitido.
        ['cardConsultas', 'cardIngresos', 'cardPacientes', 'cardStock'].forEach(ocultarKpi);

        if (resumen.consultasHoy !== undefined) {
            mostrarKpi('cardConsultas', 'kpiConsultasTitle', 'kpiConsultas', 'Consultas Hoy', resumen.consultasHoy);
        } else if (resumen.ventasHoy !== undefined) {
            mostrarKpi('cardConsultas', 'kpiConsultasTitle', 'kpiConsultas', 'Ventas de Hoy', resumen.ventasHoy);
        }

        if (resumen.ingresosHoy !== undefined) {
            mostrarKpi(
                'cardIngresos',
                'kpiIngresosTitle',
                'kpiIngresos',
                'Ingresos del Día',
                `$${Number(resumen.ingresosHoy).toFixed(2)}`
            );
        }

        if (resumen.pacientes !== undefined) {
            mostrarKpi('cardPacientes', 'kpiPacientesTitle', 'kpiPacientes', 'Pacientes Activos', resumen.pacientes);
        } else if (resumen.productos !== undefined) {
            mostrarKpi('cardPacientes', 'kpiPacientesTitle', 'kpiPacientes', 'Productos Registrados', resumen.productos);
        }

        if (resumen.stockCritico !== undefined) {
            mostrarKpi('cardStock', 'kpiStockTitle', 'kpiStock', 'Stock Crítico', resumen.stockCritico);
        } else if (resumen.hospitalizacionesActivas !== undefined) {
            mostrarKpi(
                'cardStock',
                'kpiStockTitle',
                'kpiStock',
                'Hospitalizados Activos',
                resumen.hospitalizacionesActivas
            );
        }

        if (Array.isArray(resumen.citasHoy)) {
            renderCitasDashboard(resumen.citasHoy);
        } else {
            const widgetCitas = document.getElementById('widgetCitas');
            if (widgetCitas) widgetCitas.style.display = 'none';
        }
    } catch (error) {
        console.error('Error al cargar métricas del dashboard:', error);
        if (typeof showToast === 'function') {
            showToast('Error al actualizar datos del dashboard', 'error');
        }
    }
}

// --------------------------------------------------------------------------
// 3. RENDERIZAR LISTA DE CITAS DE HOY
// --------------------------------------------------------------------------
function renderCitasDashboard(citasHoy) {
    const listaCitas = document.getElementById('listaCitas');
    if (!listaCitas) return;

    listaCitas.innerHTML = '';

    if (citasHoy.length === 0) {
        listaCitas.innerHTML = '<li class="empty-state" style="text-align: center; color: #718096; padding: 1rem;">No hay citas o actividades programadas para hoy 🐾</li>';
        return;
    }

    // Ordenar cronológicamente por hora
    citasHoy.sort((a, b) => a.hora.localeCompare(b.hora)).forEach(cita => {
        const li = document.createElement('li');
        li.style.cssText = 'display: flex; justify-content: space-between; align-items: center; padding: 0.75rem 0; border-bottom: 1px solid #edf2f7;';

        const badgeEstilos = obtenerEstiloBadge(cita.tipo);

        li.innerHTML = `
            <div style="display: flex; flex-direction: column;">
                <span style="font-weight: bold; color: #2d3748;">${escapeHtml(cita.paciente)}</span>
                <span style="font-size: 0.85rem; color: #718096;">${escapeHtml(cita.motivo || 'Sin detalle')}</span>
            </div>
            <div style="text-align: right;">
                <span style="font-size: 0.85rem; font-weight: bold; color: #3182ce; display: block;">${escapeHtml(cita.hora)} hrs</span>
                <span class="badge" style="background-color: ${badgeEstilos.bg}; color: ${badgeEstilos.color}; font-size: 0.75rem; padding: 2px 6px; border-radius: 4px;">${escapeHtml(cita.tipo)}</span>
            </div>
        `;

        listaCitas.appendChild(li);
    });
}

function obtenerEstiloBadge(tipo) {
    if (tipo === 'Consulta') return { bg: '#ebf8ff', color: '#2b6cb0' };
    if (tipo === 'Estetica') return { bg: '#faf5ff', color: '#6b46c1' };
    if (tipo === 'Cirugia') return { bg: '#fed7d7', color: '#c53030' };
    return { bg: '#e6fffa', color: '#2c7a7b' };
}
