// ==========================================================================
// LÓGICA DE INICIO DE SESIÓN
// ==========================================================================

document.addEventListener('DOMContentLoaded', async () => {
    // La licencia es previa al inicio de sesión: sin licencia se muestra activación.
    try {
        const licencia = await API.get('licencia/estado');
        if (licencia && !licencia.activa) {
            window.location.href = 'activacion.html?v=20261216-fase6';
            return;
        }
    } catch (error) {
        console.warn('No se pudo comprobar la licencia:', error);
    }

    // Si ya hay sesión activa, mandar directo al Dashboard
    if (localStorage.getItem('vetsys_usuario') && localStorage.getItem('vetsys_token')) {
        window.location.href = 'index.html?v=20261216-fase6';
        return;
    }

    // Una instalación sin usuarios debe pasar primero por el asistente.
    try {
        const estado = await API.get('setup/estado');
        if (estado && estado.requiere_setup) {
            window.location.href = 'setup.html?v=20261216-fase6';
            return;
        }
    } catch (error) {
        // Si el backend no está disponible, se muestra el login para no ocultar el error.
        console.warn('No se pudo comprobar el estado de configuración:', error);
    }

    const form = document.getElementById('formLogin');
    form.addEventListener('submit', async (e) => {
        e.preventDefault();

        const errorDiv = document.getElementById('loginError');
        errorDiv.style.display = 'none';

        const credenciales = {
            username: document.getElementById('username').value.trim(),
            password: document.getElementById('password').value
        };

        try {
            const usuarioData = await API.post('login', credenciales);

            if (!usuarioData || !usuarioData.token) {
                throw new Error('El servidor no devolvió una sesión válida');
            }

            // Guardar token y datos del usuario autenticado en el navegador
            localStorage.setItem('vetsys_token', usuarioData.token);
            localStorage.setItem('vetsys_usuario', JSON.stringify({
                id: usuarioData.id,
                nombre: usuarioData.nombre,
                username: usuarioData.username,
                rol: usuarioData.rol
            }));

            // Redirigir al sistema principal
            window.location.href = 'index.html?v=20261216-fase6';
        } catch (error) {
            console.error('Fallo de autenticación:', error);
            errorDiv.textContent = error.message || 'Usuario o contraseña incorrectos';
            errorDiv.style.display = 'block';
        }
    });
});