// Filtro por disciplina. Solo aparece si hay eventos de mas de una: con todo
// del mismo tipo, un boton "Yoga" que no filtra nada es ruido.
function renderFilters(events, grid) {
  const wrap = document.getElementById('event-filters');
  const presentes = [...new Set(events.map((e) => e.category || 'otro'))];
  if (!wrap || presentes.length < 2) return;

  const opciones = [['todos', 'Todos'], ...presentes.map((c) => [c, CATEGORY_LABELS[c] || 'Otro'])];
  const botones = opciones.map(([valor, etiqueta]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = etiqueta;
    b.setAttribute('aria-pressed', String(valor === 'todos'));
    b.addEventListener('click', () => {
      botones.forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      grid.querySelectorAll('.event-card').forEach((card) => {
        card.hidden = valor !== 'todos' && card.dataset.category !== valor;
      });
    });
    return b;
  });

  wrap.append(...botones);
  wrap.hidden = false;
}

(async function loadEvents() {
  const fila = document.getElementById('eventos-fila');
  const [proximos, pasados] = await Promise.allSettled([apiRequest('api/events'), apiRequest('api/events/past')]);
  if (proximos.status !== 'fulfilled') {
    showGridMessage(fila, 'No se pudieron cargar los eventos.');
    return;
  }
  const [proximo, ...demas] = proximos.value.events;
  const realizados = pasados.status === 'fulfilled' ? pasados.value.events : [];
  pintarCarriles(fila, proximo, edicionesAnteriores(realizados.slice(0, CUANTOS_REALIZADOS)));

  if (demas.length) {
    const grid = document.getElementById('event-grid');
    demas.forEach((event) => grid.append(createEventCard(event)));
    renderFilters(demas, grid);
    document.getElementById('mas-fechas').hidden = false;
  }
  const otros = realizados.slice(CUANTOS_REALIZADOS);
  if (otros.length) {
    document.getElementById('past-events-grid').append(...otros.map(createPastEventCard));
    document.getElementById('realizados').hidden = false;
  }
})();
