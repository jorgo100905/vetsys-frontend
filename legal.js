// ==========================================================================
// VETSYS - DOCUMENTACIÓN LEGAL (pestañas accesibles y navegación local)
// ==========================================================================

(function () {
    'use strict';

    function iniciarLegal() {
        const listaTabs = document.querySelector('.legal-tabs');
        const tabs = Array.from(document.querySelectorAll('[role="tab"][aria-controls]'));
        if (!listaTabs || tabs.length === 0) return;

        const paneles = tabs.map((tab) => document.getElementById(tab.getAttribute('aria-controls')));

        function obtenerTabPorHash(hash) {
            const objetivo = String(hash || '').replace(/^#/, '').toLowerCase();
            return tabs.find((tab) => (tab.dataset.hash || '').toLowerCase() === objetivo) || null;
        }

        function actualizarHash(tab) {
            const hash = tab.dataset.hash ? `#${tab.dataset.hash}` : '';
            if (!hash || window.location.hash === hash) return;
            try {
                window.history.replaceState(
                    null,
                    '',
                    `${window.location.pathname}${window.location.search}${hash}`
                );
            } catch (_) {
                window.location.hash = hash;
            }
        }

        function activarTab(tab, opciones) {
            const opcionesActivar = opciones || {};
            tabs.forEach((tabActual, indice) => {
                const activo = tabActual === tab;
                tabActual.setAttribute('aria-selected', String(activo));
                tabActual.tabIndex = activo ? 0 : -1;
                const panel = paneles[indice];
                if (panel) panel.hidden = !activo;
            });

            if (opcionesActivar.enfocar) {
                tab.focus();
            }
            if (opcionesActivar.actualizarHash !== false) {
                actualizarHash(tab);
            }
        }

        tabs.forEach((tab) => {
            tab.addEventListener('click', () => activarTab(tab));

            tab.addEventListener('keydown', (evento) => {
                const indiceActual = tabs.indexOf(tab);
                let siguiente = null;

                switch (evento.key) {
                    case 'ArrowRight':
                    case 'ArrowDown':
                        siguiente = tabs[(indiceActual + 1) % tabs.length];
                        break;
                    case 'ArrowLeft':
                    case 'ArrowUp':
                        siguiente = tabs[(indiceActual - 1 + tabs.length) % tabs.length];
                        break;
                    case 'Home':
                        siguiente = tabs[0];
                        break;
                    case 'End':
                        siguiente = tabs[tabs.length - 1];
                        break;
                    default:
                        return;
                }

                evento.preventDefault();
                activarTab(siguiente, { enfocar: true });
            });
        });

        function aplicarHashInicial() {
            const tab = obtenerTabPorHash(window.location.hash);
            activarTab(tab || tabs[0], { actualizarHash: Boolean(tab) });
        }

        window.addEventListener('hashchange', () => {
            const tab = obtenerTabPorHash(window.location.hash);
            if (tab) {
                activarTab(tab, { actualizarHash: false });
            }
        });

        // Los enlaces "Volver" regresan a la pantalla anterior (login o
        // configuración) cuando existe navegación previa; si el documento se
        // abrió directamente, se usa el enlace de respaldo a login.html.
        document.querySelectorAll('[data-volver]').forEach((enlace) => {
            enlace.addEventListener('click', (evento) => {
                if (window.history.length > 1) {
                    evento.preventDefault();
                    window.history.back();
                }
            });
        });

        aplicarHashInicial();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', iniciarLegal);
    } else {
        iniciarLegal();
    }
})();
