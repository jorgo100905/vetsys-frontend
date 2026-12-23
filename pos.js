// ==========================================================================
// PUNTO DE VENTA (POS) - Conectado a Python FastAPI y SQLite
// ==========================================================================

let catalogoServidor = [];
let carrito = [];
let categoriaActual = 'TODOS';
let ivaPorcentaje = 16;
let cajaAbiertaPOS = false;
let cajaEstadoConocidoPOS = false;
let cajaPeticionEnCursoPOS = false;

document.addEventListener('DOMContentLoaded', async () => {
    inicializarEventosPOS();
    await Promise.all([
        cargarConfiguracionPOS(),
        cargarClientesSelect(),
        cargarEstadoCajaPOS()
    ]);
    await cargarCatalogoPOS();

    window.setInterval(() => {
        if (document.visibilityState === 'visible') {
            cargarEstadoCajaPOS({ silencioso: true });
        }
    }, 15000);
    window.addEventListener('focus', () => {
        cargarEstadoCajaPOS({ silencioso: true });
    });
});

function inicializarEventosPOS() {
    const buscador = document.getElementById('posSearchInput');
    buscador?.addEventListener('input', (e) => {
        filtrarCatalogo(e.target.value.toLowerCase());
    });

    document.querySelectorAll('.category-pills .pill').forEach((pill) => {
        pill.addEventListener('click', () => {
            filtrarCategoria(pill.dataset.categoria || 'TODOS', pill);
        });
    });

    document.getElementById('cartTableBody')?.addEventListener('click', (event) => {
        const boton = event.target.closest('button[data-accion-carrito]');
        if (!boton) return;
        const idProducto = Number(boton.dataset.id);
        const accion = boton.dataset.accionCarrito;
        if (!Number.isFinite(idProducto)) return;
        if (accion === 'restar') modificarCantidad(idProducto, -1);
        if (accion === 'sumar') modificarCantidad(idProducto, 1);
        if (accion === 'eliminar') modificarCantidad(idProducto, -Number(boton.dataset.cantidad || 1));
    });

    document.getElementById('metodoPago')?.addEventListener('change', toggleEfectivoInput);
    document.getElementById('inputPagaCon')?.addEventListener('input', calcularCambio);
    document.getElementById('btnProcesarVenta')?.addEventListener('click', procesarVenta);
    document.getElementById('btnImprimirTicket')?.addEventListener('click', () => window.print());
    document.getElementById('btnCerrarTicket')?.addEventListener('click', cerrarTicket);

    const modalTicket = document.getElementById('modalTicket');
    modalTicket?.addEventListener('click', (event) => {
        if (event.target === event.currentTarget) cerrarTicket();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && modalTicket?.classList.contains('active')) {
            cerrarTicket();
        }
    });

    toggleEfectivoInput();
}

function formatearMonedaPOS(valor) {
    const numero = Number(valor);
    return `$${(Number.isFinite(numero) ? numero : 0).toFixed(2)}`;
}

function mostrarToastPOS(mensaje, tipo = 'success') {
    if (typeof showToast === 'function') showToast(mensaje, tipo);
}

// --------------------------------------------------------------------------
// 0. CARGAR IMPUESTO CONFIGURADO EN EL SISTEMA
// --------------------------------------------------------------------------
async function cargarConfiguracionPOS() {
    try {
        const config = await API.get('configuracion');
        const iva = Number(config.impuestoIva);
        if (!Number.isNaN(iva) && iva >= 0) ivaPorcentaje = iva;

        const nombreTicket = document.getElementById('ticketClinicaNombre');
        const direccionTicket = document.getElementById('ticketClinicaDireccion');
        const telefonoTicket = document.getElementById('ticketClinicaTelefono');

        if (nombreTicket && config.nombreClinica) {
            nombreTicket.textContent = config.nombreClinica;
        }
        if (direccionTicket) {
            direccionTicket.textContent = config.direccion || '';
        }
        if (telefonoTicket) {
            telefonoTicket.textContent = config.telefono ? `Tel: ${config.telefono}` : '';
        }
    } catch (error) {
        console.warn('No se pudo cargar el IVA configurado; se usará 16% por defecto.', error);
    }

    const etiqueta = document.getElementById('lblIvaTitulo');
    if (etiqueta) etiqueta.textContent = `IVA (${ivaPorcentaje}%):`;
}

// --------------------------------------------------------------------------
// 1. ESTADO REAL DE LA CAJA
// --------------------------------------------------------------------------
async function cargarEstadoCajaPOS({ silencioso = false } = {}) {
    if (cajaPeticionEnCursoPOS) return;
    cajaPeticionEnCursoPOS = true;

    try {
        const data = await API.get('caja/actual');
        if (!data) return;
        actualizarEstadoCajaPOS(Boolean(data.abierta), data);
    } catch (error) {
        console.error('Error al consultar el estado de caja:', error);
        if (!cajaEstadoConocidoPOS) {
            actualizarEstadoCajaPOS(false, null);
        }
        if (!silencioso) {
            mostrarToastPOS('No se pudo verificar el estado de caja', 'warning');
        }
    } finally {
        cajaPeticionEnCursoPOS = false;
    }
}

function actualizarEstadoCajaPOS(abierta, datosCaja) {
    cajaAbiertaPOS = Boolean(abierta);
    cajaEstadoConocidoPOS = true;

    const badge = document.getElementById('posCajaEstado');
    if (badge) {
        badge.textContent = cajaAbiertaPOS ? '🟢 Abierta' : '🔴 Cerrada';
        badge.classList.toggle('badge-open', cajaAbiertaPOS);
        badge.classList.toggle('badge-closed', !cajaAbiertaPOS);
        badge.title = cajaAbiertaPOS && datosCaja?.id ? `Turno #${datosCaja.id}` : '';
    }

    const aviso = document.getElementById('posCajaCerradaAviso');
    if (aviso) aviso.hidden = cajaAbiertaPOS;

    const botonCobro = document.getElementById('btnProcesarVenta');
    if (botonCobro) botonCobro.disabled = !cajaAbiertaPOS;
}

// --------------------------------------------------------------------------
// 2. CARGAR CLIENTES REALES DE LA BASE DE DATOS
// --------------------------------------------------------------------------
async function cargarClientesSelect() {
    try {
        const clientes = await API.get('pos/clientes');
        const select = document.getElementById('clienteSelect');
        if (!select) return;

        select.innerHTML = '<option value="Público General">Cliente Mostrador (Público General)</option>';

        clientes.forEach(cli => {
            const option = document.createElement('option');
            option.value = `${cli.duenoNombre} (${cli.mascotaNombre})`;
            option.textContent = `${cli.duenoNombre} (Mascota: ${cli.mascotaNombre})`;
            select.appendChild(option);
        });
    } catch (error) {
        console.error('Error al cargar clientes:', error);
    }
}

// --------------------------------------------------------------------------
// 3. CARGAR PRODUCTOS DEL INVENTARIO REAL
// --------------------------------------------------------------------------
async function cargarCatalogoPOS() {
    try {
        catalogoServidor = await API.get('productos');
        filtrarCatalogo(document.getElementById('posSearchInput')?.value.toLowerCase() || '');
    } catch (error) {
        console.error('Error al cargar catálogo:', error);
        mostrarToastPOS('Error al cargar productos del servidor', 'error');
    }
}

function filtrarCategoria(cat, boton) {
    categoriaActual = cat;

    const pills = document.querySelectorAll('.category-pills .pill');
    pills.forEach(p => p.classList.remove('active'));

    if (boton) {
        boton.classList.add('active');
    } else {
        const botonPorTexto = Array.from(pills).find(p => (p.dataset.categoria || p.textContent).toUpperCase().includes(cat));
        if (botonPorTexto) botonPorTexto.classList.add('active');
    }

    const textoBuscador = document.getElementById('posSearchInput')?.value.toLowerCase() || '';
    filtrarCatalogo(textoBuscador);
}

function filtrarCatalogo(texto) {
    const filtrados = catalogoServidor.filter(prod => {
        const coincideTexto = prod.nombre.toLowerCase().includes(texto) || prod.codigo.toLowerCase().includes(texto);
        const coincideCat = (categoriaActual === 'TODOS') || (prod.categoria === categoriaActual);
        return coincideTexto && coincideCat;
    });

    renderCatalogo(filtrados);
}

function renderCatalogo(productos) {
    const grid = document.getElementById('productsGrid');
    if (!grid) return;
    grid.innerHTML = '';

    if (productos.length === 0) {
        grid.innerHTML = '<p class="producto-vacio">No se encontraron productos en esta categoría.</p>';
        return;
    }

    productos.forEach(prod => {
        const estaAgotado = prod.stock <= 0;
        const card = document.createElement('div');
        card.className = `card product-item-card${estaAgotado ? ' producto-agotado' : ''}`;
        card.innerHTML = `
            <h4 class="producto-nombre">${escapeHtml(prod.nombre)}</h4>
            <p class="producto-codigo">Cód: ${escapeHtml(prod.codigo)}</p>
            <p class="producto-precio">${formatearMonedaPOS(prod.precio)}</p>
            <span class="badge producto-stock-badge${estaAgotado ? ' producto-agotado-badge' : ''}">
                ${estaAgotado ? 'Agotado' : `Stock: ${escapeHtml(prod.stock)}`}
            </span>
        `;

        if (!estaAgotado) {
            card.addEventListener('click', () => agregarAlCarrito(prod));
        }

        grid.appendChild(card);
    });
}

// --------------------------------------------------------------------------
// 4. CARRITO DE COMPRAS Y CÁLCULOS
// --------------------------------------------------------------------------
function agregarAlCarrito(producto) {
    const itemExistente = carrito.find(item => item.id === producto.id);

    if (itemExistente) {
        if (itemExistente.cantidad >= producto.stock) {
            mostrarToastPOS('Stock máximo alcanzado', 'warning');
            return;
        }
        itemExistente.cantidad++;
    } else {
        carrito.push({ ...producto, cantidad: 1 });
    }
    renderCarrito();
}

function modificarCantidad(idProducto, cambio) {
    const index = carrito.findIndex(item => item.id === idProducto);
    if (index === -1) return;

    const prodOriginal = catalogoServidor.find(p => p.id === idProducto);

    carrito[index].cantidad += cambio;

    if (carrito[index].cantidad <= 0) {
        carrito.splice(index, 1);
    } else if (prodOriginal && carrito[index].cantidad > prodOriginal.stock) {
        carrito[index].cantidad--;
        mostrarToastPOS('Stock máximo alcanzado', 'warning');
    }

    renderCarrito();
}

function renderCarrito() {
    const tbody = document.getElementById('cartTableBody');
    if (!tbody) return;

    let totalGlobal = 0;

    tbody.innerHTML = carrito.map(item => {
        const subtotalItem = Number(item.precio) * Number(item.cantidad);
        totalGlobal += subtotalItem;
        const idSeguro = Number(item.id);
        const cantidadSegura = Number(item.cantidad);
        return `
            <tr>
                <td><strong>${escapeHtml(item.nombre)}</strong></td>
                <td>
                    <div class="cart-cantidad-controles">
                        <button type="button" class="btn btn-secondary cart-cantidad-btn" data-accion-carrito="restar" data-id="${idSeguro}" aria-label="Disminuir cantidad">-</button>
                        <span>${cantidadSegura}</span>
                        <button type="button" class="btn btn-secondary cart-cantidad-btn" data-accion-carrito="sumar" data-id="${idSeguro}" aria-label="Aumentar cantidad">+</button>
                    </div>
                </td>
                <td>${formatearMonedaPOS(item.precio)}</td>
                <td><strong>${formatearMonedaPOS(subtotalItem)}</strong></td>
                <td>
                    <button type="button" class="cart-eliminar-btn" data-accion-carrito="eliminar" data-id="${idSeguro}" data-cantidad="${cantidadSegura}" aria-label="Eliminar ${escapeHtml(item.nombre)}">🗑️</button>
                </td>
            </tr>
        `;
    }).join('');

    // Desglose de IVA según la configuración del sistema
    const factorIva = 1 + (ivaPorcentaje / 100);
    const subtotal = factorIva > 0 ? totalGlobal / factorIva : totalGlobal;
    const iva = totalGlobal - subtotal;

    const lblSubtotal = document.getElementById('lblSubtotal');
    const lblIva = document.getElementById('lblIva');
    const lblTotal = document.getElementById('lblTotal');
    if (lblSubtotal) lblSubtotal.textContent = formatearMonedaPOS(subtotal);
    if (lblIva) lblIva.textContent = formatearMonedaPOS(iva);
    if (lblTotal) lblTotal.textContent = formatearMonedaPOS(totalGlobal);

    calcularCambio();
}

// --------------------------------------------------------------------------
// 5. MÉTODOS DE PAGO Y CAMBIO
// --------------------------------------------------------------------------
function toggleEfectivoInput() {
    const metodo = document.getElementById('metodoPago')?.value;
    const groupPagaCon = document.getElementById('groupPagaCon');
    const groupCambio = document.getElementById('groupCambio');
    const esEfectivo = metodo === 'Efectivo';

    if (groupPagaCon) groupPagaCon.hidden = !esEfectivo;
    if (groupCambio) groupCambio.hidden = !esEfectivo;
}

function calcularCambio() {
    const total = parseFloat((document.getElementById('lblTotal')?.textContent || '0').replace('$', '')) || 0;
    const pagaCon = parseFloat(document.getElementById('inputPagaCon')?.value) || 0;
    const cambio = pagaCon - total;

    const lblCambio = document.getElementById('lblCambio');
    if (!lblCambio) return;

    if (cambio >= 0) {
        lblCambio.textContent = formatearMonedaPOS(cambio);
        lblCambio.classList.add('cambio-positivo');
        lblCambio.classList.remove('cambio-negativo');
    } else {
        lblCambio.textContent = 'Monto insuficiente';
        lblCambio.classList.add('cambio-negativo');
        lblCambio.classList.remove('cambio-positivo');
    }
}

// --------------------------------------------------------------------------
// 6. PROCESAR COBRO Y GUARDAR EN LA BD
// --------------------------------------------------------------------------
async function procesarVenta() {
    if (!cajaAbiertaPOS) {
        mostrarToastPOS('La caja está cerrada. Abre un turno de caja antes de cobrar.', 'warning');
        await cargarEstadoCajaPOS({ silencioso: true });
        return;
    }

    if (carrito.length === 0) {
        mostrarToastPOS('El carrito está vacío', 'warning');
        return;
    }

    const totalStr = (document.getElementById('lblTotal')?.textContent || '0').replace('$', '');
    const total = parseFloat(totalStr);
    const metodo = document.getElementById('metodoPago')?.value || 'Efectivo';
    const cliente = document.getElementById('clienteSelect')?.value || 'Público General';
    const pagaCon = parseFloat(document.getElementById('inputPagaCon')?.value) || 0;

    if (metodo === 'Efectivo' && pagaCon < total) {
        mostrarToastPOS('El efectivo entregado es menor al total', 'warning');
        return;
    }

    const nuevaVenta = {
        idCliente: cliente,
        metodoPago: metodo,
        totalCobrado: total, // Referencia visual; el servidor recalcula el total real
        fechaVenta: new Date().toISOString(), // El servidor también guarda su propia fecha
        productos: carrito.map(item => ({ id: item.id, cantidad: item.cantidad, precio: item.precio }))
    };

    const botonCobro = document.getElementById('btnProcesarVenta');
    if (botonCobro) botonCobro.disabled = true;

    try {
        // Guardar venta en SQLite y descontar existencias
        const ventaGuardada = await API.post('ventas', nuevaVenta);
        if (!ventaGuardada) return;

        const totalFinal = Number(ventaGuardada?.totalCobrado ?? total);

        // Armar el Ticket de Impresión
        document.getElementById('ticketFechaHora').textContent = `Fecha: ${new Date().toLocaleString()}`;
        document.getElementById('ticketCliente').textContent = `Cliente: ${cliente}`;

        const ticketBody = document.getElementById('ticketBodyItems');
        if (ticketBody) {
            ticketBody.innerHTML = '';
            carrito.forEach(item => {
                const row = document.createElement('div');
                row.className = 'ticket-item-row';
                row.innerHTML = `<span>${Number(item.cantidad)}x ${escapeHtml(item.nombre)}</span><span>${formatearMonedaPOS(Number(item.precio) * Number(item.cantidad))}</span>`;
                ticketBody.appendChild(row);
            });
        }

        document.getElementById('ticketTotal').textContent = `TOTAL: ${formatearMonedaPOS(totalFinal)}`;
        document.getElementById('ticketPagoMetodo').textContent = `Método: ${metodo}`;
        document.getElementById('ticketCambio').textContent = metodo === 'Efectivo'
            ? `Cambio: ${formatearMonedaPOS(Math.max(0, pagaCon - totalFinal))}`
            : '';

        // Mostrar Modal de Ticket
        const modalTicket = document.getElementById('modalTicket');
        if (modalTicket) {
            modalTicket.classList.add('active');
            modalTicket.setAttribute('aria-hidden', 'false');
        }

        // Limpiar carrito y actualizar catálogo
        carrito = [];
        renderCarrito();
        const inputPagaCon = document.getElementById('inputPagaCon');
        if (inputPagaCon) inputPagaCon.value = '';

        await Promise.all([
            cargarCatalogoPOS(),
            cargarEstadoCajaPOS({ silencioso: true })
        ]);
        mostrarToastPOS('Venta registrada con éxito', 'success');
    } catch (error) {
        console.error('Error en venta:', error);
        mostrarToastPOS(error.message || 'Error al registrar la venta', 'error');
        if ((error.message || '').toLowerCase().includes('caja')) {
            await cargarEstadoCajaPOS({ silencioso: true });
        }
        // Refrescar stock real por si otro usuario vendió al mismo tiempo
        await cargarCatalogoPOS();
    } finally {
        if (botonCobro) botonCobro.disabled = !cajaAbiertaPOS;
    }
}

function cerrarTicket() {
    const modalTicket = document.getElementById('modalTicket');
    if (!modalTicket) return;
    modalTicket.classList.remove('active');
    modalTicket.setAttribute('aria-hidden', 'true');
}

// Compatibilidad con llamadas existentes desde otros módulos.
window.filtrarCategoria = filtrarCategoria;
window.modificarCantidad = modificarCantidad;
window.toggleEfectivoInput = toggleEfectivoInput;
window.calcularCambio = calcularCambio;
window.procesarVenta = procesarVenta;
window.cerrarTicket = cerrarTicket;
