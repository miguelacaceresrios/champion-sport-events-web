// Tema claro u oscuro.
//
// Se carga en el <head> y SIN defer a proposito: tiene que fijar el tema antes
// de que el navegador pinte, o se ve un fogonazo claro al abrir cada pagina.
// No puede ser un <script> en linea porque la CSP del sitio solo acepta
// javascript servido desde aqui.
(function initTheme() {
  const CLAVE = 'champion-tema';
  const raiz = document.documentElement;

  // En ventana privada o con el almacenamiento bloqueado, leer o escribir
  // lanza. El sitio tiene que funcionar igual, solo que sin recordar.
  function leerPreferencia() {
    try {
      const v = localStorage.getItem(CLAVE);
      return v === 'dark' || v === 'light' ? v : null;
    } catch {
      return null;
    }
  }

  function guardarPreferencia(tema) {
    try {
      localStorage.setItem(CLAVE, tema);
    } catch {
      // Sin almacenamiento el cambio vale para esta pagina y ya.
    }
  }

  function aplicar(tema) {
    raiz.dataset.theme = tema;
  }

  const delSistema = () =>
    (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

  const elegido = leerPreferencia();
  aplicar(elegido || delSistema());

  // Si nunca eligio a mano, el sitio sigue al sistema cuando este cambia.
  if (!elegido && window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
      if (!leerPreferencia()) aplicar(e.matches ? 'dark' : 'light');
    });
  }

  // El boton esta en el pie, que todavia no existe cuando corre esto.
  document.addEventListener('DOMContentLoaded', () => {
    const boton = document.getElementById('theme-toggle');
    if (!boton) return;
    const etiqueta = boton.querySelector('.theme-label');

    function pintarBoton() {
      const oscuro = raiz.dataset.theme === 'dark';
      const texto = oscuro ? 'Modo claro' : 'Modo oscuro';
      boton.setAttribute('aria-pressed', String(oscuro));
      boton.setAttribute('title', texto);
      if (etiqueta) etiqueta.textContent = texto;
    }

    boton.addEventListener('click', () => {
      const nuevo = raiz.dataset.theme === 'dark' ? 'light' : 'dark';
      aplicar(nuevo);
      guardarPreferencia(nuevo);
      pintarBoton();
    });

    pintarBoton();
  });
})();
