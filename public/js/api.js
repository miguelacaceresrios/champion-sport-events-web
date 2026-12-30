// Llamadas a la API del sitio.
//
// El tiempo limite existe porque sin el, si el servidor deja de responder, la
// pagina se queda con el boton en "Procesando..." para siempre y la persona no
// sabe si pago o no. Mas vale un error claro.
const TIEMPO_LIMITE_MS = 20000;

// Solo en desarrollo. Abierta con Live Server de VS Code (puerto 55xx) o como
// archivo suelto, la pagina no tiene servidor detras: sin API no hay eventos,
// ni sesion, ni inscripciones, y todo se ve vacio y roto. Si el servidor de la
// web esta prendido se salta alla con la misma pagina; si no, se dice como
// prenderlo. Con el servidor de verdad (local o en produccion) no hace nada.
// El puerto es el PORT del .env.
const SERVIDOR_LOCAL = 'http://localhost:3000';

(function irAlServidorDeLaWeb() {
  const fuera = window.location.protocol === 'file:' || /^55\d\d$/.test(window.location.port);
  if (!fuera) return;
  const pagina = window.location.pathname.split('/').pop() || 'home.html';
  const destino = `${SERVIDOR_LOCAL}/${pagina}${window.location.search}${window.location.hash}`;

  function avisarSinServidor() {
    const aviso = document.createElement('div');
    aviso.className = 'dev-banner';
    aviso.setAttribute('role', 'alert');
    const titulo = document.createElement('strong');
    titulo.textContent = 'Esta página está abierta sin el servidor de la web.';
    const pasos = document.createElement('span');
    pasos.textContent = ' Live Server solo muestra los archivos: no carga eventos, ni sesión, ni inscripciones. En una terminal, dentro de la carpeta del proyecto, corre npm start y entra a ';
    const enlace = document.createElement('a');
    enlace.href = destino;
    enlace.textContent = SERVIDOR_LOCAL;
    aviso.append(titulo, pasos, enlace, '.');
    document.body.prepend(aviso);
  }

  fetch(`${SERVIDOR_LOCAL}/api/events`, { mode: 'no-cors', cache: 'no-store' })
    .then(() => window.location.replace(destino))
    .catch(avisarSinServidor);
})();

// El id de las paginas de detalle va en la direccion: /eventos/12,
// /novedades/3, /inscritos/12 (server/rutas.js).
function idDeLaRuta() {
  const m = window.location.pathname.match(/\/(\d+)\/?$/);
  return m ? m[1] : null;
}

// La sesion se pide una sola vez por pagina: la barra (nav.js) y la pagina la
// comparten. Antes cada pagina la pedia dos veces al cargar. Si falla, la
// siguiente vez se vuelve a pedir.
let sesionPedida = null;
function sesionActual() {
  if (!sesionPedida) {
    sesionPedida = apiRequest('api/auth/me').catch((err) => {
      sesionPedida = null;
      throw err;
    });
  }
  return sesionPedida;
}

async function apiRequest(path, options = {}) {
  const corte = new AbortController();
  const temporizador = setTimeout(() => corte.abort(), options.timeout || TIEMPO_LIMITE_MS);

  let res;
  try {
    res = await fetch(path, {
      method: options.method || 'GET',
      headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: corte.signal,
    });
  } catch (err) {
    // Sin conexion, o tardo demasiado. El mensaje tiene que servirle a quien
    // lo lee, no describir el error tecnico.
    throw new Error(
      err.name === 'AbortError'
        ? 'El servidor está tardando demasiado. Revisa tu conexión e inténtalo de nuevo.'
        : 'No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.'
    );
  } finally {
    clearTimeout(temporizador);
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (!res.ok) {
    throw new Error((data && data.error) || `Error ${res.status}`);
  }
  return data;
}

// La ayuda debajo del numero de documento: el pasaporte lleva letras, los
// demas solo numeros. Va en el registro y en Mi cuenta, que cargan este archivo.
function ayudaDocumento(tipo) {
  return tipo === 'PA' ? 'Letras y números, como aparecen en tu pasaporte.' : 'Solo los números, con o sin puntos.';
}
