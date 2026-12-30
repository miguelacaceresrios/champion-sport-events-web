// Lo que se puede saber de un enlace para armar una ficha de Novedades (D55):
// de que red es, un titulo y una imagen. YouTube y TikTok lo dan por oEmbed;
// una pagina cualquiera (la de un negocio, una nota de prensa), por sus
// etiquetas Open Graph. Instagram y Facebook casi nunca dejan leer nada sin
// una app aprobada por Meta: ahi la foto la sube quien publica.
//
// El servidor va a buscar una direccion que escribio alguien. Por eso: solo
// https, solo direcciones publicas (nunca la red de la casa ni este mismo PC),
// tiempo y tamaño limitados, y a lo sumo 3 redirecciones, cada una revisada
// igual. Solo lo pueden usar el organizador y el admin.
const dns = require('node:dns').promises;
const net = require('node:net');
const { AppError } = require('./errors');
const { tipoDeImagen } = require('./imagenes');

const FUENTES = [
  ['instagram', /(^|\.)instagram\.com$/],
  ['tiktok', /(^|\.)tiktok\.com$/],
  ['youtube', /(^|\.)(youtube\.com|youtu\.be)$/],
  ['facebook', /(^|\.)(facebook\.com|fb\.watch)$/],
];

function fuenteDe(url) {
  const host = new URL(url).hostname.toLowerCase();
  return (FUENTES.find(([, re]) => re.test(host)) || ['web'])[0];
}

// El enlace tal como se guarda, o un error que se le puede mostrar a quien
// lo pego.
function enlaceValido(texto) {
  if (typeof texto !== 'string' || !texto.trim() || texto.length > 500) {
    throw new AppError(400, 'Pega el enlace completo de la publicación.');
  }
  let url;
  try {
    url = new URL(texto.trim());
  } catch {
    throw new AppError(400, 'Ese enlace no es válido. Cópialo completo, con https://.');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new AppError(400, 'El enlace tiene que empezar con https://.');
  }
  return url.toString();
}

// La red de la casa, este mismo PC y los rangos reservados. BlockList tambien
// reconoce una IPv4 escrita como IPv6 (::ffff:7f00:1 es 127.0.0.1): comparar el
// texto de la direccion no la veia.
const PRIVADAS = new net.BlockList();
[['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]]
  .forEach(([red, bits]) => PRIVADAS.addSubnet(red, bits, 'ipv4'));
[['::', 96], ['64:ff9b::', 96], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]]
  .forEach(([red, bits]) => PRIVADAS.addSubnet(red, bits, 'ipv6'));

function esPrivada(ip) {
  const limpia = ip.split('%')[0];
  return PRIVADAS.check(limpia, net.isIPv6(limpia) ? 'ipv6' : 'ipv4');
}

async function revisarDestino(url) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const direcciones = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true }).catch(() => []);
  if (!direcciones.length) throw new AppError(400, 'No encontramos ese sitio. Revisa el enlace.');
  if (direcciones.some((d) => esPrivada(d.address))) throw new AppError(400, 'Ese enlace no se puede abrir desde aquí.');
}

const AGENTE = 'Mozilla/5.0 (compatible; ChampionSportEvents/1.0; +https://championsportevents.com)';

async function traer(url, { maxBytes, aceptar }) {
  let actual = url;
  for (let saltos = 0; saltos <= 3; saltos += 1) {
    await revisarDestino(actual);
    const res = await fetch(actual, {
      redirect: 'manual',
      headers: { 'User-Agent': AGENTE, Accept: aceptar, 'Accept-Language': 'es-CO,es;q=0.9' },
      signal: AbortSignal.timeout(8_000),
    });
    const destino = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && destino) {
      await res.body?.cancel();
      actual = enlaceValido(new URL(destino, actual).toString());
      continue;
    }
    if (!res.ok || Number(res.headers.get('content-length') || 0) > maxBytes) {
      await res.body?.cancel();
      throw new Error(`HTTP ${res.status}`);
    }
    const partes = [];
    let total = 0;
    for await (const parte of res.body) {
      total += parte.length;
      if (total > maxBytes) throw new Error('demasiado grande');
      partes.push(parte);
    }
    return { cuerpo: Buffer.concat(partes), url: actual };
  }
  throw new Error('demasiadas redirecciones');
}

const entidades = (t) => t.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

function etiquetaMeta(html, nombres) {
  for (const nombre of nombres) {
    const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${nombre}["'][^>]*content=["']([^"']+)["']`, 'i'))
      || html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${nombre}["']`, 'i'));
    if (m) return entidades(m[1]);
  }
  return null;
}

const OEMBED = {
  youtube: 'https://www.youtube.com/oembed?format=json&url=',
  tiktok: 'https://www.tiktok.com/oembed?url=',
};
const TITULO_DE_RED = /^(instagram|facebook|tiktok( - make your day)?|youtube|log ?in\b.*|inicia(r)? sesi[oó]n\b.*)$/i;

// { fuente, titulo, imagen } con imagen como data: URL (el navegador la achica
// y la sube como cualquier foto) o null. Un enlace mal escrito o a una
// direccion privada es un error; que la red no deje leer nada no lo es.
async function vistaPrevia(texto) {
  const url = enlaceValido(texto);
  const fuente = fuenteDe(url);
  await revisarDestino(url);

  let titulo = null;
  let imagenes = [];
  try {
    if (OEMBED[fuente]) {
      const { cuerpo } = await traer(OEMBED[fuente] + encodeURIComponent(url), { maxBytes: 200_000, aceptar: 'application/json' });
      const datos = JSON.parse(cuerpo.toString('utf8'));
      titulo = datos.title || null;
      if (datos.thumbnail_url) {
        // De YouTube, la grande sin franjas negras si existe; si no, la normal.
        imagenes = fuente === 'youtube'
          ? [datos.thumbnail_url.replace(/\/hqdefault\.jpg$/, '/maxresdefault.jpg'), datos.thumbnail_url]
          : [datos.thumbnail_url];
      }
    } else {
      const { cuerpo, url: final } = await traer(url, { maxBytes: 1_500_000, aceptar: 'text/html' });
      const html = cuerpo.toString('utf8');
      const etiquetaTitulo = html.match(/<title[^>]*>([^<]{1,300})<\/title>/i);
      titulo = etiquetaMeta(html, ['og:title', 'twitter:title']) || (etiquetaTitulo ? entidades(etiquetaTitulo[1]) : null);
      const img = etiquetaMeta(html, ['og:image', 'og:image:url', 'og:image:secure_url', 'twitter:image']);
      if (img) imagenes = [new URL(img, final).toString()];
    }
  } catch (err) {
    console.warn(`[novedades] no se pudo leer ${new URL(url).hostname}: ${err.message}`);
  }

  let imagen = null;
  for (const candidata of imagenes) {
    try {
      const { cuerpo } = await traer(enlaceValido(candidata), { maxBytes: 8 * 1024 * 1024, aceptar: 'image/*' });
      const mime = tipoDeImagen(cuerpo);
      if (mime) {
        imagen = `data:${mime};base64,${cuerpo.toString('base64')}`;
        break;
      }
    } catch {
      // Se prueba la siguiente; sin ninguna, la foto la sube quien publica.
    }
  }
  // "Instagram" o "Iniciar sesion" es la pagina de entrada de la red, no el
  // titulo de la publicacion: mejor que lo escriba quien publica.
  if (titulo && TITULO_DE_RED.test(titulo.trim())) titulo = null;
  return { fuente, titulo: titulo ? titulo.slice(0, 200) : null, imagen };
}

module.exports = { vistaPrevia, enlaceValido, fuenteDe };
