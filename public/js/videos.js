// Los videos de fondo (portada de Inicio y Organizadores): sin sonido, en bucle y solo
// mientras se ven. Encima de una foto suya, que es lo que queda si el navegador no lo deja
// correr, si la persona pidio menos movimiento o si ahorra datos.
(function initVideos() {
  const videos = [...document.querySelectorAll('video.con-vida')];
  if (!videos.length || !('IntersectionObserver' in window) || navigator.connection?.saveData
    || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  // En pantalla grande, la version nitida; en el celular, la liviana.
  const ancha = window.matchMedia('(min-width: 861px)').matches;
  const pausados = new Set();
  const correr = (v) => { if (!pausados.has(v)) v.play().catch(() => {}); };
  const mira = new IntersectionObserver((vistos) => vistos.forEach(({ target: v, isIntersecting }) => {
    if (!isIntersecting) { v.pause(); return; }
    if (!v.src) v.src = (ancha && v.dataset.srcHd) || v.dataset.src;
    correr(v);
  }), { threshold: 0.15 });

  videos.forEach((v) => {
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'video-pausa';
    boton.textContent = 'Pausar video';
    boton.addEventListener('click', () => {
      const para = !pausados.has(v);
      if (para) { pausados.add(v); v.pause(); } else { pausados.delete(v); correr(v); }
      boton.textContent = para ? 'Seguir video' : 'Pausar video';
    });
    // Aparece con el primer cuadro: antes se ve la foto.
    v.addEventListener('playing', () => { v.classList.add('va'); v.after(boton); }, { once: true });
    mira.observe(v);
  });
})();
