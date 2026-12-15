// ==========================================================================
// INVENTARIO Y FARMACIA - Conectado a Python FastAPI y SQLite
// ==========================================================================

let productosGlobal = [];

document.addEventListener('DOMContentLoaded', async () => {
    await cargarProductosDesdeServidor();

    // Conectar la barra de búsqueda en tiempo real
    const buscador = document.getElementById('inventorySearchInput');
    if (buscador) {
        buscador.addEventListener('input', filtrarProductos);
    }
});

function stockMinimoDe(producto) {
    const minimo = Number(producto.stockMinimo);
    return Number.isFinite(minimo) ? minimo : 5;
}

// --------------------------------------------------------------------------
// 1. CARGAR DATOS Y ACTUALIZAR MÉTRICAS
// --------------------------------------------------------------------------
async function cargarProductosDesdeServidor() {
    try {
        productosGlobal = await API.get('productos');
        filtrarProductos(); // Dibuja la tabla aplicando los filtros actuales
        actualizarMetricas();
    } catch (error) {
        console.error('Error al cargar inventario:', error);
        if (typeof showToast === 'function') showToast('Error al conectar con el servidor', 'error');
    }
}

function actualizarMetricas() {
    const totalProductsCount = document.getElementById('totalProductsCount');
    const lowStockCount = document.getElementById('lowStockCount');
    const medsCount = document.getElementById('medsCount');

    if (totalProductsCount) {
        totalProductsCount.textContent = productosGlobal.length;
    }
    if (lowStockCount) {
        const bajos = productosGlobal.filter(p => p.stock <= stockMinimoDe(p)).length;
        lowStockCount.textContent = bajos;
    }
    if (medsCount) {
        const meds = productosGlobal.filter(p => p.categoria === 'MEDICAMENTO').length;
        medsCount.textContent = meds;
    }
}

// --------------------------------------------------------------------------
// 2. RENDERIZAR TABLA Y FILTROS
// --------------------------------------------------------------------------
window.filtrarProductos = function() {
    const texto = document.getElementById('inventorySearchInput')?.value.toLowerCase() || '';
    const categoria = document.getElementById('filterCategory')?.value || 'TODOS';
    const soloBajo = document.getElementById('checkLowStock')?.checked || false;

    const filtrados = productosGlobal.filter(p => {
        // Filtro 1: Búsqueda por texto (nombre o código)
        const coincideTexto = p.nombre.toLowerCase().includes(texto) || p.codigo.toLowerCase().includes(texto);
        // Filtro 2: Desplegable de categoría
        const coincideCat = categoria === 'TODOS' || p.categoria === categoria;
        // Filtro 3: Checkbox de stock bajo según el mínimo de cada producto
        const coincideStock = !soloBajo || p.stock <= stockMinimoDe(p);

        return coincideTexto && coincideCat && coincideStock;
    });

    renderTabla(filtrados);
};

function renderTabla(datos) {
    const tbody = document.getElementById('inventoryTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (datos.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" style="text-align: center; padding: 20px; color: #718096;">No se encontraron productos registrados</td></tr>';
        return;
    }

    datos.forEach(prod => {
        const minStock = stockMinimoDe(prod);
        let estadoHtml = '';

        if (prod.stock <= 0) {
            estadoHtml = '<span class="badge" style="background: #fed7d7; color: #c53030; padding: 4px 8px; border-radius: 4px;">Agotado</span>';
        } else if (prod.stock <= minStock) {
            estadoHtml = '<span class="badge" style="background: #feebc8; color: #dd6b20; padding: 4px 8px; border-radius: 4px;">Stock Bajo</span>';
        } else {
            estadoHtml = '<span class="badge" style="background: #c6f6d5; color: #2f855a; padding: 4px 8px; border-radius: 4px;">Óptimo</span>';
        }

        const precioCompra = (prod.precioCompra === null || prod.precioCompra === undefined)
            ? '--'
            : `$${Number(prod.precioCompra).toFixed(2)}`;

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><strong>${escapeHtml(prod.codigo)}</strong></td>
            <td>${escapeHtml(prod.nombre)}</td>
            <td>${escapeHtml(prod.categoria)}</td>
            <td style="color: #718096;">${precioCompra}</td>
            <td><strong>$${Number(prod.precio).toFixed(2)}</strong></td>
            <td style="font-weight: bold; font-size: 1.1em;">${prod.stock}</td>
            <td style="color: #718096;">${minStock}</td>
            <td>${estadoHtml}</td>
            <td style="white-space: nowrap;">
                <button class="btn btn-secondary" style="padding: 4px 8px;" onclick="editarProducto(${prod.id})" title="Editar">✏️</button>
                <button class="btn btn-secondary" style="padding: 4px 8px; color: #c53030;" onclick="eliminarProducto(${prod.id})" title="Eliminar">🗑️</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

// --------------------------------------------------------------------------
// 3. CONTROL DEL MODAL Y GUARDADO EN LA BASE DE DATOS
// --------------------------------------------------------------------------
window.abrirModalProducto = function(producto = null) {
    const form = document.getElementById('productForm');
    if (form) form.reset();

    const idInput = document.getElementById('prodId');
    const titulo = document.getElementById('modalTitle');

    if (producto) {
        if (idInput) idInput.value = producto.id;
        if (titulo) titulo.textContent = 'Editar Producto / Medicamento';
        document.getElementById('prodCodigo').value = producto.codigo || '';
        document.getElementById('prodNombre').value = producto.nombre || '';
        document.getElementById('prodCategoria').value = producto.categoria || 'MEDICAMENTO';
        document.getElementById('prodPrecioCompra').value = producto.precioCompra ?? '';
        document.getElementById('prodPrecioVenta').value = producto.precio ?? '';
        document.getElementById('prodStock').value = producto.stock ?? 0;
        document.getElementById('prodStockMin').value = stockMinimoDe(producto);
    } else {
        if (idInput) idInput.value = '';
        if (titulo) titulo.textContent = 'Nuevo Producto / Medicamento';
        document.getElementById('prodStockMin').value = 5;
    }

    const modal = document.getElementById('modalProducto');
    if (modal) modal.style.display = 'flex';
};

window.cerrarModalProducto = function() {
    const modal = document.getElementById('modalProducto');
    if (modal) modal.style.display = 'none';
    const form = document.getElementById('productForm');
    if (form) form.reset();
    const idInput = document.getElementById('prodId');
    if (idInput) idInput.value = '';
};

window.editarProducto = function(id) {
    const producto = productosGlobal.find(p => p.id === id);
    if (producto) abrirModalProducto(producto);
};

window.eliminarProducto = async function(id) {
    const producto = productosGlobal.find(p => p.id === id);
    if (!producto) return;

    if (!confirm(`¿Eliminar el producto "${producto.nombre}"? Esta acción no se puede deshacer.`)) {
        return;
    }

    try {
        await API.delete(`productos/${id}`);
        await cargarProductosDesdeServidor();
        if (typeof showToast === 'function') showToast('Producto eliminado', 'success');
    } catch (error) {
        console.error('Error al eliminar producto:', error);
        if (typeof showToast === 'function') showToast(error.message || 'Error al eliminar el producto', 'error');
    }
};

window.guardarProducto = async function(event) {
    event.preventDefault(); // Evita que se recargue la página en blanco

    const id = document.getElementById('prodId')?.value;
    const codigo = document.getElementById('prodCodigo').value.trim();
    const nombre = document.getElementById('prodNombre').value.trim();
    const categoria = document.getElementById('prodCategoria').value;
    const precioCompra = parseFloat(document.getElementById('prodPrecioCompra').value);
    const precioVenta = parseFloat(document.getElementById('prodPrecioVenta').value);
    const stock = parseInt(document.getElementById('prodStock').value, 10);
    const stockMinimo = parseInt(document.getElementById('prodStockMin').value, 10);

    // Validar seguridad
    if (!codigo || !nombre || isNaN(precioCompra) || isNaN(precioVenta) || isNaN(stock) || isNaN(stockMinimo)) {
        if (typeof showToast === 'function') showToast('Completa los campos obligatorios correctamente', 'warning');
        return;
    }

    // Empaquetar para coincidir con ProductoDTO de main.py
    const producto = {
        codigo: codigo,
        nombre: nombre,
        precio: precioVenta,
        stock: stock,
        categoria: categoria,
        precioCompra: precioCompra,
        stockMinimo: stockMinimo
    };

    try {
        if (id) {
            await API.put(`productos/${id}`, producto);
        } else {
            await API.post('productos', producto);
        }

        cerrarModalProducto();
        await cargarProductosDesdeServidor(); // Refrescar tabla y métricas

        if (typeof showToast === 'function') {
            showToast(id ? 'Producto actualizado exitosamente' : 'Producto registrado exitosamente', 'success');
        }
    } catch (error) {
        console.error('Error al guardar producto:', error);
        if (typeof showToast === 'function') showToast(error.message || 'Error al guardar el producto', 'error');
    }
};
