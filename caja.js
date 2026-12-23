// ==========================================================================
// CAJA Y VENTAS - Turnos, movimientos de efectivo y cortes de caja
// ==========================================================================

const CAJA_CORTES_POR_PAGINA = 20;
const CAJA_REFRESCO_MS = 15000;

let cajaActual = null;
let cajaPeticionEnCurso = false;
let cortesPagina = 0;
let cortesPeticionEnCurso = false;
let configuracionCaja = {
    nombreClinica: 'Clínica Veterinaria VetSys',
    direccion: '',
    telefono: ''
};

document.addEventListener('DOMContentLoaded', async () => {
    inicializarEventosCaja();
    inicializarPestanasCaja();
    await cargarConfiguracionCaja();
    await cargarEstadoCaja();
    iniciarActualizacionAutomatica();
});

// --------------------------------------------------------------------------
// UTILIDADES DE FORMATO Y AVISOS
// --------------------------------------------------------------------------
function formatearMoneda(valor) {
    const numero = Number(valor);
    if (!Number.isFinite(numero)) return '$0.00';
    const signo = numero < 0 ? '-' : '';
    return `${signo}$${Math.abs(numero).toLocaleString('es-MX', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    })}`;
}

function formatearFechaHora(valor) {
    if (!valor) return '-';
    const fecha = new Date(valor);
    if (Number.isNaN(fecha.getTime())) return String(valor);
    return fecha.toLocaleString('es-MX', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
    });
}

function mostrarToastCaja(mensaje, tipo = 'success') {
    if (typeof showToast === 'function') {
        showToast(mensaje, tipo);
    }
}

function escaparCaja(valor) {
    return escapeHtml(valor === null || valor === undefined ? '' : String(valor));
}

// --------------------------------------------------------------------------
// CONFIGURACIÓN PARA EL TICKET DE CORTE
// --------------------------------------------------------------------------
async function cargarConfiguracionCaja() {
    try {
        const config = await API.get('configuracion');
        if (config) {
            configuracionCaja = {
                nombreClinica: config.nombreClinica || 'Clínica Veterinaria VetSys',
                direccion: config.direccion || '',
                telefono: config.telefono || ''
            };
        }
    } catch (error) {
        console.warn('No se pudo cargar la configuración de la clínica para el ticket.', error);
    }
    actualizarEncabezadoTicket();
}

function actualizarEncabezadoTicket() {
    const clinica = document.getElementById('ticketCorteClinica');
    const direccion = document.getElementById('ticketCorteDireccion');
    const telefono = document.getElementById('ticketCorteTelefono');

    if (clinica) clinica.textContent = configuracionCaja.nombreClinica;
    if (direccion) direccion.textContent = configuracionCaja.direccion || '';
    if (telefono) telefono.textContent = configuracionCaja.telefono
        ? `Tel: ${configuracionCaja.telefono}`
        : '';
}

// --------------------------------------------------------------------------
// EVENTOS
// --------------------------------------------------------------------------
function inicializarEventosCaja() {
    document.getElementById('formAbrirCaja')?.addEventListener('submit', abrirCaja);
    document.getElementById('formMovimientoCaja')?.addEventListener('submit', registrarMovimientoCaja);
    document.getElementById('formCerrarCaja')?.addEventListener('submit', cerrarCaja);

    document.getElementById('btnAbrirCierre')?.addEventListener('click', abrirModalCierre);
    document.getElementById('btnCerrarModalCierre')?.addEventListener('click', cerrarModalCierre);
    document.getElementById('btnCancelarCierre')?.addEventListener('click', cerrarModalCierre);
    document.getElementById('efectivoContado')?.addEventListener('input', actualizarDiferenciaEstimada);

    document.getElementById('btnImprimirCorte')?.addEventListener('click', imprimirCorte);
    document.getElementById('btnCerrarTicketCorte')?.addEventListener('click', cerrarModalTicket);

    document.getElementById('formFiltroCortes')?.addEventListener('submit', filtrarCortes);
    document.getElementById('btnLimpiarCortes')?.addEventListener('click', limpiarFiltrosCortes);
    document.getElementById('btnCortesAnterior')?.addEventListener('click', () => {
        if (cortesPagina > 0) cargarCortes(cortesPagina - 1);
    });
    document.getElementById('btnCortesSiguiente')?.addEventListener('click', () => {
        cargarCortes(cortesPagina + 1);
    });

    document.getElementById('modalCierreCaja')?.addEventListener('click', (event) => {
        if (event.target === event.currentTarget) cerrarModalCierre();
    });
    document.getElementById('modalCorteTicket')?.addEventListener('click', (event) => {
        if (event.target === event.currentTarget) cerrarModalTicket();
    });

    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        if (document.getElementById('modalCorteTicket')?.classList.contains('active')) {
            cerrarModalTicket();
        } else if (document.getElementById('modalCierreCaja')?.classList.contains('active')) {
            cerrarModalCierre();
        }
    });
}

function inicializarPestanasCaja() {
    const botones = Array.from(document.querySelectorAll('.caja-tabs [role="tab"]'));
    if (botones.length === 0) return;

    const activarPestana = (boton, enfocar = false) => {
        botones.forEach((candidato) => {
            const activo = candidato === boton;
            candidato.classList.toggle('active', activo);
            candidato.setAttribute('aria-selected', activo ? 'true' : 'false');
            candidato.tabIndex = activo ? 0 : -1;
            const panel = document.getElementById(candidato.getAttribute('aria-controls'));
            if (panel) panel.hidden = !activo;
        });

        if (enfocar) boton.focus();
        if (boton.dataset.tab === 'cortes') {
            cargarCortes(0);
        }
    };

    botones.forEach((boton, indice) => {
        boton.addEventListener('click', () => activarPestana(boton));
        boton.addEventListener('keydown', (event) => {
            let destino = null;
            if (event.key === 'ArrowRight') destino = botones[(indice + 1) % botones.length];
            if (event.key === 'ArrowLeft') destino = botones[(indice - 1 + botones.length) % botones.length];
            if (event.key === 'Home') destino = botones[0];
            if (event.key === 'End') destino = botones[botones.length - 1];
            if (destino) {
                event.preventDefault();
                activarPestana(destino, true);
            }
        });
    });
}

function iniciarActualizacionAutomatica() {
    window.setInterval(() => {
        if (document.visibilityState !== 'visible') return;
        const panelTurno = document.getElementById('panelTurno');
        if (panelTurno && !panelTurno.hidden) {
            cargarEstadoCaja({ silencioso: true });
        }
    }, CAJA_REFRESCO_MS);

    window.addEventListener('focus', () => {
        const panelTurno = document.getElementById('panelTurno');
        if (panelTurno && !panelTurno.hidden) {
            cargarEstadoCaja({ silencioso: true });
        }
    });
}

// --------------------------------------------------------------------------
// ESTADO DEL TURNO ACTUAL
// --------------------------------------------------------------------------
async function cargarEstadoCaja({ silencioso = false } = {}) {
    if (cajaPeticionEnCurso) return;
    cajaPeticionEnCurso = true;

    const cargando = document.getElementById('cajaCargando');
    const errorCaja = document.getElementById('cajaError');
    if (!silencioso) {
        if (cargando) cargando.hidden = false;
        if (errorCaja) errorCaja.hidden = true;
    }

    try {
        const data = await API.get('caja/actual');
        if (!data) return;

        if (errorCaja) errorCaja.hidden = true;
        if (data.abierta) {
            cajaActual = data;
            renderCajaAbierta(data);
        } else {
            cajaActual = null;
            renderCajaCerrada();
        }
    } catch (error) {
        if (errorCaja) {
            errorCaja.textContent = error.message || 'No se pudo cargar el estado de caja.';
            errorCaja.hidden = false;
        }
        console.error('Error al cargar el estado de caja:', error);
    } finally {
        if (cargando) cargando.hidden = true;
        cajaPeticionEnCurso = false;
    }
}

function actualizarBadgeGlobal(abierta) {
    const badge = document.getElementById('cajaEstadoGlobal');
    if (!badge) return;
    badge.textContent = abierta ? 'Caja abierta' : 'Caja cerrada';
    badge.classList.toggle('caja-badge-abierta', abierta);
    badge.classList.toggle('caja-badge-cerrada', !abierta);
}

function renderCajaCerrada() {
    actualizarBadgeGlobal(false);
    const cerrada = document.getElementById('cajaCerrada');
    const abierta = document.getElementById('cajaAbierta');
    if (cerrada) cerrada.hidden = false;
    if (abierta) abierta.hidden = true;

    const modalCierre = document.getElementById('modalCierreCaja');
    if (modalCierre?.classList.contains('active')) {
        cerrarModalCierre();
    }
}

function renderCajaAbierta(data) {
    actualizarBadgeGlobal(true);
    const cerrada = document.getElementById('cajaCerrada');
    const abierta = document.getElementById('cajaAbierta');
    if (cerrada) cerrada.hidden = true;
    if (abierta) abierta.hidden = false;

    const turnoId = document.getElementById('cajaTurnoId');
    const usuarioApertura = document.getElementById('cajaUsuarioApertura');
    const fechaApertura = document.getElementById('cajaFechaApertura');
    if (turnoId) turnoId.textContent = `Turno #${data.id ?? '-'}`;
    if (usuarioApertura) usuarioApertura.textContent = data.usuario_apertura_nombre || '-';
    if (fechaApertura) fechaApertura.textContent = formatearFechaHora(data.fecha_apertura);

    const valores = {
        resumenFondoInicial: data.fondo_inicial,
        resumenEfectivoEsperado: data.efectivo_esperado,
        resumenVentasEfectivo: data.total_ventas_efectivo,
        resumenVentasTarjeta: data.total_ventas_tarjeta,
        resumenVentasOtros: data.total_ventas_otros,
        resumenEntradas: data.total_entradas,
        resumenSalidas: data.total_salidas
    };
    Object.entries(valores).forEach(([id, valor]) => {
        const elemento = document.getElementById(id);
        if (elemento) elemento.textContent = formatearMoneda(valor);
    });

    renderMovimientos(data.movimientos || []);

    const modalCierre = document.getElementById('modalCierreCaja');
    if (modalCierre?.classList.contains('active')) {
        actualizarResumenCierre(data);
    }
}

function renderMovimientos(movimientos) {
    const tbody = document.getElementById('tablaMovimientos');
    const vacio = document.getElementById('movimientosVacio');
    if (!tbody) return;

    if (!Array.isArray(movimientos) || movimientos.length === 0) {
        tbody.innerHTML = '';
        if (vacio) vacio.hidden = false;
        return;
    }

    if (vacio) vacio.hidden = true;
    tbody.innerHTML = movimientos.map((movimiento) => {
        const esEntrada = String(movimiento.tipo || '').toUpperCase() === 'ENTRADA';
        const claseBadge = esEntrada ? 'caja-mov-entrada' : 'caja-mov-salida';
        const etiqueta = esEntrada ? 'Entrada' : 'Salida';
        return `
            <tr>
                <td>${escaparCaja(formatearFechaHora(movimiento.fecha_hora))}</td>
                <td><span class="caja-mov-badge ${claseBadge}">${etiqueta}</span></td>
                <td>${escaparCaja(movimiento.concepto)}</td>
                <td>${escaparCaja(movimiento.usuario_nombre)}</td>
                <td class="caja-columna-numero">${formatearMoneda(movimiento.monto)}</td>
            </tr>
        `;
    }).join('');
}

// --------------------------------------------------------------------------
// APERTURA DE CAJA
// --------------------------------------------------------------------------
async function abrirCaja(event) {
    event.preventDefault();
    const errorAbrir = document.getElementById('errorAbrirCaja');
    const inputFondo = document.getElementById('fondoInicial');
    const boton = document.getElementById('btnAbrirCaja');
    if (errorAbrir) errorAbrir.textContent = '';

    const valor = (inputFondo?.value || '').trim();
    const fondoInicial = Number(valor);
    if (valor === '' || !Number.isFinite(fondoInicial) || fondoInicial < 0) {
        if (errorAbrir) errorAbrir.textContent = 'Ingresa un fondo inicial válido (mayor o igual a 0.00).';
        return;
    }

    if (boton) boton.disabled = true;
    try {
        const data = await API.post('caja/abrir', { fondo_inicial: fondoInicial });
        if (data && data.abierta) {
            cajaActual = data;
            renderCajaAbierta(data);
            mostrarToastCaja('Turno de caja abierto correctamente.', 'success');
            if (inputFondo) inputFondo.value = '0.00';
        } else {
            await cargarEstadoCaja({ silencioso: true });
        }
    } catch (error) {
        if (errorAbrir) {
            errorAbrir.textContent = error.message || 'No se pudo abrir el turno de caja.';
        }
        mostrarToastCaja(error.message || 'No se pudo abrir el turno de caja.', 'error');
        await cargarEstadoCaja({ silencioso: true });
    } finally {
        if (boton) boton.disabled = false;
    }
}

// --------------------------------------------------------------------------
// MOVIMIENTOS DE EFECTIVO
// --------------------------------------------------------------------------
async function registrarMovimientoCaja(event) {
    event.preventDefault();
    const errorMovimiento = document.getElementById('errorMovimiento');
    const selectTipo = document.getElementById('movimientoTipo');
    const inputMonto = document.getElementById('movimientoMonto');
    const inputConcepto = document.getElementById('movimientoConcepto');
    const boton = document.getElementById('btnRegistrarMovimiento');
    if (errorMovimiento) errorMovimiento.textContent = '';

    const tipo = (selectTipo?.value || '').toUpperCase();
    const valorMonto = (inputMonto?.value || '').trim();
    const monto = Number(valorMonto);
    const concepto = (inputConcepto?.value || '').trim();

    if (!['ENTRADA', 'SALIDA'].includes(tipo)) {
        if (errorMovimiento) errorMovimiento.textContent = 'Selecciona un tipo de movimiento válido.';
        return;
    }
    if (valorMonto === '' || !Number.isFinite(monto) || monto <= 0) {
        if (errorMovimiento) errorMovimiento.textContent = 'El monto debe ser mayor a 0.00.';
        return;
    }
    if (!concepto) {
        if (errorMovimiento) errorMovimiento.textContent = 'El concepto es obligatorio.';
        return;
    }

    if (boton) boton.disabled = true;
    try {
        await API.post('caja/movimientos', { tipo, monto, concepto });
        mostrarToastCaja('Movimiento registrado correctamente.', 'success');
        if (inputMonto) inputMonto.value = '';
        if (inputConcepto) inputConcepto.value = '';
        await cargarEstadoCaja({ silencioso: true });
        if (inputMonto) inputMonto.focus();
    } catch (error) {
        if (errorMovimiento) {
            errorMovimiento.textContent = error.message || 'No se pudo registrar el movimiento.';
        }
        mostrarToastCaja(error.message || 'No se pudo registrar el movimiento.', 'error');
        await cargarEstadoCaja({ silencioso: true });
    } finally {
        if (boton) boton.disabled = false;
    }
}

// --------------------------------------------------------------------------
// CORTE / CIERRE DE CAJA
// --------------------------------------------------------------------------
function actualizarResumenCierre(data) {
    const valores = {
        cierreFondoInicial: data.fondo_inicial,
        cierreVentasEfectivo: data.total_ventas_efectivo,
        cierreVentasTarjeta: data.total_ventas_tarjeta,
        cierreVentasOtros: data.total_ventas_otros,
        cierreEntradas: data.total_entradas,
        cierreSalidas: data.total_salidas,
        cierreEfectivoEsperado: data.efectivo_esperado
    };
    Object.entries(valores).forEach(([id, valor]) => {
        const elemento = document.getElementById(id);
        if (elemento) elemento.textContent = formatearMoneda(valor);
    });
    actualizarDiferenciaEstimada();
}

function abrirModalCierre() {
    if (!cajaActual) return;
    const modal = document.getElementById('modalCierreCaja');
    if (!modal) return;

    actualizarResumenCierre(cajaActual);
    const inputContado = document.getElementById('efectivoContado');
    const observaciones = document.getElementById('observacionesCierre');
    const errorCierre = document.getElementById('errorCerrarCaja');
    if (inputContado) inputContado.value = '';
    if (observaciones) observaciones.value = '';
    if (errorCierre) errorCierre.textContent = '';

    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');
    actualizarDiferenciaEstimada();
    if (inputContado) inputContado.focus();
}

function cerrarModalCierre() {
    const modal = document.getElementById('modalCierreCaja');
    if (!modal) return;
    modal.classList.remove('active');
    modal.setAttribute('aria-hidden', 'true');
    const errorCierre = document.getElementById('errorCerrarCaja');
    if (errorCierre) errorCierre.textContent = '';
    document.getElementById('btnAbrirCierre')?.focus();
}

function actualizarDiferenciaEstimada() {
    const input = document.getElementById('efectivoContado');
    const etiqueta = document.getElementById('diferenciaEstimada');
    if (!etiqueta) return;

    if (!cajaActual || !input || input.value.trim() === '') {
        etiqueta.textContent = '—';
        etiqueta.className = '';
        return;
    }

    const contado = Number(input.value);
    if (!Number.isFinite(contado)) {
        etiqueta.textContent = '—';
        etiqueta.className = '';
        return;
    }

    const esperado = Number(cajaActual.efectivo_esperado) || 0;
    const diferencia = contado - esperado;
    etiqueta.textContent = formatearMoneda(diferencia);
    etiqueta.className = diferencia > 0
        ? 'caja-diferencia-positiva'
        : diferencia < 0
            ? 'caja-diferencia-negativa'
            : 'caja-diferencia-cero';
}

async function cerrarCaja(event) {
    event.preventDefault();
    const errorCierre = document.getElementById('errorCerrarCaja');
    const inputContado = document.getElementById('efectivoContado');
    const inputObservaciones = document.getElementById('observacionesCierre');
    const boton = document.getElementById('btnConfirmarCierre');
    if (errorCierre) errorCierre.textContent = '';

    const valorContado = (inputContado?.value || '').trim();
    const efectivoContado = Number(valorContado);
    if (valorContado === '' || !Number.isFinite(efectivoContado) || efectivoContado < 0) {
        if (errorCierre) errorCierre.textContent = 'Ingresa un efectivo contado válido (mayor o igual a 0.00).';
        return;
    }

    const observaciones = (inputObservaciones?.value || '').trim();
    if (boton) boton.disabled = true;
    try {
        const corte = await API.post('caja/cerrar', {
            efectivo_contado: efectivoContado,
            observaciones_cierre: observaciones
        });

        cerrarModalCierre();
        cajaActual = null;
        renderCajaCerrada();
        mostrarTicketCorte(corte);
        mostrarToastCaja('Corte de caja registrado correctamente.', 'success');

        await cargarEstadoCaja({ silencioso: true });
        const panelCortes = document.getElementById('panelCortes');
        if (panelCortes && !panelCortes.hidden) {
            await cargarCortes(0);
        }
    } catch (error) {
        if (errorCierre) {
            errorCierre.textContent = error.message || 'No se pudo cerrar el turno de caja.';
        }
        mostrarToastCaja(error.message || 'No se pudo cerrar el turno de caja.', 'error');
        if ((error.message || '').toLowerCase().includes('no hay un turno de caja abierto')) {
            cerrarModalCierre();
            await cargarEstadoCaja({ silencioso: true });
        }
    } finally {
        if (boton) boton.disabled = false;
    }
}

// --------------------------------------------------------------------------
// TICKET DE CORTE
// --------------------------------------------------------------------------
function claseDiferenciaTicket(diferencia) {
    const numero = Number(diferencia) || 0;
    if (numero > 0) return 'ticket-diferencia-positiva';
    if (numero < 0) return 'ticket-diferencia-negativa';
    return '';
}

function mostrarTicketCorte(corte) {
    const modal = document.getElementById('modalCorteTicket');
    const contenido = document.getElementById('ticketCorteContenido');
    if (!modal || !contenido || !corte) return;

    actualizarEncabezadoTicket();
    const movimientos = Array.isArray(corte.movimientos) ? corte.movimientos : [];
    const claseDiferencia = claseDiferenciaTicket(corte.diferencia);

    let html = `
        <div class="ticket-fila"><span>Turno:</span><span class="ticket-valor">#${escaparCaja(corte.id)}</span></div>
        <div class="ticket-fila"><span>Apertura:</span><span class="ticket-valor">${escaparCaja(formatearFechaHora(corte.fecha_apertura))}</span></div>
        <div class="ticket-fila"><span>Cierre:</span><span class="ticket-valor">${escaparCaja(formatearFechaHora(corte.fecha_cierre))}</span></div>
        <div class="ticket-fila"><span>Abrió:</span><span class="ticket-valor">${escaparCaja(corte.usuario_apertura_nombre || '-')}</span></div>
        <div class="ticket-fila"><span>Cerró:</span><span class="ticket-valor">${escaparCaja(corte.usuario_cierre_nombre || '-')}</span></div>
        <div class="ticket-fila ticket-total"><span>Fondo inicial</span><span class="ticket-valor">${formatearMoneda(corte.fondo_inicial)}</span></div>
        <div class="ticket-fila"><span>Ventas efectivo</span><span class="ticket-valor">${formatearMoneda(corte.total_ventas_efectivo)}</span></div>
        <div class="ticket-fila"><span>Ventas tarjeta</span><span class="ticket-valor">${formatearMoneda(corte.total_ventas_tarjeta)}</span></div>
        <div class="ticket-fila"><span>Ventas otros</span><span class="ticket-valor">${formatearMoneda(corte.total_ventas_otros)}</span></div>
        <div class="ticket-fila"><span>Entradas</span><span class="ticket-valor">${formatearMoneda(corte.total_entradas)}</span></div>
        <div class="ticket-fila"><span>Salidas</span><span class="ticket-valor">${formatearMoneda(corte.total_salidas)}</span></div>
        <div class="ticket-fila ticket-total"><span>Efectivo esperado</span><span class="ticket-valor">${formatearMoneda(corte.efectivo_esperado)}</span></div>
        <div class="ticket-fila"><span>Efectivo contado</span><span class="ticket-valor">${formatearMoneda(corte.efectivo_contado)}</span></div>
        <div class="ticket-fila"><span>Diferencia</span><span class="ticket-valor ${claseDiferencia}">${formatearMoneda(corte.diferencia)}</span></div>
    `;

    if (movimientos.length > 0) {
        html += '<div class="ticket-seccion"><div class="ticket-seccion-titulo">Movimientos de efectivo</div>';
        movimientos.forEach((movimiento) => {
            const tipo = String(movimiento.tipo || '').toUpperCase() === 'ENTRADA' ? 'Entrada' : 'Salida';
            html += `
                <div class="ticket-fila">
                    <span>${escaparCaja(tipo)} · ${escaparCaja(movimiento.concepto)}</span>
                    <span class="ticket-valor">${formatearMoneda(movimiento.monto)}</span>
                </div>
            `;
        });
        html += '</div>';
    }

    if (corte.observaciones_cierre) {
        html += `<div class="ticket-nota"><strong>Observaciones:</strong> ${escaparCaja(corte.observaciones_cierre)}</div>`;
    }
    html += '<div class="ticket-nota">Corte generado por VetSys</div>';

    contenido.innerHTML = html;
    modal.classList.add('active');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('corte-ticket-visible');
    document.getElementById('btnImprimirCorte')?.focus();
}

function cerrarModalTicket() {
    const modal = document.getElementById('modalCorteTicket');
    if (!modal) return;
    modal.classList.remove('active');
    modal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('corte-ticket-visible');
}

function imprimirCorte() {
    window.print();
}

// --------------------------------------------------------------------------
// CORTES ANTERIORES
// --------------------------------------------------------------------------
async function cargarCortes(pagina = 0) {
    if (cortesPeticionEnCurso) return;
    cortesPeticionEnCurso = true;
    cortesPagina = Math.max(0, Number(pagina) || 0);

    const errorCortes = document.getElementById('errorCortes');
    const tbody = document.getElementById('tablaCortes');
    const vacio = document.getElementById('cortesVacio');
    const paginacion = document.getElementById('paginacionCortes');
    if (errorCortes) errorCortes.textContent = '';

    const fechaInicio = (document.getElementById('corteFechaInicio')?.value || '').trim();
    const fechaFin = (document.getElementById('corteFechaFin')?.value || '').trim();
    if (fechaInicio && fechaFin && fechaInicio > fechaFin) {
        if (errorCortes) errorCortes.textContent = 'La fecha inicial no puede ser mayor que la fecha final.';
        cortesPeticionEnCurso = false;
        return;
    }

    const parametros = new URLSearchParams();
    parametros.set('skip', String(cortesPagina * CAJA_CORTES_POR_PAGINA));
    parametros.set('limit', String(CAJA_CORTES_POR_PAGINA));
    if (fechaInicio) parametros.set('fecha_inicio', fechaInicio);
    if (fechaFin) parametros.set('fecha_fin', fechaFin);

    try {
        const cortes = await API.get(`caja/historial?${parametros.toString()}`);
        const lista = Array.isArray(cortes) ? cortes : [];
        if (tbody) tbody.innerHTML = '';

        if (lista.length === 0) {
            if (vacio) vacio.hidden = false;
        } else {
            if (vacio) vacio.hidden = true;
            if (tbody) {
                tbody.innerHTML = lista.map((corte) => {
                    const diferencia = Number(corte.diferencia) || 0;
                    const claseDiferencia = diferencia > 0
                        ? 'caja-diferencia-positiva'
                        : diferencia < 0
                            ? 'caja-diferencia-negativa'
                            : 'caja-diferencia-cero';
                    return `
                        <tr>
                            <td>#${escaparCaja(corte.id)}</td>
                            <td>${escaparCaja(formatearFechaHora(corte.fecha_apertura))}</td>
                            <td>${escaparCaja(formatearFechaHora(corte.fecha_cierre))}</td>
                            <td>${escaparCaja(corte.usuario_apertura_nombre || '-')}</td>
                            <td>${escaparCaja(corte.usuario_cierre_nombre || '-')}</td>
                            <td class="caja-columna-numero">${formatearMoneda(corte.fondo_inicial)}</td>
                            <td class="caja-columna-numero">${formatearMoneda(corte.efectivo_esperado)}</td>
                            <td class="caja-columna-numero">${formatearMoneda(corte.efectivo_contado)}</td>
                            <td class="caja-columna-numero ${claseDiferencia}">${formatearMoneda(corte.diferencia)}</td>
                        </tr>
                    `;
                }).join('');
            }
        }

        const hayPaginaSiguiente = lista.length === CAJA_CORTES_POR_PAGINA;
        const btnAnterior = document.getElementById('btnCortesAnterior');
        const btnSiguiente = document.getElementById('btnCortesSiguiente');
        const infoPagina = document.getElementById('paginaCortesInfo');
        if (btnAnterior) btnAnterior.disabled = cortesPagina === 0;
        if (btnSiguiente) btnSiguiente.disabled = !hayPaginaSiguiente;
        if (infoPagina) infoPagina.textContent = `Página ${cortesPagina + 1}`;
        if (paginacion) {
            paginacion.hidden = lista.length === 0 && cortesPagina === 0;
        }
    } catch (error) {
        if (errorCortes) {
            errorCortes.textContent = error.message || 'No se pudieron cargar los cortes anteriores.';
        }
        console.error('Error al cargar cortes anteriores:', error);
    } finally {
        cortesPeticionEnCurso = false;
    }
}

function filtrarCortes(event) {
    event.preventDefault();
    cargarCortes(0);
}

function limpiarFiltrosCortes() {
    const fechaInicio = document.getElementById('corteFechaInicio');
    const fechaFin = document.getElementById('corteFechaFin');
    if (fechaInicio) fechaInicio.value = '';
    if (fechaFin) fechaFin.value = '';
    cargarCortes(0);
}
