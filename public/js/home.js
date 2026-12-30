// El hero es fijo: la marca, sin hablar de ningun evento. Debajo, en grande, solo el
// proximo (D89); si hay mas por venir, van en el carrusel. Los realizados estan en Eventos.
// Carrusel de los proximos eventos: el desplazamiento lo hace el navegador
// (scroll-snap, con el dedo o el trackpad); las flechas solo avanzan una
// pantalla y aparecen cuando hay mas tarjetas de las que caben. En celular,
// en vez de flechas, la barra de abajo: su tramo claro mide lo que se ve de
// la fila y corre con el desplazamiento.
function initAgendaCarousel() {
  const track = document.getElementById('otros-eventos-grid');
  const nav = document.getElementById('agenda-nav');
  const prev = document.getElementById('agenda-prev');
  const next = document.getElementById('agenda-next');
  const barra = document.getElementById('agenda-bar');
  const tramo = document.getElementById('agenda-bar-thumb');

  function actualizar() {
    const max = track.scrollWidth - track.clientWidth;
    nav.hidden = max <= 2;
    barra.hidden = max <= 2;
    prev.disabled = track.scrollLeft <= 2;
    next.disabled = track.scrollLeft >= max - 2;
    if (max <= 2) return;
    const visto = track.clientWidth / track.scrollWidth;
    const avance = Math.min(Math.max(track.scrollLeft / max, 0), 1);
    tramo.style.width = `${visto * 100}%`;
    tramo.style.left = `${avance * (1 - visto) * 100}%`;
  }

  const paso = (dir) => track.scrollBy({ left: dir * track.clientWidth, behavior: 'smooth' });
  prev.addEventListener('click', () => paso(-1));
  next.addEventListener('click', () => paso(1));
  track.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); paso(1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); paso(-1); }
  });
  track.addEventListener('scroll', actualizar, { passive: true });
  window.addEventListener('resize', actualizar);
  actualizar();
}

// --- Como funciona ------------------------------------------------------------
// Al llegar a la pista se corre una vez: los pasos entran, la linea va de un
// numero al siguiente y cada uno se enciende cuando ella llega. Sin
// JavaScript, o con "menos movimiento", se ve quieta y completa.
(function initPasos() {
  const pista = document.getElementById('steps-track');
  if (!pista || window.matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
  pista.classList.add('is-armado');
  const observador = new IntersectionObserver((entradas) => {
    if (!entradas.some((e) => e.isIntersecting)) return;
    observador.disconnect();
    pista.classList.add('is-run');
  }, { threshold: 0.35 });
  observador.observe(pista);
})();

(async function loadHome() {
  mostrarPatrocinadores();
  const proximos = await apiRequest('api/events').catch(() => null);
  if (!proximos) return;
  const [proximo, ...demas] = proximos.events.slice(0, 13);
  if (proximo) {
    pintarCarriles(document.getElementById('sigue-fila'), proximo);
    document.getElementById('sigue').hidden = false;
  }
  if (!demas.length) return;
  const grid = document.getElementById('otros-eventos-grid');
  // Con uno solo, la tarjeta grande de la pagina Eventos: chiquita a la
  // izquierda dejaba media seccion vacia.
  const solo = demas.length === 1;
  grid.classList.toggle('event-carousel--uno', solo);
  demas.forEach((event) => grid.append(createEventCard(event, { destacado: solo })));
  document.getElementById('otros-eventos').hidden = false;
  initAgendaCarousel();
})();
