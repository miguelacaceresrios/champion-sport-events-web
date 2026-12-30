// Novedades: la mas nueva en grande y las demas en dos columnas (D99). Debajo de cada foto
// va lo justo, siempre a la vista (css/13-novedades.css). Primero los avisos
// de js/avisos.js, despues las novedades en el orden del servidor: las que se
// pusieron primero y luego de la mas nueva a la mas vieja (D73). Una novedad que
// viene de un enlace (Instagram, TikTok, YouTube, la pagina de un negocio; D55)
// abre esa publicacion, y la que lleva a un evento, su pagina.

function nodo(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function crearInfo({ kicker, titulo, texto, nota, accion }) {
  const info = nodo('div', 'nov-info');
  info.append(nodo('span', 'nov-kicker', kicker), nodo('h2', 'nov-title', titulo));
  if (texto) info.append(nodo('p', 'nov-text', texto));
  if (nota) info.append(nodo('p', 'nov-note', nota));
  if (accion) info.append(accion);
  return info;
}

// Noticia sin foto: una portada con la fecha y el titulo en grande, para que
// en la galeria se vea como un afiche y no como un hueco con un icono.
function crearPortada(titulo, fecha) {
  const portada = nodo('div', 'nov-cover');
  portada.append(nodo('span', 'nov-cover-date', fecha), nodo('span', 'nov-cover-title', titulo));
  return portada;
}

// Solo la primera se pide de una, antes que todo: es la que se ve al entrar.
// Las demas, al acercarse. Antes se pedian las cuatro primeras juntas y en un
// celular con 4G lento se repartian la conexion: la primera tardaba 4 s.
let imagenesPedidas = 0;

function crearImagen(src, { ancho, alto, alt = '' } = {}) {
  const img = nodo('img', 'nov-img');
  img.src = src;
  img.alt = alt;
  const primera = imagenesPedidas === 0;
  img.loading = primera ? 'eager' : 'lazy';
  if (primera) img.fetchPriority = 'high';
  imagenesPedidas += 1;
  img.decoding = 'async';
  // Con las medidas el mosaico no salta mientras cargan las fotos.
  if (ancho && alto) {
    img.width = ancho;
    img.height = alto;
  }
  return img;
}

// Los videos andan solos, sin sonido y en bucle, solo mientras se ven: fuera
// de pantalla se pausan y no gastan datos. Hasta acercarse no se baja nada,
// solo la portada. Quien pidio menos movimiento los ve quietos, con controles.
const sinMovimiento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const vigiaVideos = 'IntersectionObserver' in window && !sinMovimiento
  ? new IntersectionObserver((entradas) => {
    for (const { target, isIntersecting } of entradas) {
      if (isIntersecting) target.play().catch(() => {});
      else target.pause();
    }
  }, { threshold: 0.5 })
  : null;

function crearVideo(aviso, { conSonido }) {
  const video = nodo('video', 'nov-video');
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', '');
  video.preload = 'none';
  if (aviso.imagen) video.poster = aviso.imagen;
  if (aviso.ancho && aviso.alto) {
    video.width = aviso.ancho;
    video.height = aviso.alto;
  }
  video.src = aviso.video;
  video.setAttribute('aria-label', aviso.alt || aviso.titulo);
  if (vigiaVideos) vigiaVideos.observe(video);
  else video.controls = true;
  // En una ficha que no lleva a ningun lado, tocar el video prende o apaga el
  // sonido (la ficha lo dice debajo).
  if (conSonido && vigiaVideos) {
    video.addEventListener('click', () => {
      video.muted = !video.muted;
      if (video.paused) video.play().catch(() => {});
    });
  }
  return video;
}

// Un aviso de un evento es todo un enlace a la pagina del evento: un clic en
// cualquier parte y listo, sin boton. Si el evento todavia no existe, la
// imagen abre el afiche completo en otra pestaña y el boton es el enlace del
// aviso, si tiene. Un aviso con video sin evento no lleva a ningun lado: el
// video se mira ahi mismo.
function crearTileAviso(aviso, eventos) {
  const id = aviso.evento ? eventos.get(aviso.evento.trim().toLowerCase()) : null;
  const info = { kicker: aviso.etiqueta, titulo: aviso.titulo, texto: aviso.texto, nota: aviso.nota };

  if (id) {
    const tile = nodo('a', 'nov-tile nov-tile--aviso');
    tile.href = `/eventos/${encodeURIComponent(id)}`;
    tile.append(aviso.video ? crearVideo(aviso, { conSonido: false }) : crearImagen(aviso.imagen, aviso), crearInfo(info));
    return tile;
  }

  let accion = null;
  if (aviso.enlace) {
    accion = nodo('a', 'nov-more', aviso.enlace.texto);
    accion.href = aviso.enlace.href;
    if (/^https?:/i.test(aviso.enlace.href)) {
      accion.target = '_blank';
      accion.rel = 'noopener noreferrer';
    }
  }

  const tile = nodo('article', 'nov-tile nov-tile--aviso');
  if (aviso.video) {
    tile.classList.add('nov-tile--video');
    const nota = vigiaVideos ? [aviso.nota, 'Toca el video para escucharlo.'].filter(Boolean).join(' ') : aviso.nota;
    tile.append(crearVideo(aviso, { conSonido: true }), crearInfo({ ...info, nota, accion }));
    return tile;
  }

  const media = nodo('a', 'nov-media');
  media.href = aviso.imagen;
  media.target = '_blank';
  media.rel = 'noopener';
  media.setAttribute('aria-label', `Ver el afiche de ${aviso.titulo}`);
  media.append(crearImagen(aviso.imagen, aviso));
  tile.append(media, crearInfo({ ...info, accion }));
  return tile;
}

// La red de un enlace, como la gente la nombra.
const REDES = [
  ['Instagram', /(^|\.)instagram\.com$/],
  ['TikTok', /(^|\.)tiktok\.com$/],
  ['YouTube', /(^|\.)(youtube\.com|youtu\.be)$/],
  ['Facebook', /(^|\.)(facebook\.com|fb\.watch)$/],
];
function redDe(enlace) {
  try {
    const host = new URL(enlace).hostname.toLowerCase();
    return (REDES.find(([, re]) => re.test(host)) || [null])[0];
  } catch {
    return null;
  }
}

// --- Videos (D61) -----------------------------------------------------------
// La ficha de un video de las redes es su portada con el boton de reproducir.
// Al tocarla se abre encima el reproductor oficial de su red, grande, y al
// cerrarlo se quita: asi deja de sonar. Las fichas no cargan ningun
// reproductor: solo el que se abre.
let dialogo = null;

function abrirReproductor(post, rep) {
  if (!dialogo) {
    dialogo = nodo('dialog', 'reproductor');
    dialogo.addEventListener('close', () => dialogo.replaceChildren());
    // Tocar fuera del video tambien lo cierra.
    dialogo.addEventListener('click', (e) => { if (e.target === dialogo) dialogo.close(); });
    document.body.append(dialogo);
  }
  const ancho = `min(92vw, 960px, calc(74vh * ${rep.proporcion.toFixed(4)}))`;
  dialogo.style.width = ancho;
  dialogo.setAttribute('aria-label', `Video de ${rep.red}: ${post.title}`);
  const cabeza = nodo('div', 'reproductor-cabeza');
  const cerrar = nodo('button', 'reproductor-cerrar', 'Cerrar');
  cerrar.type = 'button';
  cerrar.addEventListener('click', () => dialogo.close());
  cabeza.append(nodo('p', 'reproductor-titulo', post.title), cerrar);
  const marco = nodo('div', 'reproductor-marco');
  marco.style.aspectRatio = String(rep.proporcion);
  const conSonido = reproductorDe(post.link_url, { autoplay: true });
  const iframe = crearReproductor(conSonido, post.title);
  iframe.loading = 'eager';
  marco.append(iframe);
  const enlace = nodo('a', 'reproductor-enlace', `Ver en ${rep.red}`);
  enlace.href = post.link_url;
  enlace.target = '_blank';
  enlace.rel = 'noopener noreferrer';
  dialogo.replaceChildren(cabeza, marco, enlace);
  dialogo.showModal();
  cerrar.focus();
}

function crearTileVideo(post, rep) {
  const tile = nodo('article', 'nov-tile nov-tile--video');
  const fecha = formatShortDate(sqlToIso(post.created_at));
  const media = nodo('button', 'nov-media nov-play-media');
  media.type = 'button';
  media.setAttribute('aria-label', `Ver el video de ${rep.red}: ${post.title}`);
  // Sin portada subida, una propia: "Video" arriba y la red abajo, sin el
  // titulo en grande (el boton de reproducir lo tapaba; va debajo con la fecha).
  const portada = () => {
    const p = nodo('div', 'nov-cover nov-cover--video');
    p.append(nodo('span', 'nov-cover-date', 'Video'), nodo('span', 'nov-cover-red', rep.red));
    return p;
  };
  if (post.image_url) {
    const img = crearImagen(post.image_url, { alt: '' });
    img.onerror = () => img.replaceWith(portada());
    media.append(img);
  } else {
    media.append(portada());
  }
  media.append(nodo('span', 'nov-play'));
  media.addEventListener('click', () => abrirReproductor(post, rep));
  const enlace = nodo('a', 'nov-more', `Ver en ${rep.red}`);
  enlace.href = post.link_url;
  enlace.target = '_blank';
  enlace.rel = 'noopener noreferrer';
  tile.append(media, crearInfo({ kicker: post.etiqueta || `Video de ${rep.red} · ${fecha}`, titulo: post.title, texto: post.excerpt, accion: enlace }));
  return tile;
}

function crearTilePost(post) {
  // Una que lleva a un evento es, como un aviso, todo un enlace a su pagina.
  const alEvento = Boolean(post.evento_id);
  const rep = post.link_url && !alEvento ? reproductorDe(post.link_url) : null;
  if (rep) return crearTileVideo(post, rep);
  const tile = nodo('a', alEvento ? 'nov-tile nov-tile--aviso' : 'nov-tile');
  const fecha = formatShortDate(sqlToIso(post.created_at));
  const red = post.link_url && !alEvento ? redDe(post.link_url) : null;
  if (alEvento) {
    tile.href = `/eventos/${encodeURIComponent(post.evento_id)}`;
  } else if (post.link_url) {
    // Abre la publicacion original: en el celular, en la app de la red.
    tile.href = post.link_url;
    tile.target = '_blank';
    tile.rel = 'noopener noreferrer';
  } else {
    tile.href = `/novedades/${encodeURIComponent(post.id)}`;
  }

  if (post.image_url) {
    const img = crearImagen(post.image_url, { alt: post.title });
    img.onerror = () => {
      tile.classList.add('nov-tile--portada');
      img.replaceWith(crearPortada(post.title, post.etiqueta || fecha));
    };
    tile.append(img);
  } else {
    tile.classList.add('nov-tile--portada');
    tile.append(crearPortada(post.title, post.etiqueta || fecha));
  }

  const accion = post.link_url ? (red ? `Ver en ${red}` : 'Abrir enlace') : 'Leer nota';
  tile.append(crearInfo({
    kicker: post.etiqueta || (red ? `${red} · ${fecha}` : fecha),
    titulo: post.title,
    texto: post.excerpt,
    accion: alEvento ? null : nodo('span', 'nov-more', accion),
  }));
  return tile;
}

// La primera abre la pagina en grande, a todo el ancho (D99). Las demas se reparten en dos
// columnas, por filas, para que la mas nueva quede arriba; en celular van una debajo de
// otra. Al cambiar el ancho se reparten las mismas fichas (los videos no se reinician).
const dosColumnas = window.matchMedia('(min-width: 700px)');

function acomodar(galeria, fichas) {
  const [principal, ...demas] = fichas;
  if (!principal) return;
  principal.classList.add('nov-tile--principal');
  const resto = nodo('div', 'nov-resto');
  const columnas = Array.from({ length: dosColumnas.matches ? 2 : 1 }, () => nodo('div', 'nov-col'));
  demas.forEach((ficha, i) => columnas[i % columnas.length].append(ficha));
  resto.append(...columnas);
  galeria.replaceChildren(principal, ...(demas.length ? [resto] : []));
}

(async function cargarNovedades() {
  const galeria = document.getElementById('galeria');
  const estado = document.getElementById('galeria-estado');

  // El afiche del primer aviso es lo primero que se ve: se empieza a bajar ya,
  // mientras llegan los eventos. Antes esperaba a la API y en un celular lento
  // aparecia casi un segundo despues.
  const primero = AVISOS.find(avisoVigente);
  if (primero?.imagen) {
    const precarga = new Image();
    precarga.fetchPriority = 'high';
    precarga.src = primero.imagen;
  }

  // Los eventos proximos, para que cada aviso lleve a la pagina de su evento.
  const [proximos, noticias] = await Promise.allSettled([apiRequest('api/events'), apiRequest('api/posts')]);
  const eventos = new Map(proximos.status === 'fulfilled'
    ? proximos.value.events.map((e) => [e.title.trim().toLowerCase(), e.id])
    : []);

  const avisos = AVISOS.filter(avisoVigente);
  const fichas = avisos.map((aviso) => crearTileAviso(aviso, eventos));

  if (noticias.status === 'fulfilled') {
    const { posts } = noticias.value;
    fichas.push(...posts.map(crearTilePost));
    if (!posts.length && !avisos.length) showGridMessage(estado, 'Todavía no hay novedades publicadas.');
  } else {
    showGridMessage(estado, 'No se pudieron cargar las noticias.');
  }

  acomodar(galeria, fichas);
  dosColumnas.addEventListener('change', () => acomodar(galeria, fichas));
  galeria.hidden = fichas.length === 0;
})();
