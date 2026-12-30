// Pagina 404: la direccion que no existe y los proximos eventos.

// La ruta tal cual llega, sin decodificar: "/llama%20al%20300..." se lee como
// una direccion y no como un mensaje de la pagina. Larga, se corta.
(function mostrarRuta() {
  const ruta = document.getElementById('fuera-ruta');
  const pedida = location.pathname;
  if (!ruta || pedida === '/404.html') return;
  ruta.textContent = pedida.length > 48 ? `${pedida.slice(0, 47)}…` : pedida;
})();

// Hasta tres, el mas cercano primero. Si no hay o la API falla, la seccion
// no aparece: los botones ya llevan a Eventos.
(async function cargarProximos() {
  const seccion = document.getElementById('fuera-proximos');
  const lista = document.getElementById('fuera-lista');
  if (!seccion || !lista) return;
  try {
    const { events } = await apiRequest('api/events');
    if (!events.length) return;
    const anoActual = anoColombia(new Date());
    for (const event of events.slice(0, 3)) {
      const item = document.createElement('li');
      const enlace = document.createElement('a');
      enlace.className = 'fuera-evento';
      enlace.href = `/eventos/${encodeURIComponent(event.id)}`;

      const otroAno = anoColombia(event.starts_at) !== anoActual;
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = [formatWeekday(event.starts_at, { year: otroAno }), CATEGORY_LABELS[event.category]].filter(Boolean).join(' · ');

      const titulo = document.createElement('span');
      titulo.className = 'fuera-evento-titulo';
      titulo.textContent = event.title;

      enlace.append(meta, titulo);
      if (event.location) {
        const lugar = document.createElement('span');
        lugar.className = 'fuera-evento-lugar';
        lugar.textContent = event.location;
        enlace.append(lugar);
      }
      item.append(enlace);
      lista.append(item);
    }
    seccion.hidden = false;
  } catch {
    // Sin eventos a la vista; el resto de la pagina sirve igual.
  }
})();
