(async function initPostDetail() {
  const postId = idDeLaRuta();
  const section = document.getElementById('post-section');
  const notFound = document.getElementById('not-found-section');

  if (!postId) {
    notFound.hidden = false;
    return;
  }

  let post;
  try {
    ({ post } = await apiRequest(`api/posts/${encodeURIComponent(postId)}`));
  } catch {
    notFound.hidden = false;
    return;
  }

  document.title = `${post.title} — Champion Sport Events`;
  document.getElementById('post-meta').textContent = formatDayMonth(sqlToIso(post.created_at));
  document.getElementById('post-title').textContent = post.title;
  document.getElementById('post-author').textContent = post.author_name ? `Por ${post.author_name}` : '';
  document.getElementById('post-body').textContent = post.body;
  if (post.link_url) {
    const enlace = document.getElementById('post-link');
    enlace.href = post.link_url;
    const host = new URL(post.link_url).hostname.replace(/^www\./, '');
    const red = { 'instagram.com': 'Instagram', 'tiktok.com': 'TikTok', 'youtube.com': 'YouTube', 'youtu.be': 'YouTube', 'facebook.com': 'Facebook' }[host];
    enlace.textContent = red ? `Ver en ${red}` : 'Abrir la publicación';
    enlace.hidden = false;
  }

  // Un video de las redes va en su reproductor, en lugar de la portada.
  const rep = post.link_url ? reproductorDe(post.link_url) : null;
  if (rep) {
    const caja = document.getElementById('post-video');
    caja.style.aspectRatio = String(rep.proporcion);
    if (rep.proporcion < 1) caja.classList.add('post-video--vertical');
    caja.append(crearReproductor(rep, post.title));
    caja.hidden = false;
  }

  const imageBox = document.getElementById('post-image');
  if (post.image_url && !rep) {
    const img = document.createElement('img');
    img.src = post.image_url;
    img.alt = '';
    img.onerror = () => { imageBox.hidden = true; };
    imageBox.append(img);
    imageBox.hidden = false;
  }

  section.hidden = false;

  // Las dos que siguen a esta en la lista; despues de la ultima, las primeras.
  apiRequest('api/posts').then(({ posts }) => {
    const aqui = posts.findIndex((p) => p.id === post.id);
    const otras = [...posts.slice(aqui + 1), ...posts.slice(0, Math.max(aqui, 0))]
      .filter((p) => p.image_url && !p.link_url && !p.evento_id).slice(0, 2);
    if (!otras.length) return;
    document.getElementById('post-mas-lista').append(...otras.map((p) => {
      const a = document.createElement('a');
      a.href = `/novedades/${encodeURIComponent(p.id)}`;
      const img = Object.assign(document.createElement('img'), { src: p.image_url, alt: '', loading: 'lazy' });
      const titulo = document.createElement('strong');
      titulo.textContent = p.title;
      a.append(img, titulo);
      return a;
    }));
    document.getElementById('post-mas').hidden = false;
  }).catch(() => {});

  // El cierre invita al evento mas cercano (la lista viene por fecha): su
  // nombre y su fecha.
  try {
    const { events } = await apiRequest('api/events');
    const proximo = events[0];
    if (!proximo) return;
    document.getElementById('post-cta-texto').textContent = `${proximo.title} · ${formatWeekday(proximo.starts_at, { year: false })}`;
    const boton = document.getElementById('post-cta-btn');
    boton.href = `/eventos/${encodeURIComponent(proximo.id)}`;
    boton.textContent = inscripcionesAbiertas(proximo) ? 'Inscribirme' : 'Ver evento';
    document.getElementById('post-cta').hidden = false;
  } catch {
    // Sin la lista de eventos la nota se lee igual, sin el cierre.
  }
})();
