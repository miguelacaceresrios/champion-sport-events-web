// La camiseta oficial del evento, en la pagina del evento (D66). Como una
// pantalla de seleccion de personaje: el modelo sale en grande, de frente y de
// espalda, y al lado se elige modelo y talla y se paga con Mercado Pago. Se
// compra aparte de la inscripcion. Sin camiseta, o con el evento ya empezado, la
// seccion no sale.
(async function initCamiseta() {
  const seccion = document.getElementById('camiseta');
  const eventoId = idDeLaRuta();
  if (!seccion || !eventoId) return;

  let datos;
  try {
    datos = await apiRequest(`api/events/${encodeURIComponent(eventoId)}/camisetas`);
  } catch {
    return;
  }
  if (!datos.modelos.length || !datos.abiertas) return;

  const nodo = (tag, clase, texto) => {
    const n = document.createElement(tag);
    if (clase) n.className = clase;
    if (texto !== undefined) n.textContent = texto;
    return n;
  };
  const dinero = (centavos) => formatMoney(centavos, 'cop');
  const moverse = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const escena = document.getElementById('camiseta-escena');
  const frente = document.getElementById('camiseta-frente');
  const espalda = document.getElementById('camiseta-espalda');
  const form = document.getElementById('camiseta-compra');
  const error = document.getElementById('camiseta-error');
  const pagar = document.getElementById('camiseta-pagar');
  const cantidadTexto = document.getElementById('camiseta-cantidad');

  const estado = { modelo: datos.modelos[0], talla: null, cantidad: 1 };

  function pintarTotal() {
    const total = dinero(estado.modelo.precio_cents * estado.cantidad);
    document.getElementById('camiseta-total').textContent = total;
    pagar.textContent = `Pagar ${total}`;
    cantidadTexto.textContent = String(estado.cantidad);
    document.getElementById('camiseta-menos').disabled = estado.cantidad <= 1;
    document.getElementById('camiseta-mas').disabled = estado.cantidad >= datos.max;
  }

  function ponerImagen(img, foto, lado) {
    img.src = foto.src;
    img.width = foto.ancho;
    img.height = foto.alto;
    img.alt = `${estado.modelo.detalle}, ${lado}`;
  }

  // Al cambiar de modelo la prenda entra de lado, como al pasar de personaje.
  function pintarModelo({ animar = true } = {}) {
    const m = estado.modelo;
    seccion.style.setProperty('--camiseta-tinta', m.color);
    ponerImagen(frente, m.frente, 'de frente');
    ponerImagen(espalda, m.espalda, 'de espalda');
    if (animar && moverse) {
      frente.animate([{ opacity: 0, transform: 'translateX(-28px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
      espalda.animate([{ opacity: 0, transform: 'translateX(28px)' }, { opacity: 1, transform: 'none' }], { duration: 320, easing: 'ease-out' });
    }
    pintarTallas();
    pintarTotal();
  }

  const modelos = document.getElementById('camiseta-modelos');
  for (const [i, m] of datos.modelos.entries()) {
    const opcion = nodo('label', 'camiseta-opcion camiseta-opcion--modelo');
    const radio = nodo('input');
    radio.type = 'radio';
    radio.name = 'camiseta-modelo';
    radio.value = m.id;
    radio.checked = i === 0;
    radio.addEventListener('change', () => {
      estado.modelo = m;
      if (!m.tallas.includes(estado.talla) || m.agotadas.includes(estado.talla)) estado.talla = null;
      pintarModelo();
    });
    const cara = nodo('span');
    cara.append(nodo('strong', '', m.nombre), nodo('small', '', m.detalle), nodo('em', '', dinero(m.precio_cents)));
    opcion.append(radio, cara);
    modelos.append(opcion);
    // Que al cambiar de modelo la imagen ya este bajada.
    for (const foto of [m.frente, m.espalda]) new Image().src = foto.src;
  }

  function pintarTallas() {
    const tallas = document.getElementById('camiseta-tallas');
    tallas.replaceChildren(...estado.modelo.tallas.map((talla) => {
      const opcion = nodo('label', 'camiseta-opcion camiseta-opcion--talla');
      const radio = nodo('input');
      radio.type = 'radio';
      radio.name = 'camiseta-talla';
      radio.value = talla;
      radio.checked = talla === estado.talla;
      const agotada = estado.modelo.agotadas.includes(talla);
      radio.disabled = agotada;
      if (agotada) {
        opcion.classList.add('is-agotada');
        opcion.title = 'Agotada';
      }
      radio.addEventListener('change', () => {
        estado.talla = talla;
        error.hidden = true;
      });
      opcion.append(radio, nodo('span', '', talla));
      return opcion;
    }));
  }

  document.getElementById('camiseta-menos').addEventListener('click', () => {
    estado.cantidad = Math.max(1, estado.cantidad - 1);
    pintarTotal();
  });
  document.getElementById('camiseta-mas').addEventListener('click', () => {
    estado.cantidad = Math.min(datos.max, estado.cantidad + 1);
    pintarTotal();
  });

  function mostrarError(texto) {
    error.textContent = texto;
    error.hidden = false;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.hidden = true;
    if (!estado.talla) {
      mostrarError('Elige tu talla.');
      return;
    }
    const { user } = await sesionActual();
    if (!user) {
      window.location.href = `/entrar?next=${encodeURIComponent(window.location.pathname)}`;
      return;
    }
    pagar.disabled = true;
    pagar.textContent = 'Abriendo Mercado Pago…';
    try {
      const { url } = await apiRequest(`api/events/${encodeURIComponent(eventoId)}/camisetas`, {
        method: 'POST',
        body: { modelo: estado.modelo.id, talla: estado.talla, cantidad: estado.cantidad },
      });
      window.location.href = url;
    } catch (err) {
      mostrarError(err.message);
      pagar.disabled = false;
      pintarTotal();
    }
  });

  pintarModelo({ animar: false });
  seccion.hidden = false;

  // Quien ya dijo su talla en Mi cuenta la encuentra marcada (D77).
  sesionActual().then(async ({ user }) => {
    if (!user) return;
    const { profile } = await apiRequest('api/account/profile');
    const talla = profile.shirt_size;
    if (estado.talla || !estado.modelo.tallas.includes(talla) || estado.modelo.agotadas.includes(talla)) return;
    estado.talla = talla;
    pintarTallas();
  }).catch(() => {});

  // Del correo o de la pagina de pago se llega con #camiseta, y cuando el
  // navegador la busco la seccion todavia no se veia. Se baja cuando el evento
  // ya este pintado arriba: antes, quedaria corrido.
  function irALaVitrina() {
    const pagina = document.getElementById('event-section');
    if (!pagina.hidden) {
      seccion.scrollIntoView({ block: 'start' });
      return;
    }
    const vigia = new MutationObserver(() => {
      if (pagina.hidden) return;
      vigia.disconnect();
      seccion.scrollIntoView({ block: 'start' });
    });
    vigia.observe(pagina, { attributes: true, attributeFilter: ['hidden'] });
  }
  if (window.location.hash === '#camiseta') irALaVitrina();

  // --- Al volver de Mercado Pago ----------------------------------------------
  const params = new URLSearchParams(window.location.search);
  const vuelta = params.get('camiseta');
  if (!vuelta) return;
  history.replaceState(null, '', window.location.pathname);
  seccion.scrollIntoView({ block: 'start' });
  if (vuelta !== 'listo' || !params.get('payment_id')) {
    mostrarError('El pago no se completó y no se te cobró nada. Puedes intentarlo de nuevo.');
    return;
  }

  const resultado = document.getElementById('camiseta-resultado');
  const SELLOS = {
    pagada: ['Pagada', 'ok', 'Te la entregamos el día del evento. También está en Mi cuenta.'],
    pendiente: ['En proceso', 'proceso', 'Mercado Pago está procesando tu pago. Apenas se apruebe, tu camiseta queda pedida: no la pagues de nuevo.'],
    revisar: ['En revisión', 'proceso', 'Tu pago llegó, pero hay que revisarlo. Escríbenos por Instagram y lo resolvemos.'],
    rechazada: ['Rechazada', 'mal', 'Mercado Pago no aprobó el pago y no se te cobró nada. Puedes intentarlo de nuevo.'],
  };
  try {
    const { estado: como, pedido } = await apiRequest('api/camisetas/confirmar', { method: 'POST', body: { payment_id: params.get('payment_id') } });
    const [sello, tono, nota] = SELLOS[como] || SELLOS.rechazada;
    if (como === 'rechazada') {
      mostrarError(nota);
      return;
    }
    const boleta = crearBoleta({
      kicker: 'Tu camiseta',
      titulo: `${pedido.modelo_nombre} · talla ${pedido.size}`,
      fecha: pedido.starts_at,
      horaConfirmada: pedido.time_confirmed !== 0,
      lugar: pedido.location,
      filas: [['Cantidad', String(pedido.quantity)], ['Entrega', 'El día del evento']],
      total: dinero(pedido.amount_cents),
      sello,
      tonoSello: tono,
    });
    resultado.replaceChildren(boleta, nodo('p', 'camiseta-nota', nota));
    resultado.hidden = false;
    form.hidden = true;
  } catch (err) {
    mostrarError(err.message);
  }
})();
