// ==========================================================================
// PUNTO DE VENTA (POS) - Conectado a Python FastAPI y SQLite
// ==========================================================================

let catalogoServidor = [];
let carrito = [];
let categoriaActual = 'TODOS';
let ivaPorcentaje = 16;

document.addEventListener('DOMContentLoaded', async () => {
    await cargarConfiguracionPOS();
    await cargarClientesSelect();
    await cargarCatalogoPOS();

    // Conectar el buscador dinámico del HTML
    const buscador = document.getElementById('posSearchInput');
    if (buscador) {
        buscador.addEventListener('input', (e) => {
            filtrarCatalogo(e.target.value.toLowerCase());
        });
    }
});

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
// 1. CARGAR CLIENTES REALES DE LA BASE DE DATOS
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
// 2. CARGAR PRODUCTOS DEL INVENTARIO REAL
// --------------------------------------------------------------------------
async function cargarCatalogoPOS() {
    try {
        catalogoServidor = await API.get('productos');
        filtrarCatalogo('');
    } catch (error) {
        console.error('Error al cargar catálogo:', error);
        if (typeof showToast === 'function') showToast('Error al cargar productos del servidor', 'error');
    }
}

window.filtrarCategoria = function(cat, boton) {
    categoriaActual = cat;

    // Cambiar la clase activa visualmente en los botones/pills
    const pills = document.querySelectorAll('.category-pills .pill');
    pills.forEach(p => p.classList.remove('active'));

    // Resaltar el botón clickeado (se pasa "this" desde el HTML)
    if (boton) {
        boton.classList.add('active');
    } else {
        const botonPorTexto = Array.from(pills).find(p => p.textContent.toUpperCase().includes(cat));
        if (botonPorTexto) botonPorTexto.classList.add('active');
    }

    const textoBuscador = document.getElementById('posSearchInput')?.value.toLowerCase() || '';
    filtrarCatalogo(textoBuscador);
};

function filtrarCatalogo(texto) {
    const filtrados = catalogoServidor.filter(prod => {
        const coincideTexto = prod.nombre.toLowerCase().includes(texto) || prod.codigo.toLowerCase().includes(texto);
        const coincideCat = (categoriaActual === 'TODOS') || (prod.categoria === categoriaActual);
        return coincideTexto && coincideCat;
    });

    renderCatalogo(filtrados);
}

function renderCatalogo(productos) {
    const grid = document.getElementById('productsGrid'); // Corregido según tu HTML
    if (!grid) return;
    grid.innerHTML = '';

    if (productos.length === 0) {
        grid.innerHTML = '<p style="grid-column: 1/-1; text-align: center; color: #718096; padding: 20px;">No se encontraron productos en esta categoría.</p>';
        return;
    }

    productos.forEach(prod => {
        const card = document.createElement('div');
        card.className = 'card product-item-card';
        card.style.cssText = 'padding: 1rem; cursor: pointer; text-align: center; border: 1px solid #e2e8f0; border-radius: 8px; transition: all 0.2s;';

        const estaAgotado = prod.stock <= 0;
        if (estaAgotado) {
            card.style.opacity = '0.5';
            card.style.cursor = 'not-allowed';
        }

        card.innerHTML = `
            <h4 style="margin-bottom: 0.5rem; font-size: 1rem;">${escapeHtml(prod.nombre)}</h4>
            <p style="font-size: 0.8rem; color: #718096; margin-bottom: 0.5rem;">Cód: ${escapeHtml(prod.codigo)}</p>
            <p style="font-weight: bold; color: #2b6cb0; font-size: 1.1rem;">$${prod.precio.toFixed(2)}</p>
            <span class="badge" style="background: ${estaAgotado ? '#fed7d7' : '#e2e8f0'}; color: ${estaAgotado ? '#c53030' : '#4a5568'}; font-size: 0.75rem;">
                ${estaAgotado ? 'Agotado' : 'Stock: ' + prod.stock}
            </span>
        `;

        if (!estaAgotado) {
            card.onclick = () => agregarAlCarrito(prod);
        }

        grid.appendChild(card);
    });
}

// --------------------------------------------------------------------------
// 3. CARRITO DE COMPRAS Y CÁLCULOS
// --------------------------------------------------------------------------
function agregarAlCarrito(producto) {
    const itemExistente = carrito.find(item => item.id === producto.id);

    if (itemExistente) {
        if (itemExistente.cantidad >= producto.stock) {
            if (typeof showToast === 'function') showToast('Stock máximo alcanzado', 'warning');
            return;
        }
        itemExistente.cantidad++;
    } else {
        carrito.push({ ...producto, cantidad: 1 });
    }
    renderCarrito();
}

window.modificarCantidad = function(idProducto, cambio) {
    const index = carrito.findIndex(item => item.id === idProducto);
    if (index === -1) return;

    const prodOriginal = catalogoServidor.find(p => p.id === idProducto);

    carrito[index].cantidad += cambio;

    if (carrito[index].cantidad <= 0) {
        carrito.splice(index, 1);
    } else if (prodOriginal && carrito[index].cantidad > prodOriginal.stock) {
        carrito[index].cantidad--;
        if (typeof showToast === 'function') showToast('Stock máximo alcanzado', 'warning');
    }

    renderCarrito();
};

function renderCarrito() {
    const tbody = document.getElementById('cartTableBody'); // Corregido según tu HTML
    if (!tbody) return;
    tbody.innerHTML = '';

    let totalGlobal = 0;

    carrito.forEach(item => {
        const subtotalItem = item.precio * item.cantidad;
        totalGlobal += subtotalItem;

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${escapeHtml(item.nombre)}</strong></td>
            <td>
                <div style="display: flex; align-items: center; gap: 5px;">
                    <button class="btn btn-secondary" style="padding: 2px 6px;" onclick="modificarCantidad(${item.id}, -1)">-</button>
                    <span>${item.cantidad}</span>
                    <button class="btn btn-secondary" style="padding: 2px 6px;" onclick="modificarCantidad(${item.id}, 1)">+</button>
                </div>
            </td>
            <td>$${item.precio.toFixed(2)}</td>
            <td><strong>$${subtotalItem.toFixed(2)}</strong></td>
            <td><button style="background: none; border: none; color: #e53e3e; cursor: pointer;" onclick="modificarCantidad(${item.id}, -${item.cantidad})">🗑️</button></td>
        `;
        tbody.appendChild(tr);
    });

    // Desglose de IVA según la configuración del sistema
    const factorIva = 1 + (ivaPorcentaje / 100);
    const subtotal = factorIva > 0 ? totalGlobal / factorIva : totalGlobal;
    const iva = totalGlobal - subtotal;

    document.getElementById('lblSubtotal').textContent = `$${subtotal.toFixed(2)}`;
    document.getElementById('lblIva').textContent = `$${iva.toFixed(2)}`;
    document.getElementById('lblTotal').textContent = `$${totalGlobal.toFixed(2)}`;

    calcularCambio();
}

// --------------------------------------------------------------------------
// 4. MÉTODOS DE PAGO Y CAMBIO
// --------------------------------------------------------------------------
window.toggleEfectivoInput = function() {
    const metodo = document.getElementById('metodoPago').value;
    const groupPagaCon = document.getElementById('groupPagaCon');
    const groupCambio = document.getElementById('groupCambio');

    if (metodo === 'Efectivo') {
        if (groupPagaCon) groupPagaCon.style.display = 'block';
        if (groupCambio) groupCambio.style.display = 'flex';
    } else {
        if (groupPagaCon) groupPagaCon.style.display = 'none';
        if (groupCambio) groupCambio.style.display = 'none';
    }
};

window.calcularCambio = function() {
    const total = parseFloat(document.getElementById('lblTotal').textContent.replace('$', '')) || 0;
    const pagaCon = parseFloat(document.getElementById('inputPagaCon').value) || 0;
    const cambio = pagaCon - total;

    const lblCambio = document.getElementById('lblCambio');
    if (lblCambio) {
        if (cambio >= 0) {
            lblCambio.textContent = `$${cambio.toFixed(2)}`;
            lblCambio.style.color = '#2f855a';
        } else {
            lblCambio.textContent = 'Monto insuficiente';
            lblCambio.style.color = '#c53030';
        }
    }
};

// --------------------------------------------------------------------------
// 5. PROCESAR COBRO Y GUARDAR EN LA BD
// --------------------------------------------------------------------------
window.procesarVenta = async function() {
    if (carrito.length === 0) {
        if (typeof showToast === 'function') showToast('El carrito está vacío', 'warning');
        return;
    }

    const totalStr = document.getElementById('lblTotal').textContent.replace('$', '');
    const total = parseFloat(totalStr);
    const metodo = document.getElementById('metodoPago').value;
    const cliente = document.getElementById('clienteSelect').value;
    const pagaCon = parseFloat(document.getElementById('inputPagaCon').value) || 0;

    if (metodo === 'Efectivo' && pagaCon < total) {
        if (typeof showToast === 'function') showToast('El efectivo entregado es menor al total', 'warning');
        return;
    }

    const nuevaVenta = {
        idCliente: cliente,
        metodoPago: metodo,
        totalCobrado: total, // Referencia visual; el servidor recalcula el total real
        fechaVenta: new Date().toISOString(), // El servidor también guarda su propia fecha
        productos: carrito.map(item => ({ id: item.id, cantidad: item.cantidad, precio: item.precio }))
    };

    try {
        // Guardar venta en SQLite y descontar existencias
        const ventaGuardada = await API.post('ventas', nuevaVenta);
        const totalFinal = Number(ventaGuardada?.totalCobrado ?? total);

        // Armar el Ticket de Impresión
        document.getElementById('ticketFechaHora').textContent = `Fecha: ${new Date().toLocaleString()}`;
        document.getElementById('ticketCliente').textContent = `Cliente: ${cliente}`;
        
        const ticketBody = document.getElementById('ticketBodyItems');
        if (ticketBody) {
            ticketBody.innerHTML = '';
            carrito.forEach(item => {
                const row = document.createElement('div');
                row.style.cssText = 'display: flex; justify-content: space-between; margin-bottom: 4px; font-size: 0.85rem;';
                row.innerHTML = `<span>${item.cantidad}x ${escapeHtml(item.nombre)}</span><span>$${(item.precio * item.cantidad).toFixed(2)}</span>`;
                ticketBody.appendChild(row);
            });
        }

        document.getElementById('ticketTotal').textContent = `TOTAL: $${totalFinal.toFixed(2)}`;
        document.getElementById('ticketPagoMetodo').textContent = `Método: ${metodo}`;
        document.getElementById('ticketCambio').textContent = metodo === 'Efectivo'
            ? `Cambio: $${Math.max(0, pagaCon - totalFinal).toFixed(2)}`
            : '';

        // Mostrar Modal de Ticket
        const modalTicket = document.getElementById('modalTicket');
        if (modalTicket) modalTicket.style.display = 'flex';

        // Limpiar carrito y actualizar catálogo
        carrito = [];
        renderCarrito();
        document.getElementById('inputPagaCon').value = '';
        await cargarCatalogoPOS();

        if (typeof showToast === 'function') showToast('Venta registrada con éxito', 'success');

    } catch (error) {
        console.error('Error en venta:', error);
        if (typeof showToast === 'function') {
            showToast(error.message || 'Error al registrar la venta', 'error');
        }
        // Refrescar stock real por si otro usuario vendió al mismo tiempo
        await cargarCatalogoPOS();
    }
};

window.cerrarTicket = function() {
    const modalTicket = document.getElementById('modalTicket');
    if (modalTicket) modalTicket.style.display = 'none';
};