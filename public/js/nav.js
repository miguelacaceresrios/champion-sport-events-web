// Una visita por pagina en cada sesion del navegador (D79): solo la pagina y de que
// sitio llego. Nada de cookies ni de quien entro.
(function contarVisita() {
  const ruta = window.location.pathname;
  if (!/^\/(eventos(\/\d+)?|novedades(\/\d+)?|organizadores)?$/.test(ruta)) return;
  // El enlace compartido desde el panel dice de donde viene (D82). Se quita de la
  // barra: si la persona lo vuelve a compartir, no arrastra el origen de otro.
  let origen = '';
  try {
    const url = new URL(window.location.href);
    origen = url.searchParams.get('origen') || '';
    if (origen) {
      url.searchParams.delete('origen');
      history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {
    origen = '';
  }
  try {
    if (sessionStorage.getItem(`visita:${ruta}`)) return;
    sessionStorage.setItem(`visita:${ruta}`, '1');
  } catch {
    // Sin ese almacenamiento (ventana privada), cuenta igual.
  }
  let referente = '';
  try {
    if (document.referrer) referente = new URL(document.referrer).hostname;
  } catch {
    referente = '';
  }
  if (referente === window.location.hostname) referente = '';
  fetch('api/visita', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ruta, referente, origen }),
  }).catch(() => {});
})();

// Enlaces de la cuenta segun el rol. Se arman dos veces: una para el header de
// escritorio y otra para el menu movil, donde en pantallas chicas no caben en
// la barra (con cuatro enlaces el header se desbordaba y cortaba "Cerrar sesion").
function accountItems(user) {
  if (!user) {
    return [navLink('/entrar', 'Iniciar sesión'), navLink('/registro', 'Crear cuenta', 'nav-link--strong')];
  }
  const items = [];
  if (user.role === 'empresa' || user.role === 'root') items.push(navLink('/panel', 'Panel'));
  if (user.role === 'root') items.push(navLink('/admin', 'Admin'));
  items.push(navLink('/mi-cuenta', 'Mi cuenta'));

  const logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'nav-link nav-link--strong';
  logoutBtn.textContent = 'Cerrar sesión';
  logoutBtn.addEventListener('click', async () => {
    logoutBtn.disabled = true;
    try {
      await apiRequest('api/auth/logout', { method: 'POST' });
    } finally {
      window.location.href = '/';
    }
  });
  items.push(logoutBtn);
  return items;
}

(async function initNav() {
  const mount = document.getElementById('nav-actions');
  if (!mount) return;

  let session = null;
  try {
    session = await sesionActual();
  } catch {
    session = { user: null };
  }

  mount.replaceChildren(...accountItems(session.user));

  const mobileNav = document.getElementById('main-nav');
  if (mobileNav) {
    const extra = document.createElement('div');
    extra.className = session.user ? 'nav-mobile-actions con-sesion' : 'nav-mobile-actions';
    extra.append(...accountItems(session.user));
    mobileNav.append(extra);
  }
})();

// La pagina actual se marca igual que en los enlaces de la izquierda: antes
// en "Mi cuenta" o en el panel nada decia donde estabas.
function navLink(href, label, variant) {
  const a = document.createElement('a');
  a.href = href;
  a.className = variant ? `nav-link ${variant}` : 'nav-link';
  a.textContent = label;
  if (window.location.pathname === href) a.setAttribute('aria-current', 'page');
  return a;
}

(function initBrandFallback() {
  const logo = document.querySelector('.brand-logo');
  const brand = document.querySelector('.brand');
  if (!logo || !brand) return;
  logo.addEventListener('error', () => {
    logo.remove();
    brand.textContent = 'Champion Sport Events';
    brand.classList.add('brand--text');
  }, { once: true });
})();

(function initNavToggle() {
  const toggle = document.getElementById('nav-toggle');
  const nav = document.getElementById('main-nav');
  if (!toggle || !nav) return;

  // Lo de atras queda quieto: ni se desliza ni se llega con el teclado.
  const detras = [...document.querySelectorAll('main, .site-footer')];
  function trabar(si) {
    document.documentElement.classList.toggle('menu-abierto', si);
    detras.forEach((parte) => { parte.inert = si; });
  }

  function close() {
    trabar(false);
    nav.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Abrir menú');
  }
  function open() {
    trabar(true);
    nav.classList.add('is-open');
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', 'Cerrar menú');
  }

  toggle.addEventListener('click', () => {
    if (nav.classList.contains('is-open')) close();
    else open();
  });

  nav.addEventListener('click', (e) => {
    if (e.target.tagName === 'A') close();
  });

  // Tocar fuera del menu lo cierra, como en cualquier app. Antes habia que
  // volver a buscar el boton de arriba.
  document.addEventListener('click', (e) => {
    if (!nav.classList.contains('is-open')) return;
    if (!nav.contains(e.target) && !toggle.contains(e.target)) close();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !nav.classList.contains('is-open')) return;
    close();
    toggle.focus();
  });

  // Al girar la tableta el menu vuelve a la barra, y al volver con "atras" no queda abierto.
  window.matchMedia('(min-width: 1001px)').addEventListener('change', close);
  window.addEventListener('pagehide', close);
})();
