// Privacidad y Terminos: el indice marca por donde vas. En el celular empieza cerrado,
// para que lo primero sea el texto.
(function initLegal() {
  const indice = document.getElementById('legal-indice');
  if (!indice) return;
  if (window.matchMedia('(max-width: 860px)').matches) indice.open = false;
  const enlaces = [...indice.querySelectorAll('a')];
  const mira = new IntersectionObserver((vistos) => {
    vistos.filter((v) => v.isIntersecting).forEach((v) => enlaces.forEach((a) => {
      if (a.hash === `#${v.target.id}`) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    }));
  }, { rootMargin: '-20% 0px -75% 0px' });
  document.querySelectorAll('.legal-texto section[id]').forEach((s) => mira.observe(s));
}());
