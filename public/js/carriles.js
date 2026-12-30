// Los carriles de los eventos (D89): cada realizado y, en grande, el que sigue. En Inicio
// va solo el que sigue; en Eventos, todos. Los usan js/home.js y js/events.js.
const CUANTOS_REALIZADOS = 4;
// Ediciones de antes de la web, con lo que se sabe de cada una. Al publicar en el Panel un
// evento de ese año, sale el del Panel y no esta.
const EDICIONES = [
  {
    ano: 2025, title: 'Champion Fitness Festival 2025', image_url: 'images/festival-2025.webp',
    starts_at: '2025-10-05T12:00:00Z', location: 'Saravena, Arauca',
  },
  {
    ano: 2024, title: 'Champion Fitness Festival 2024', image_url: 'images/festival-2024.webp',
    starts_at: '2024-10-06T12:00:00Z', location: 'Parque del barrio Modelo, Saravena',
  },
  {
    ano: 2023, title: 'Champion Fitness Festival 2023', image_url: 'images/festival-2023.webp',
    starts_at: '2023-10-15T12:00:00Z', location: 'Parque del barrio Modelo, Saravena',
  },
  {
    ano: 2022, title: 'Champion Fitness Festival 2022', image_url: 'images/festival-2022.webp',
    starts_at: '2022-12-03T12:00:00Z', dias: '3 y 4 de diciembre', location: 'Coliseo Simón Bolívar',
  },
];

function nodoDe(tag, clase, texto) {
  const nodo = document.createElement(tag);
  if (clase) nodo.className = clase;
  if (texto) nodo.textContent = texto;
  return nodo;
}

const anoDe = (event) => event.ano || anoColombia(event.starts_at);

function carrilRealizado(event) {
  const carril = nodoDe(event.id ? 'a' : 'article', 'ano');
  if (event.id) carril.href = `/eventos/${encodeURIComponent(event.id)}`;
  const textos = nodoDe('span', 'ano-texto');
  textos.append(nodoDe('b', '', String(anoDe(event))), nodoDe('strong', '', event.title));
  if (event.starts_at) {
    const dia = event.dias || new Date(event.starts_at).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', timeZone: ZONA });
    textos.append(nodoDe('span', '', [dia, event.location].filter(Boolean).join(' · ')));
  }
  carril.append(createEventImage(event, 'ano-foto'), textos);
  return carril;
}

// Los realizados del Panel y las ediciones que no estan en el, de la mas nueva a la mas vieja.
function edicionesAnteriores(realizados) {
  const enPanel = new Set(realizados.map(anoDe));
  return [...realizados, ...EDICIONES.filter((e) => !enPanel.has(e.ano))].sort((a, b) => anoDe(b) - anoDe(a));
}

function carrilQueSigue(event) {
  const carril = nodoDe('article', 'ano ano--sigue');
  const textos = nodoDe('div', 'ano-sigue');
  textos.append(nodoDe('p', 'ano-kicker', 'La próxima'), nodoDe('h3', '', event.title));
  if (event.description) textos.append(nodoDe('p', '', excerpt(event.description, 150)));
  const abierto = inscripcionesAbiertas(event) && spotsLeft(event) !== 0;
  const ir = nodoDe('a', 'btn btn-primary btn-lg', abierto ? 'Inscribirme' : 'Ver evento');
  ir.href = `/eventos/${encodeURIComponent(event.id)}`;
  textos.append(datosDestacado(event, `${formatWeekday(event.starts_at)} · ${eventTime(event)}`), precioDestacado(event), ir);
  const foto = createEventImage(event, 'ano-foto');
  const img = foto.querySelector('img');
  if (img) img.alt = `Afiche de ${event.title}`;
  carril.append(foto, textos);
  return carril;
}

function pintarCarriles(fila, sigue, realizados = []) {
  if (realizados.length) {
    const antes = nodoDe('div', 'anos-antes');
    antes.append(...realizados.map(carrilRealizado));
    fila.append(antes);
  }
  if (sigue) fila.append(carrilQueSigue(sigue));
}
