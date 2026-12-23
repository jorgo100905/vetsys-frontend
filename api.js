// ==========================================================================
// CLIENTE API UNIFICADO - VETSYS (Conectado a Python FastAPI)
// ==========================================================================

// Se puede sobreescribir desde index.html antes de cargar este archivo:
// <script>window.VETSYS_API_URL = "http://192.168.1.10:8000/api";</script>
const API_BASE_URL = window.VETSYS_API_URL
    || (window.vetsysDesktop && window.vetsysDesktop.apiUrl)
    || "http://localhost:8000/api";

function obtenerToken() {
    return localStorage.getItem('vetsys_token');
}

function cabecerasConToken(extras = {}) {
    const token = obtenerToken();
    return token ? { ...extras, Authorization: `Bearer ${token}` } : extras;
}

async function mensajeDeError(response) {
    try {
        const data = await response.json();
        if (typeof data.detail === 'string') return data.detail;
        if (Array.isArray(data.detail)) {
            return data.detail.map(item => item.msg || JSON.stringify(item)).join(', ');
        }
        return JSON.stringify(data);
    } catch {
        return `Error HTTP: ${response.status}`;
    }
}

async function solicitar(endpoint, opciones = {}) {
    const response = await fetch(`${API_BASE_URL}/${endpoint}`, {
        ...opciones,
        headers: cabecerasConToken(opciones.headers || {})
    });

    if (!response.ok) {
        if (response.status === 401 && !window.location.pathname.endsWith('login.html')) {
            localStorage.removeItem('vetsys_usuario');
            localStorage.removeItem('vetsys_token');
            window.location.href = 'login.html?v=20261216-fase6';
            return null;
        }
        throw new Error(await mensajeDeError(response));
    }

    if (response.status === 204) return null;
    return response.json();
}

const API = {
    // PETICIÓN GET (Obtener datos)
    async get(endpoint) {
        try {
            return await solicitar(endpoint);
        } catch (error) {
            console.error(`Error en GET /${endpoint}:`, error);
            throw error;
        }
    },

    // PETICIÓN POST (Crear registros)
    async post(endpoint, data) {
        try {
            return await solicitar(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(data)
            });
        } catch (error) {
            console.error(`Error en POST /${endpoint}:`, error);
            throw error;
        }
    },

    // PETICIÓN PUT (Actualizar datos)
    async put(endpoint, data) {
        try {
            return await solicitar(endpoint, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(data)
            });
        } catch (error) {
            console.error(`Error en PUT /${endpoint}:`, error);
            throw error;
        }
    },

    // PETICIÓN DELETE (Eliminar registros)
    async delete(endpoint) {
        try {
            return await solicitar(endpoint, { method: "DELETE" });
        } catch (error) {
            console.error(`Error en DELETE /${endpoint}:`, error);
            throw error;
        }
    }
};

// ==========================================================================
// SISTEMA DE NOTIFICACIONES VISUALES (TOASTS)
// ==========================================================================
window.showToast = function(mensaje, tipo = 'success') {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = `toast toast-${tipo}`;

    let icono = '✅';
    if (tipo === 'error') icono = '❌';
    if (tipo === 'warning') icono = '⚠️';

    const iconoEl = document.createElement('span');
    iconoEl.className = 'toast-icon';
    iconoEl.textContent = icono;

    const mensajeEl = document.createElement('span');
    mensajeEl.textContent = mensaje;

    toast.append(iconoEl, mensajeEl);
    container.appendChild(toast);
    setTimeout(() => toast.classList.add('show'), 10);
    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => toast.remove(), 300);
    }, 3500);
};

// ==========================================================================
// UTILIDADES: DEBOUNCE (RETRASO INTELIGENTE PARA BÚSQUEDAS)
// ==========================================================================
window.debounce = function(func, delay = 400) {
    let timeoutId;
    return function(...args) {
        clearTimeout(timeoutId); // Cancela la búsqueda anterior si sigues tecleando
        timeoutId = setTimeout(() => {
            func.apply(this, args); // Ejecuta la búsqueda real tras la pausa
        }, delay);
    };
};

// ==========================================================================
// UTILIDAD: ESCAPAR HTML PARA EVITAR XSS AL PINTAR DATOS DE LA BD
// ==========================================================================
window.escapeHtml = function(valor) {
    return String(valor ?? '').replace(/[&<>"']/g, (caracter) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    }[caracter]));
};
