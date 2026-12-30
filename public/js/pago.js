// Al volver de Mercado Pago (/pago/listo?payment_id=...&status=...) o de
// inscribirse en un evento gratis (/pago/listo?evento=12). Lo que trae la
// direccion no se cree: el pago se le pregunta al servidor, que lo consulta a
// Mercado Pago (D49). Con la inscripcion a la vista, la pagina muestra su
// boleta con el sello y, si es de un equipo, el codigo para invitar (D56).
// Sin datos (sin sesion o si algo no carga) queda el texto, que ya dice lo
// importante.
(async function vueltaDeMercadoPago() {
  const params = new URLSearchParams(window.location.search);
  const kicker = document.getElementById('result-kicker');
  const titulo = document.getElementById('result-title');
  const texto = document.getElementById('result-text');
  const boleta = document.getElementById('result-boleta');
  const equipo = document.getElementById('result-equipo');
  const boton = document.getElementById('result-btn');
  const poner = (k, t, p) => {
    kicker.textContent = k;
    titulo.textContent = t;
    texto.textContent = p;
  };
  const nodo = (tag, clase, contenido) => {
    const n = document.createElement(tag);
    if (clase) n.className = clase;
    if (contenido !== undefined) n.textContent = contenido;
    return n;
  };

  const deMercadoPago = params.has('preference_id') || params.has('collection_status') || params.has('payment_id');
  let estado = 'confirmada';
  let eventoId = params.get('evento');

  if (deMercadoPago) {
    const pagoId = params.get('payment_id') || params.get('collection_id');
    if (!/^\d{1,20}$/.test(pagoId || '')) {
      poner('Pago', 'No vemos un pago todavía',
        'Si alcanzaste a pagar, tu inscripción aparece confirmada en Mi cuenta en unos minutos. Si no, puedes intentarlo de nuevo desde la página del evento.');
      return;
    }
    poner('Pago', 'Confirmando tu pago…', 'Un momento: lo estamos revisando con Mercado Pago.');
    try {
      ({ estado, event_id: eventoId } = await apiRequest('api/pagos/confirmar', { method: 'POST', body: { payment_id: pagoId } }));
    } catch (err) {
      poner('Pago', 'No pudimos confirmar el pago todavía', `${err.message} Si pagaste, tu inscripción aparece confirmada en Mi cuenta en unos minutos.`);
      return;
    }
    if (estado === 'revisar') {
      poner('Pago', 'Recibimos tu pago, pero hay que revisarlo',
        `El valor no coincide con el de la inscripción. Escríbenos por Instagram con tu número de pago (${pagoId}) y lo solucionamos.`);
      return;
    }
    if (estado !== 'pagada' && estado !== 'pendiente') {
      poner('Pago', 'El pago no se aprobó', 'No se hizo ningún cargo. Puedes intentarlo de nuevo con otro medio de pago: tarjeta, PSE o Bancolombia.');
      if (eventoId) {
        boton.textContent = 'Intentar de nuevo';
        boton.href = `/eventos/${encodeURIComponent(eventoId)}`;
      }
      return;
    }
  }

  const enProceso = estado === 'pendiente';
  if (enProceso) {
    poner('Pago en proceso', 'Tu pago está en proceso',
      'Mercado Pago todavía lo está procesando (a veces pasa con PSE o una transferencia). Tu cupo queda guardado y, apenas lo apruebe, tu inscripción aparece confirmada en Mi cuenta. No lo pagues de nuevo.');
  } else {
    poner('Inscripción confirmada', '¡Ya estás inscrito!', estado === 'pagada'
      ? 'Tu pago quedó aprobado y el cupo es tuyo. Te enviamos un correo con estos datos.'
      : 'El cupo es tuyo. Te enviamos un correo con estos datos.');
  }

  if (!eventoId) return;

  // La camiseta se compra aparte (D75): si se puede pedir, un boton lleva a ella.
  if (!enProceso) {
    apiRequest(`api/events/${encodeURIComponent(eventoId)}/camisetas`).then(({ modelos, abiertas }) => {
      if (!modelos.length || !abiertas) return;
      const camiseta = document.getElementById('result-camiseta');
      camiseta.href = `/eventos/${encodeURIComponent(eventoId)}#camiseta`;
      camiseta.hidden = false;
    }).catch(() => {});
  }

  // La boleta, con lo que dice Mi cuenta de esa inscripcion.
  let reg;
  try {
    const { registrations } = await apiRequest('api/account/registrations');
    reg = registrations.find((r) => String(r.event_id) === String(eventoId));
  } catch {
    return;
  }
  if (!reg) return;

  const t = reg.team;
  const filas = [];
  if (reg.division_label) filas.push(['Categoría', reg.division_label]);
  if (t) filas.push([t.size === 2 ? 'Pareja' : 'Equipo', t.name]);
  if (reg.poliza_cents > 0 || t?.con_poliza) filas.push(['Póliza deportista', 'Incluida']);
  const pago = reg.amount_cents > 0;
  // El sello cae cuando ya se sabe como quedo el pago: es la confirmacion.
  boleta.replaceChildren(crearBoleta({
    titulo: reg.title,
    fecha: reg.starts_at,
    horaConfirmada: reg.time_confirmed !== 0,
    lugar: reg.location,
    filas,
    total: pago ? formatMoney(reg.amount_cents + reg.poliza_cents, reg.currency) : 'Gratis',
    sello: enProceso ? 'En proceso' : pago ? 'Pagado' : 'Confirmada',
    tonoSello: enProceso ? 'proceso' : 'ok',
  }));

  // La tarjeta para historias (D58), con el nombre de quien se inscribio. Se
  // prepara de una vez: en el iPhone, compartir tiene que salir enseguida del
  // toque.
  if (!enProceso) {
    sesionActual().then(async ({ user }) => {
      if (!user) return;
      const { archivo, vista } = await prepararHistoria(datosDeHistoria(reg, user.name));
      const caja = document.getElementById('result-historia');
      const img = nodo('img', 'pago-historia-vista');
      img.src = vista;
      img.alt = 'Tu tarjeta para historias de Instagram';
      const texto = nodo('div', 'pago-historia-texto');
      const etiqueta = etiquetaHistoria();
      const btn = nodo('button', 'btn btn-secondary btn-block', etiqueta);
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        if ((await compartirHistoria(archivo, reg.title)) === 'descargada') {
          btn.textContent = 'Imagen descargada';
          setTimeout(() => { btn.textContent = etiqueta; }, 2500);
        }
      });
      texto.append(nodo('strong', '', 'Cuéntalo en tus historias'), nodo('p', '', 'Tu tarjeta de inscrito, lista para Instagram.'), btn);
      caja.append(img, texto);
      caja.hidden = false;
    }).catch(() => {});
  }

  // Lo siguiente en un equipo es invitar: el cartel, el codigo y el boton, que
  // pasa a ser el principal mientras queden puestos.
  if (!t || enProceso) return;
  const libres = Math.max(t.size - t.members.length, 0);
  const cartel = nodo('div', `cartel ${tintaDeEquipo(t.number)}`);
  const cabeza = nodo('div', 'cartel-cabeza');
  const numero = nodo('p', 'cartel-num');
  numero.append(nodo('span', 'cartel-num-valor', t.number || '—'));
  const nombre = nodo('p', 'team-room-title');
  nombre.append(nodo('strong', 'cartel-nombre', t.name),
    nodo('span', 'cartel-meta', `${t.is_captain ? 'Eres el capitán' : 'Eres integrante'} · ${t.members.length} de ${t.size}`));
  cabeza.append(numero, nombre);
  cartel.append(cabeza);
  equipo.append(cartel);

  if (libres && t.code) {
    const codigo = nodo('p', 'pago-codigo');
    codigo.append(nodo('span', '', 'Código del equipo'), nodo('strong', '', t.code));
    const etiqueta = navigator.share ? 'Invitar a mi equipo' : 'Copiar la invitación';
    const invitar = nodo('button', 'btn btn-primary btn-block', etiqueta);
    invitar.type = 'button';
    invitar.addEventListener('click', async () => {
      const resultado = await compartirInvitacion({ eventoId: reg.event_id, evento: reg.title, equipo: t.name, codigo: t.code });
      if (resultado === 'compartida') return;
      invitar.textContent = resultado === 'copiada' ? 'Invitación copiada' : 'No se pudo copiar';
      setTimeout(() => { invitar.textContent = etiqueta; }, 2500);
    });
    const faltan = libres === 1 ? 'Falta 1 puesto' : `Faltan ${libres} puestos`;
    equipo.append(codigo, invitar, nodo('p', 'pago-pista', `${faltan}. Cada uno entra con «Tengo un código» y no paga nada. Tú los aceptas en Mi cuenta.`));
    boton.className = 'btn btn-secondary btn-block';
  } else if (!libres) {
    equipo.append(nodo('p', 'pago-pista', 'Equipo completo. ¡Nos vemos en la salida!'));
  }
  equipo.hidden = false;
})();
