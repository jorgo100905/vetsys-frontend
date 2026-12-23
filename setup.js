// ==========================================================================
// CONFIGURACIÓN INICIAL: CLÍNICA Y PRIMER ADMINISTRADOR
// ==========================================================================

document.addEventListener('DOMContentLoaded', async () => {
    const errorDiv = document.getElementById('setupError');
    const form = document.getElementById('formSetup');
    const boton = document.getElementById('btnSetup');

    const mostrarError = (mensaje) => {
        errorDiv.textContent = mensaje;
        errorDiv.style.display = 'block';
    };

    // Sin licencia activa no se permite siquiera crear la clínica inicial.
    try {
        const licencia = await API.get('licencia/estado');
        if (licencia && !licencia.activa) {
            window.location.href = 'activacion.html?v=20261216-fase6';
            return;
        }
    } catch (error) {
        mostrarError(error.message || 'No se pudo comprobar el estado de la licencia.');
        return;
    }

    // Si ya hay usuarios, este asistente no debe volver a ejecutarse.
    try {
        const estado = await API.get('setup/estado');
        if (!estado.requiere_setup) {
            window.location.href = 'login.html?v=20261216-fase6';
            return;
        }
    } catch (error) {
        mostrarError(error.message || 'No se pudo comprobar el estado de la instalación.');
    }

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorDiv.style.display = 'none';

        const password = document.getElementById('adminPassword').value;
        const password2 = document.getElementById('adminPassword2').value;
        if (password !== password2) {
            mostrarError('La contraseña y su confirmación no coinciden.');
            return;
        }

        const datos = {
            nombreClinica: document.getElementById('nombreClinica').value.trim(),
            direccion: document.getElementById('direccion').value.trim(),
            telefono: document.getElementById('telefono').value.trim(),
            correo: document.getElementById('correo').value.trim(),
            veterinarioResponsable: document.getElementById('veterinarioResponsable').value.trim(),
            cedula: document.getElementById('cedula').value.trim(),
            impuestoIva: Number(document.getElementById('impuestoIva').value || 16),
            adminNombre: document.getElementById('adminNombre').value.trim(),
            adminUsername: document.getElementById('adminUsername').value.trim(),
            adminPassword: password
        };

        boton.disabled = true;
        boton.textContent = 'Creando configuración...';

        try {
            await API.post('setup/inicializar', datos);
            alert('Configuración completada. Ahora inicia sesión con tu usuario administrador.');
            window.location.href = 'login.html?v=20261216-fase6';
        } catch (error) {
            mostrarError(error.message || 'No se pudo completar la configuración inicial.');
            boton.disabled = false;
            boton.textContent = '🚀 Crear clínica e iniciar';
        }
    });
});
