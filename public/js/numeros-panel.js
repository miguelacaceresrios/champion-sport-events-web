// Los numeros de un evento en el panel (D82): la mesa de control (Panel) y la pestaña
// "Cómo va" de Inscritos los arman con estas piezas, a partir de
// /api/events/:id/numeros. charts.js dibuja; aqui va lo que se dice y en que orden.

function nodoNumeros(tag, clase, texto) {
  const n = document.createElement(tag);
  if (clase) n.className = clase;
  if (texto !== undefined) n.textContent = texto;
  return n;
}

// "7 de 30 equipos. Faltan 23 en 37 días: unos 5 por semana."
function textoDelCamino(c) {
  const [uno, varios] = c.unidad === 'equipos' ? ['equipo', 'equipos'] : ['persona', 'personas'];
  if (!c.meta) return `${cuentaTexto(c.total, `${uno} pagado`, `${varios} pagados`)}.`;
  const faltan = c.meta - c.total;
  const base = `${c.total} de ${c.meta} ${varios}.`;
  if (faltan <= 0) return `${base} Se llenó el cupo.`;
  if (c.dias_para_cierre <= 0) return `${base} Las inscripciones cierran hoy.`;
  const falta = faltan === 1 ? 'Falta 1' : `Faltan ${faltan}`;
  const dias = cuentaTexto(c.dias_para_cierre, 'día', 'días');
  if (c.dias_para_cierre < 7) return `${base} ${falta} en ${dias}.`;
  const porSemana = Math.ceil(faltan / (c.dias_para_cierre / 7));
  return `${base} ${falta} en ${dias}: unos ${porSemana} por semana.`;
}

// Los pasos de la visita al pago, con lo que quedo en el camino.
function pasosDelEmbudo(e, unidad) {
  const notas = [
    e.en_proceso ? `${e.en_proceso} en proceso` : '',
    e.rechazados ? `${cuentaTexto(e.rechazados, 'rechazado', 'rechazados')} por Mercado Pago` : '',
    e.a_medias ? `${e.a_medias} a medias` : '',
    e.a_mano ? `más ${cuentaTexto(e.a_mano, 'agregado', 'agregados')} a mano` : '',
  ].filter(Boolean).join(' · ');
  return [
    { label: 'Entraron a la página', value: e.visitas, nota: e.visitas_desde ? `Contadas desde el ${formatDia(e.visitas_desde)}` : '' },
    { label: 'Empezaron a inscribirse', value: e.empezaron },
    { label: unidad === 'equipos' ? 'Pagaron (equipos)' : 'Pagaron', value: e.pagaron, nota: notas },
  ];
}

// "Desde el 1 de nov.: 108 entraron · 8 empezaron a inscribirse · 6 pagaron", para la mesa.
function embudoCorto(e) {
  const pagaron = `${formatCount(e.pagaron)} pagaron${e.a_mano ? ` (y ${formatCount(e.a_mano)} a mano)` : ''}`;
  const desde = e.visitas_desde ? `Desde el ${formatDia(e.visitas_desde).replace(/ de \d{4}$/, '')}: ` : '';
  return `${desde}${formatCount(e.visitas)} entraron · ${formatCount(e.empezaron)} empezaron a inscribirse · ${pagaron}.`;
}

// Las graficas miden su ancho al dibujarse: se dibujan cuando el contenedor ya se ve
// (una pestaña o una pagina escondida mide 0) y otra vez si cambia de ancho, al girar
// el celular por ejemplo.
function dibujarAlVer(contenedor, dibujar) {
  let ancho = 0;
  const revisar = () => {
    const nuevo = Math.round(contenedor.clientWidth);
    if (!nuevo || Math.abs(nuevo - ancho) < 8) return;
    ancho = nuevo;
    dibujar();
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(revisar).observe(contenedor);
  revisar();
  if (!ancho && typeof ResizeObserver !== 'function') dibujar();
}

// --- Lo nuevo desde la ultima entrada -------------------------------------------------
// El navegador guarda cuando se entro por ultima vez al panel, por evento. En la misma
// sesion se sigue mostrando lo mismo: recargar no lo borra.
function ultimaEntrada(eventoId) {
  const clave = `panel-visto:${eventoId}`;
  let desde = '';
  try {
    desde = sessionStorage.getItem(clave);
    if (desde === null) {
      desde = localStorage.getItem(clave) || '';
      sessionStorage.setItem(clave, desde);
    }
    localStorage.setItem(clave, new Date().toISOString());
  } catch {
    desde = '';
  }
  return desde || '';
}

function textoDeLoNuevo(n, habiaEntrado) {
  const fecha = new Date(n.desde).toLocaleString('es-CO', {
    weekday: 'long', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota',
  });
  const cuando = habiaEntrado ? `Desde tu última entrada (${fecha})` : 'En las últimas 24 horas';
  const cosas = [];
  if (n.equipos !== null) {
    if (n.equipos) cosas.push(cuentaTexto(n.equipos, 'equipo nuevo', 'equipos nuevos'));
    const integrantes = n.personas - n.equipos;
    if (integrantes > 0) cosas.push(`${cuentaTexto(integrantes, 'integrante entró', 'integrantes entraron')} a su equipo`);
  } else if (n.personas) {
    cosas.push(cuentaTexto(n.personas, 'persona nueva', 'personas nuevas'));
  }
  if (n.camisetas) cosas.push(cuentaTexto(n.camisetas, 'camiseta pagada', 'camisetas pagadas'));
  if (n.sin_pagar) cosas.push(cuentaTexto(n.sin_pagar, 'pago a medias o rechazado', 'pagos a medias o rechazados'));
  if (n.quejas) cosas.push(cuentaTexto(n.quejas, 'queja nueva', 'quejas nuevas'));
  return { cuando, cosas };
}

function pintarLoNuevo(mount, n, habiaEntrado) {
  const { cuando, cosas } = textoDeLoNuevo(n, habiaEntrado);
  mount.replaceChildren(nodoNumeros('strong', '', `${cuando}:`), ` ${cosas.length ? cosas.join(' · ') : 'nada nuevo'}.`);
  mount.classList.toggle('is-nada', !cosas.length);
  mount.hidden = false;
}

// --- Enlaces para compartir --------------------------------------------------------
// Cada red con su enlace: asi sus visitas se cuentan aparte (D82). WhatsApp abre el
// chat con el mensaje listo; las demas copian el enlace. El QR del afiche se descarga.
const REDES_PARA_COMPARTIR = [['instagram', 'Instagram'], ['facebook', 'Facebook'], ['tiktok', 'TikTok']];

function enlaceParaCompartir(evento, origen) {
  return `${window.location.origin}/eventos/${encodeURIComponent(evento.id)}?origen=${origen}`;
}

function bloqueCompartir(evento) {
  const caja = nodoNumeros('div', 'compartir');
  caja.append(
    nodoNumeros('h4', 'compartir-titulo', 'Compartir el evento'),
    nodoNumeros('p', 'compartir-nota', 'WhatsApp abre el chat con el mensaje listo; Instagram, Facebook y TikTok copian su enlace. Cada uno cuenta sus visitas aparte.'),
  );
  const botones = nodoNumeros('div', 'compartir-botones');
  const listo = nodoNumeros('p', 'compartir-listo');
  listo.setAttribute('role', 'status');
  listo.hidden = true;

  const whatsapp = nodoNumeros('a', 'btn btn-secondary btn-sm', 'WhatsApp');
  whatsapp.href = `https://wa.me/?text=${encodeURIComponent(`${evento.title}: ${enlaceParaCompartir(evento, 'whatsapp')}`)}`;
  whatsapp.target = '_blank';
  whatsapp.rel = 'noopener';
  botones.append(whatsapp);

  for (const [origen, nombre] of REDES_PARA_COMPARTIR) {
    const boton = nodoNumeros('button', 'btn btn-secondary btn-sm', nombre);
    boton.type = 'button';
    boton.setAttribute('aria-label', `Copiar el enlace para ${nombre}`);
    boton.addEventListener('click', async () => {
      const enlace = enlaceParaCompartir(evento, origen);
      try {
        await navigator.clipboard.writeText(enlace);
        listo.textContent = `Copiado. Pégalo en ${nombre}: ${enlace}`;
      } catch {
        listo.textContent = `Copia este enlace para ${nombre}: ${enlace}`;
      }
      listo.hidden = false;
    });
    botones.append(boton);
  }

  const qr = nodoNumeros('a', 'btn btn-secondary btn-sm', 'QR del afiche');
  qr.href = `api/events/${encodeURIComponent(evento.id)}/afiche-qr.svg`;
  qr.download = `qr-afiche-${evento.id}.svg`;
  botones.append(qr);
  caja.append(botones, listo);
  return caja;
}

// --- La pestaña "Cómo va" de Inscritos ----------------------------------------------
(function initComoVa() {
  const vista = document.getElementById('vista-numeros');
  const pestana = document.getElementById('vista-tab-numeros');
  const eventoId = idDeLaRuta();
  if (!vista || !pestana || !eventoId) return;
  let cargado = false;

  async function cargar() {
    if (cargado) return;
    cargado = true;
    const estado = document.getElementById('numeros-estado');
    try {
      const id = encodeURIComponent(eventoId);
      const [{ event: evento }, n] = await Promise.all([
        apiRequest(`api/events/${id}`),
        apiRequest(`api/events/${id}/numeros`),
      ]);
      estado.hidden = true;
      const hoja = document.getElementById('numeros-hoja');
      hoja.hidden = false;
      document.getElementById('camino-resumen').textContent = textoDelCamino(n.camino);
      document.getElementById('numeros-compartir').replaceChildren(bloqueCompartir(evento));
      document.getElementById('pagos-csv').href = `api/events/${id}/pagos.csv`;
      dibujarAlVer(hoja, () => dibujarTodo(n));
    } catch (err) {
      cargado = false;
      estado.textContent = err.message;
      estado.hidden = false;
    }
  }

  function dibujarTodo(n) {
      renderCamino(document.getElementById('chart-camino'), n.camino);

      renderEmbudo(document.getElementById('chart-embudo'), pasosDelEmbudo(n.embudo, n.camino.unidad));
      renderBarChart(document.getElementById('chart-origenes-evento'), n.visitas.origenes, {
        unit: 'visitas',
        labelHeader: 'Origen',
        textoUnico: (r) => (r.label === 'Directo'
          ? `Las ${formatCount(r.value)} llegaron directo: desde WhatsApp, un enlace guardado o escribiendo la dirección. Con los enlaces de abajo se sabe de dónde.`
          : `Las ${formatCount(r.value)} llegaron de ${r.label}.`),
      });

      const plata = n.plata;
      document.getElementById('plata-sub').textContent = plata.devoluciones
        ? `${formatMoney(plata.total, 'cop')} pagado hoy · ${formatMoney(plata.devuelto, 'cop')} devuelto en ${cuentaTexto(plata.devoluciones, 'devolución', 'devoluciones')}`
        : `${formatMoney(plata.total, 'cop')} pagado hoy`;
      renderBarChart(document.getElementById('chart-plata'), plata.por_forma, {
        unit: 'pesos', labelHeader: 'Forma de pago', formato: (c) => formatMoney(c, 'cop'),
        textoUnico: (r) => `Todo entró por ${r.label}: ${formatMoney(r.value, 'cop')}.`,
      });
      renderColumnChart(document.getElementById('chart-plata-semana'), plata.por_semana, {
        unit: '', rango: 'las semanas del evento', encabezado: 'Recaudado', formato: (c) => formatMoney(c, 'cop'), formatoEje: pesosCortos,
      });

      const p = n.participantes;
      document.getElementById('participantes-sub').textContent = `${cuentaTexto(p.personas, 'persona con inscripción pagada', 'personas con inscripción pagada')}, integrantes incluidos`;
      renderBarChart(document.getElementById('chart-genero-evento'), p.genero, {
        unit: 'personas', labelHeader: 'Género', textoUnico: (r) => `Todas las personas: ${r.label} (${formatCount(r.value)}).`,
      });
      renderBarChart(document.getElementById('chart-edad-evento'), p.edad, { unit: 'personas', labelHeader: 'Edad' });
      renderBarChart(document.getElementById('chart-ciudad-evento'), p.ciudad, { unit: 'personas', labelHeader: 'Ciudad' });
  }

  // La abre dia-evento.js, que maneja las pestañas de la página.
  pestana.addEventListener('mostrada', cargar);
})();
