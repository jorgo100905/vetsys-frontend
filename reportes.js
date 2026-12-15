// ==========================================================================
// MÓDULO DE REPORTES Y ESTADÍSTICAS - Conectado a SQLite via FastAPI
// ==========================================================================

let chartMetodosPago = null;
let chartCategorias = null;
let cargandoReportes = false;

document.addEventListener('DOMContentLoaded', () => {
    const btnAplicar = document.getElementById('btnAplicarFiltro');
    const btnLimpiar = document.getElementById('btnLimpiarFiltro');
    const btnExportar = document.getElementById('btnExportarReporte');
    const fechaInicio = document.getElementById('fechaInicio');
    const fechaFin = document.getElementById('fechaFin');

    if (btnAplicar) btnAplicar.addEventListener('click', aplicarFiltro);
    if (btnLimpiar) btnLimpiar.addEventListener('click', limpiarFiltro);
    if (btnExportar) btnExportar.addEventListener('click', exportarReporte);
    [fechaInicio, fechaFin].forEach((input) => {
        if (!input) return;
        input.addEventListener('keydown', (evento) => {
            if (evento.key === 'Enter') {
                evento.preventDefault();
                aplicarFiltro();
            }
        });
    });

    cargarDatosReportes();
});

function construirConsulta(fechaInicio = '', fechaFin = '') {
    const parametros = new URLSearchParams();
    if (fechaInicio) parametros.set('fecha_inicio', fechaInicio);
    if (fechaFin) parametros.set('fecha_fin', fechaFin);
    const consulta = parametros.toString();
    return consulta ? `reportes/resumen?${consulta}` : 'reportes/resumen';
}

async function cargarDatosReportes(fechaInicio = '', fechaFin = '') {
    if (cargandoReportes) return;
    cargandoReportes = true;
    try {
        const datos = await API.get(construirConsulta(fechaInicio, fechaFin));
        calcularKPIs(datos);
        renderGraficoMetodosPago(datos.metodosPago || {});
        renderGraficoCategorias(datos.categorias || {});
        actualizarEstadoFiltro(datos);
    } catch (error) {
        console.error('Error al cargar datos de reportes:', error);
        if (typeof showToast === 'function') {
            showToast('Error al obtener los datos financieros', 'error');
        }
    } finally {
        cargandoReportes = false;
    }
}

function obtenerRangoFechas() {
    const fechaInicio = document.getElementById('fechaInicio')?.value || '';
    const fechaFin = document.getElementById('fechaFin')?.value || '';

    if (fechaInicio && fechaFin && fechaInicio > fechaFin) {
        if (typeof showToast === 'function') {
            showToast('La fecha inicial no puede ser mayor que la fecha final', 'warning');
        }
        return null;
    }
    return { fechaInicio, fechaFin };
}

function aplicarFiltro() {
    const rango = obtenerRangoFechas();
    if (!rango) return;
    cargarDatosReportes(rango.fechaInicio, rango.fechaFin);
}

function limpiarFiltro() {
    const inicio = document.getElementById('fechaInicio');
    const fin = document.getElementById('fechaFin');
    if (inicio) inicio.value = '';
    if (fin) fin.value = '';
    cargarDatosReportes();
}

function cabecerasAutenticadas() {
    const token = obtenerToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
}

function irALogin() {
    localStorage.removeItem('vetsys_usuario');
    localStorage.removeItem('vetsys_token');
    window.location.href = 'login.html?v=20261210-fase2';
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

async function exportarReporte() {
    const rango = obtenerRangoFechas();
    if (!rango) return;

    const boton = document.getElementById('btnExportarReporte');
    if (boton) {
        boton.disabled = true;
        boton.classList.add('btn-loading');
    }

    const parametros = new URLSearchParams();
    if (rango.fechaInicio) parametros.set('fecha_inicio', rango.fechaInicio);
    if (rango.fechaFin) parametros.set('fecha_fin', rango.fechaFin);
    const consulta = parametros.toString();
    const endpoint = consulta ? `reportes/exportar?${consulta}` : 'reportes/exportar';

    try {
        const respuesta = await fetch(`${API_BASE_URL}/${endpoint}`, {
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

        const nombre = obtenerNombreDescarga(respuesta, 'reporte-financiero.csv');
        descargarBlob(blob, nombre);
        if (typeof showToast === 'function') {
            showToast('Reporte financiero exportado correctamente', 'success');
        }
    } catch (error) {
        console.error('Error al exportar el reporte:', error);
        if (typeof showToast === 'function') {
            showToast(error.message || 'No se pudo exportar el reporte', 'error');
        }
    } finally {
        if (boton) {
            boton.disabled = false;
            boton.classList.remove('btn-loading');
        }
    }
}

function formatearFecha(fecha) {
    if (!fecha) return '';
    const valor = new Date(`${fecha}T00:00:00`);
    if (Number.isNaN(valor.getTime())) return fecha;
    return valor.toLocaleDateString('es-MX', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
    });
}

function actualizarEstadoFiltro(datos) {
    const estado = document.getElementById('estadoFiltro');
    if (!estado) return;

    const inicio = datos.fechaInicio;
    const fin = datos.fechaFin;
    if (inicio && fin) {
        estado.textContent = `Mostrando ventas del ${formatearFecha(inicio)} al ${formatearFecha(fin)}.`;
    } else if (inicio) {
        estado.textContent = `Mostrando ventas desde el ${formatearFecha(inicio)}.`;
    } else if (fin) {
        estado.textContent = `Mostrando ventas hasta el ${formatearFecha(fin)}.`;
    } else {
        estado.textContent = 'Mostrando el historial completo de ventas.';
    }
}

// 1. CÁLCULO DE RESUMEN FINANCIERO
function calcularKPIs(datos) {
    const totalVentas = Number(datos.totalIngresos || 0);
    const numVentas = Number(datos.cantidadVentas || 0);
    const promedio = Number(datos.ticketPromedio || 0);

    document.getElementById('totalVentasAcumuladas').textContent = `$${totalVentas.toFixed(2)}`;
    document.getElementById('cantidadVentas').textContent = numVentas;
    document.getElementById('ticketPromedio').textContent = `$${promedio.toFixed(2)}`;
}

// 2. GRÁFICA DE MÉTODOS DE PAGO (Dona/Pie)
function renderGraficoMetodosPago(metodosPago) {
    const canvas = document.getElementById('chartMetodosPago');
    if (!canvas) return;
    if (typeof Chart === 'undefined') {
        if (typeof showToast === 'function') {
            showToast('No se cargó Chart.js local. Verifica libs/chart.umd.min.js.', 'warning');
        }
        return;
    }

    if (chartMetodosPago) chartMetodosPago.destroy();

    const entradas = Object.entries(metodosPago);
    const labels = entradas.length ? entradas.map(([metodo]) => metodo) : ['Sin ventas'];
    const valores = entradas.length ? entradas.map(([, total]) => total) : [1];
    const colores = entradas.length
        ? ['#3182ce', '#38a169', '#805ad5', '#dd6b20', '#e53e3e', '#319795', '#d53f8c']
        : ['#e2e8f0'];

    const ctx = canvas.getContext('2d');
    chartMetodosPago = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels,
            datasets: [{
                data: valores,
                backgroundColor: colores,
            }],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom' },
                tooltip: {
                    callbacks: {
                        label: (contexto) => {
                            if (!entradas.length) return 'Sin ventas en el periodo';
                            return `${contexto.label}: $${Number(contexto.raw || 0).toFixed(2)}`;
                        },
                    },
                },
            },
        },
    });
}

// 3. GRÁFICA DE PRODUCTOS POR CATEGORÍA (Barras)
function renderGraficoCategorias(categorias) {
    const canvas = document.getElementById('chartCategorias');
    if (!canvas) return;
    if (typeof Chart === 'undefined') return;

    if (chartCategorias) chartCategorias.destroy();

    const entradas = Object.entries(categorias);
    const labels = entradas.length ? entradas.map(([categoria]) => categoria) : ['Sin productos'];
    const valores = entradas.length ? entradas.map(([, cantidad]) => cantidad) : [0];

    const ctx = canvas.getContext('2d');
    chartCategorias = new Chart(ctx, {
        type: 'bar',
        data: {
            labels,
            datasets: [{
                label: 'Cantidad de productos',
                data: valores,
                backgroundColor: '#4299e1',
            }],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: { beginAtZero: true, ticks: { stepSize: 1 } },
            },
            plugins: {
                legend: { display: false },
            },
        },
    });
}
