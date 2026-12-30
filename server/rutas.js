// Las direcciones del sitio, sin ".html", como las de las webs grandes:
// /eventos/12 en vez de /event.html?id=12. Cada pagina sigue siendo un
// archivo de public/; esta tabla dice que direccion sirve cada uno, y es la
// unica lista: el servidor, la vista previa para compartir y el sitemap la
// leen de aqui.
//
// Las direcciones viejas (/event.html?id=12, /home.html...) redirigen para
// siempre (301) a las nuevas: los enlaces que ya circulan por WhatsApp o
// Instagram siguen funcionando (28 de octubre).
const config = require('./config');

const PAGINAS = [
  ['/', 'home.html'],
  ['/eventos', 'events.html'],
  ['/eventos/:id', 'event.html'],
  ['/novedades', 'novedades.html'],
  ['/novedades/:id', 'post.html'],
  ['/organizadores', 'organizadores.html'],
  ['/entrar', 'login.html'],
  ['/registro', 'register.html'],
  ['/recuperar', 'recuperar.html'],
  ['/mi-cuenta', 'account.html'],
  ['/panel', 'dashboard.html'],
  ['/admin', 'admin.html'],
  ['/inscritos/:id', 'inscritos.html'],
  ['/privacidad', 'privacidad.html'],
  ['/terminos', 'terminos.html'],
  ['/quejas', 'quejas.html'],
  ['/pago/listo', 'payment-success.html'],
  ['/pago/cancelado', 'payment-cancel.html'],
];

// El archivo de una direccion: '/eventos/12' -> { archivo: 'event.html', id: 12 }.
// null si no es una pagina (una imagen, un CSS, algo que no existe).
function paginaDe(pathname) {
  for (const [ruta, archivo] of PAGINAS) {
    if (ruta.endsWith('/:id')) {
      const base = ruta.slice(0, -'/:id'.length);
      if (pathname.startsWith(`${base}/`)) {
        const id = pathname.slice(base.length + 1);
        if (/^[1-9]\d{0,9}$/.test(id)) return { archivo, id: Number(id) };
      }
    } else if (pathname === ruta) {
      return { archivo, id: null };
    }
  }
  return null;
}

// La direccion nueva de un archivo con su id: ('event.html', 12) -> '/eventos/12'.
function rutaDe(archivo, id = null) {
  const conId = PAGINAS.find(([ruta, a]) => a === archivo && ruta.endsWith('/:id'));
  if (id !== null && conId) return `${conId[0].slice(0, -'/:id'.length)}/${id}`;
  const sinId = PAGINAS.find(([ruta, a]) => a === archivo && !ruta.endsWith('/:id'));
  return sinId ? sinId[0] : null;
}

// Si la direccion pedida es vieja o lleva una barra de mas, a donde
// redirigir (con el resto de la consulta, por ejemplo ?equipo=K7P2QX).
// null si esta bien como esta.
function redireccionDe(pathname, searchParams) {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    const sinBarra = pathname.replace(/\/+$/, '') || '/';
    return paginaDe(sinBarra) ? conConsulta(sinBarra, searchParams) : null;
  }
  const vieja = pathname.match(/^\/([\w-]+\.html)$/);
  if (!vieja) return null;
  const archivo = vieja[1];
  if (!PAGINAS.some(([, a]) => a === archivo)) return null;
  const resto = new URLSearchParams(searchParams);
  const id = resto.get('id');
  resto.delete('id');
  let destino = /^[1-9]\d{0,9}$/.test(id || '') ? rutaDe(archivo, Number(id)) : null;
  if (!destino) destino = rutaDe(archivo);
  // Sin un id valido, el detalle de un evento o una novedad lleva a su lista.
  if (!destino) destino = rutaDe({ 'event.html': 'events.html', 'post.html': 'novedades.html' }[archivo] || 'home.html');
  return conConsulta(destino, resto);
}

// Una sola direccion para el sitio: los subdominios del dominio principal
// (www., demo.) redirigen a APP_URL con la misma ruta. Con tres copias
// iguales, Google repartia la importancia entre ellas (28 de octubre). Solo
// en produccion: en este PC (localhost) no cambia nada.
function redireccionDeHost(host, rutaCompleta, { isProd = config.isProd, appUrl = config.appUrl } = {}) {
  if (!isProd) return null;
  const principal = new URL(appUrl);
  const pedido = String(host || '').toLowerCase().replace(/:\d+$/, '');
  if (!pedido || pedido === principal.hostname || !pedido.endsWith(`.${principal.hostname}`)) return null;
  return `${principal.origin}${rutaCompleta || '/'}`;
}

function conConsulta(ruta, params) {
  const consulta = new URLSearchParams(params).toString();
  return consulta ? `${ruta}?${consulta}` : ruta;
}

module.exports = { PAGINAS, paginaDe, rutaDe, redireccionDe, redireccionDeHost };
