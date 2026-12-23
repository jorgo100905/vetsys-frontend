// ==========================================================================
// GUARDIA DE SEGURIDAD Y CONTROL DE ROLES
// ==========================================================================

const PERMISOS_PAGINAS = {
    ADMIN: null, // Sin restricciones
    VETERINARIO: [
        'index.html',
        'citas.html',
        'expedientes.html',
        'consulta.html',
        'historial.html',
        'hospitalizacion.html'
    ],
    RECEPCION: ['index.html', 'citas.html', 'expedientes.html', 'caja.html'],
    INVENTARIO: ['index.html', 'inventario.html'],
    CAJERO: ['index.html', 'pos.html', 'caja.html']
};

const NOMBRES_ROL = {
    ADMIN: 'Administrador',
    VETERINARIO: 'Veterinario',
    RECEPCION: 'Recepción',
    INVENTARIO: 'Inventario',
    CAJERO: 'Cajero'
};

const PAGINA_ACTIVACION = 'activacion.html';
const VERSION_ASSETS = '?v=20261223-caja1';
let redireccionActivacionEnCurso = false;

function esPaginaDeActivacion() {
    const pagina = (window.location.pathname.split('/').pop() || '').toLowerCase();
    return pagina === PAGINA_ACTIVACION;
}

function redirigirAActivacion() {
    if (esPaginaDeActivacion() || redireccionActivacionEnCurso) return;
    redireccionActivacionEnCurso = true;
    window.location.href = `${PAGINA_ACTIVACION}${VERSION_ASSETS}`;
}

// Cualquier respuesta HTTP 402 (licencia inactiva/expirada) lleva a la activación.
function instalarInterceptor402() {
    if (window.__vetsysInterceptor402 || esPaginaDeActivacion()) return;
    window.__vetsysInterceptor402 = true;
    const fetchOriginal = window.fetch.bind(window);
    window.fetch = async (...args) => {
        const respuesta = await fetchOriginal(...args);
        if (respuesta.status === 402) {
            redirigirAActivacion();
        }
        return respuesta;
    };
}

instalarInterceptor402();

document.addEventListener('DOMContentLoaded', async () => {
    // 0. La licencia se comprueba antes que la sesión: sin licencia no hay escrituras.
    try {
        const licencia = await API.get('licencia/estado');
        if (licencia && !licencia.activa) {
            redirigirAActivacion();
            return;
        }
    } catch (error) {
        console.warn('No se pudo comprobar el estado de la licencia:', error);
    }

    const usuarioRaw = localStorage.getItem('vetsys_usuario');
    const token = localStorage.getItem('vetsys_token');

    // 1. Verificar si el usuario inició sesión y tiene token
    if (!usuarioRaw || !token) {
        localStorage.removeItem('vetsys_usuario');
        localStorage.removeItem('vetsys_token');
        window.location.href = 'login.html?v=20261223-caja1';
        return;
    }

    let usuario;
    try {
        usuario = JSON.parse(usuarioRaw);
    } catch {
        localStorage.removeItem('vetsys_usuario');
        localStorage.removeItem('vetsys_token');
        window.location.href = 'login.html?v=20261223-caja1';
        return;
    }

    // 2. Aplicar restricciones según el rol
    if (!aplicarPermisosRol(usuario.rol)) return;

    // 3. Agregar información del usuario y botón de Cerrar Sesión al Sidebar
    renderPerfilSidebar(usuario);
});

function aplicarPermisosRol(rol) {
    const paginasPermitidas = PERMISOS_PAGINAS[rol];
    if (!paginasPermitidas) return true;

    const paginaActual = (window.location.pathname.split('/').pop() || 'index.html').toLowerCase();
    if (!paginasPermitidas.includes(paginaActual)) {
        alert('No tienes permisos para acceder a este módulo.');
        window.location.href = 'index.html?v=20261223-caja1';
        return false;
    }

    // Ocultar enlaces del menú lateral que no correspondan al rol.
    document.querySelectorAll('.sidebar-menu a').forEach((enlace) => {
        const href = (enlace.getAttribute('href') || '').split('/').pop().split('?')[0].toLowerCase();
        if (href && !paginasPermitidas.includes(href)) {
            enlace.style.display = 'none';
        }
    });

    // Ocultar accesos rápidos no permitidos.
    document.querySelectorAll('[data-permiso]').forEach((elemento) => {
        const pagina = `${elemento.dataset.permiso}.html`;
        if (!paginasPermitidas.includes(pagina)) {
            elemento.style.display = 'none';
        }
    });

    // El cobro rápido y la agenda solo se muestran si el rol tiene acceso.
    const btnCobroRapido = document.getElementById('btnCobroRapido');
    if (btnCobroRapido && !paginasPermitidas.includes('pos.html')) {
        btnCobroRapido.style.display = 'none';
    }

    const btnVerAgenda = document.getElementById('btnVerAgenda');
    const widgetCitas = document.getElementById('widgetCitas');
    if (!paginasPermitidas.includes('citas.html')) {
        if (btnVerAgenda) btnVerAgenda.style.display = 'none';
        if (widgetCitas) widgetCitas.style.display = 'none';
    }

    return true;
}

function ocultarEnlace(href) {
    const enlace = document.querySelector(`.sidebar-menu a[href="${href}"]`);
    if (enlace) enlace.style.display = 'none';
}

function renderPerfilSidebar(usuario) {
    const sidebar = document.querySelector('.sidebar');
    if (!sidebar) return;

    const userBox = document.createElement('div');
    userBox.className = 'sidebar-user';
    userBox.innerHTML = `
        <div style="margin-bottom: 0.65rem;">
            <strong style="display: block; color: #fff; line-height: 1.25;">👤 ${escapeHtml(usuario.nombre)}</strong>
            <span style="display: inline-block; margin-top: 0.3rem; font-size: 0.75rem; background: #2b6cb0; padding: 2px 6px; border-radius: 4px;">${escapeHtml(NOMBRES_ROL[usuario.rol] || usuario.rol)}</span>
        </div>
        <button onclick="abrirCambioPassword()" style="width: 100%; background: #3182ce; color: white; border: none; padding: 7px 6px; border-radius: 4px; cursor: pointer; font-size: 0.8rem; line-height: 1.2; margin-bottom: 0.4rem;">
            🔑 Cambiar contraseña
        </button>
        <button onclick="cerrarSesion()" style="width: 100%; background: #e53e3e; color: white; border: none; padding: 7px 6px; border-radius: 4px; cursor: pointer; font-size: 0.8rem; line-height: 1.2;">
            🚪 Cerrar Sesión
        </button>
    `;

    sidebar.style.display = 'flex';
    sidebar.style.flexDirection = 'column';
    sidebar.appendChild(userBox);
}

window.cerrarSesion = async function() {
    try {
        await API.post('logout');
    } catch {
        // Si el token ya expiró, igual limpiamos la sesión local.
    }
    localStorage.removeItem('vetsys_usuario');
    localStorage.removeItem('vetsys_token');
    window.location.href = 'login.html?v=20261223-caja1';
};

window.abrirCambioPassword = function() {
    if (document.getElementById('modalCambioPassword')) return;

    const overlay = document.createElement('div');
    overlay.id = 'modalCambioPassword';
    overlay.style.cssText = 'position:fixed; inset:0; background:rgba(0,0,0,.55); display:flex; align-items:center; justify-content:center; z-index:9999; padding:1rem;';
    overlay.innerHTML = `
        <div style="background:#fff; border-radius:12px; padding:1.5rem; width:min(420px,100%); box-shadow:0 20px 50px rgba(0,0,0,.3);">
            <h3 style="margin-top:0; color:#2d3748;">🔑 Cambiar contraseña</h3>
            <p style="color:#718096; font-size:.9rem;">Mínimo 8 caracteres, con letras y números.</p>
            <form id="formCambioPassword" style="display:grid; gap:.75rem;">
                <label style="font-size:.85rem; color:#4a5568;">Contraseña actual
                    <input type="password" id="passwordActual" required autocomplete="current-password" style="width:100%; padding:.6rem; margin-top:.3rem; border:1px solid #cbd5e0; border-radius:6px;">
                </label>
                <label style="font-size:.85rem; color:#4a5568;">Nueva contraseña
                    <input type="password" id="passwordNueva" required minlength="8" autocomplete="new-password" style="width:100%; padding:.6rem; margin-top:.3rem; border:1px solid #cbd5e0; border-radius:6px;">
                </label>
                <label style="font-size:.85rem; color:#4a5568;">Repetir nueva contraseña
                    <input type="password" id="passwordRepetir" required minlength="8" autocomplete="new-password" style="width:100%; padding:.6rem; margin-top:.3rem; border:1px solid #cbd5e0; border-radius:6px;">
                </label>
                <p id="errorCambioPassword" style="color:#c53030; font-size:.85rem; min-height:1.2em; margin:0;"></p>
                <div style="display:flex; gap:.5rem; justify-content:flex-end;">
                    <button type="button" id="btnCancelarCambioPassword" style="background:#e2e8f0; color:#2d3748; border:none; padding:.6rem 1rem; border-radius:6px; cursor:pointer;">Cancelar</button>
                    <button type="submit" style="background:#3182ce; color:#fff; border:none; padding:.6rem 1rem; border-radius:6px; cursor:pointer;">Actualizar</button>
                </div>
            </form>
        </div>
    `;
    document.body.appendChild(overlay);

    const cerrar = () => overlay.remove();
    document.getElementById('btnCancelarCambioPassword').addEventListener('click', cerrar);

    document.getElementById('formCambioPassword').addEventListener('submit', async (event) => {
        event.preventDefault();
        const actual = document.getElementById('passwordActual').value;
        const nueva = document.getElementById('passwordNueva').value;
        const repetir = document.getElementById('passwordRepetir').value;
        const error = document.getElementById('errorCambioPassword');

        if (nueva !== repetir) {
            error.textContent = 'La nueva contraseña y su confirmación no coinciden.';
            return;
        }

        try {
            await API.post('usuarios/cambiar-password', {
                passwordActual: actual,
                passwordNueva: nueva
            });
            alert('Contraseña actualizada. Inicia sesión de nuevo.');
            localStorage.removeItem('vetsys_usuario');
            localStorage.removeItem('vetsys_token');
            window.location.href = 'login.html?v=20261223-caja1';
        } catch (err) {
            error.textContent = err.message || 'No se pudo cambiar la contraseña.';
        }
    });
};
