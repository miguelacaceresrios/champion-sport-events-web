// Panel > Interesados (D89): quien escribio en /organizadores para montar su evento.
// Primero a quienes falta escribirles. El admin les abre la cuenta ahi mismo y abajo se ve
// en que va cada organizador (D102). Lo llama js/dashboard.js.
function iniciarInteresados({ contar, admin }) {
  // Lo que le falta a un organizador y como empezar el mensaje para ayudarle.
  const ETAPAS = {
    clave: ['Falta que ponga su contraseña', '¿pudiste entrar con el enlace para poner tu contraseña?'],
    evento: ['Falta que publique su evento', '¿te ayudo a publicar tu evento?'],
    cobros: ['Falta que conecte Mercado Pago', '¿te ayudo a conectar tu cuenta de Mercado Pago?'],
    abrir: ['Falta que abra las inscripciones', '¿te ayudo a abrir las inscripciones?'],
    compartir: ['Todavía sin inscritos', 'tu evento ya recibe inscripciones. ¿Te ayudo a compartirlo?'],
    vendiendo: ['Vendiendo', 'te felicito, ya tienes inscritos. ¿Cómo vas?'],
  };
  const lista = document.getElementById('interesados-lista');
  const vacio = document.getElementById('interesados-vacio');
  const alerta = document.getElementById('interesados-alert');
  let organizadores = [];

  function crear(tag, clase, texto) {
    const nodo = document.createElement(tag);
    if (clase) nodo.className = clase;
    if (texto !== undefined) nodo.textContent = texto;
    return nodo;
  }

  // El celular colombiano con su 57; uno de otro pais, si lo escribieron con +.
  function numeroDe(telefono) {
    const d = telefono.replace(/\D/g, '');
    return d.length === 10 && d.startsWith('3') ? `57${d}` : d;
  }

  async function hacer(boton, ruta, opciones) {
    alerta.hidden = true;
    boton.disabled = true;
    try {
      await apiRequest(ruta, opciones);
      await cargar();
    } catch (err) {
      alerta.textContent = err.message;
      alerta.hidden = false;
      boton.disabled = false;
    }
  }

  function enlaceWhatsapp(telefono, mensaje, texto, clase = 'btn btn-primary btn-sm') {
    const a = crear('a', clase, texto);
    a.href = `https://wa.me/${numeroDe(telefono)}?text=${encodeURIComponent(mensaje)}`;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  // Con la cuenta hecha: el mensaje de WhatsApp ya escrito, con su enlace. El enlace se ve
  // solo aqui y ahora; si se pierde, "Hacer otro enlace".
  function invitacion(i, url) {
    const caja = crear('div', 'interesado-cuenta');
    caja.setAttribute('role', 'status');
    caja.append(
      crear('p', '', `Listo, ${i.nombre} ya tiene cuenta. Mándale su enlace: sirve una vez y vence en 3 días.`),
      enlaceWhatsapp(i.telefono, `Hola ${i.nombre}, ya tienes tu cuenta en Champion Sport Events. Crea tu contraseña aquí: ${url}\n\nAdentro te decimos paso a paso cómo publicar tu evento. El enlace vence en 3 días.`, 'Mandarle el enlace por WhatsApp'),
    );
    return caja;
  }

  async function abrirCuenta(i, item, boton, correo) {
    alerta.hidden = true;
    boton.disabled = true;
    try {
      const { url } = await apiRequest(`api/interesados/${encodeURIComponent(i.id)}/cuenta`, { method: 'POST', body: { correo } });
      await cargar();
      const nueva = lista.querySelector(`[data-id="${i.id}"]`) || item;
      nueva.querySelector('.interesado-cuenta')?.remove();
      const caja = invitacion(i, url);
      nueva.append(caja);
      caja.querySelector('a').focus();
    } catch (err) {
      alerta.textContent = err.message;
      alerta.hidden = false;
      alerta.scrollIntoView({ block: 'center', behavior: 'smooth' });
      boton.disabled = false;
    }
  }

  function formularioDeCuenta(i, item) {
    const form = crear('form', 'interesado-cuenta');
    form.noValidate = true;
    const id = `interesado-correo-${i.id}`;
    const label = crear('label', '', `Correo de ${i.nombre}`);
    label.htmlFor = id;
    const campo = document.createElement('input');
    Object.assign(campo, { type: 'email', id, name: 'correo', required: true, maxLength: 254, inputMode: 'email', autocomplete: 'off' });
    const crearla = crear('button', 'btn btn-primary btn-sm', 'Crear cuenta');
    form.append(label, campo, crearla);
    form.addEventListener('submit', (e) => { e.preventDefault(); abrirCuenta(i, item, crearla, campo.value.trim()); });
    return form;
  }

  function filaOrganizador(o) {
    const [texto, mensaje] = ETAPAS[o.etapa];
    const li = crear('li');
    const quien = crear('div');
    quien.append(crear('strong', '', o.nombre), crear('span', 'cell-sub',
      o.etapa === 'vendiendo' ? `Vendiendo: ${cuentaTexto(o.inscritos, 'inscrito', 'inscritos')}` : texto));
    li.append(quien);
    if (o.telefono) li.append(enlaceWhatsapp(o.telefono, `Hola ${o.nombre}, ${mensaje}`, 'Escribirle', 'btn btn-secondary btn-sm'));
    return li;
  }

  function tarjeta(i) {
    const item = crear('li', 'queja');
    item.dataset.id = i.id;
    const cabeza = crear('div', 'queja-cabeza');
    const titulo = crear('div');
    const detalle = [i.cuando, i.personas && `Personas: ${i.personas}`, `Escribió el ${formatShortDate(sqlToIso(i.created_at))}`].filter(Boolean).join(' · ');
    titulo.append(crear('strong', 'queja-radicado', i.evento), crear('span', 'cell-sub', detalle));
    cabeza.append(titulo, crear('span', i.atendido_at ? 'badge badge-paid' : 'badge badge-pending', i.user_id ? 'Ya tiene cuenta' : i.atendido_at ? 'Ya le escribiste' : 'Falta escribirle'));

    const acciones = crear('div', 'interesado-acciones');
    const whatsapp = enlaceWhatsapp(i.telefono, `Hola ${i.nombre}, somos Champion Sport Events. Nos escribiste por tu evento: ${i.evento}.`, 'Escribirle por WhatsApp');
    const marcar = crear('button', 'btn btn-secondary btn-sm', i.atendido_at ? 'Marcar como pendiente' : 'Ya le escribí');
    marcar.type = 'button';
    const ruta = `api/interesados/${encodeURIComponent(i.id)}`;
    marcar.addEventListener('click', () => hacer(marcar, `${ruta}/atendido`, { method: 'POST', body: { atendido: !i.atendido_at } }));
    const quitar = crear('button', 'btn btn-secondary btn-sm btn-danger', 'Borrar');
    quitar.type = 'button';
    quitar.addEventListener('click', () => {
      if (window.confirm(`¿Borrar los datos de ${i.nombre}? No se puede deshacer.`)) hacer(quitar, ruta, { method: 'DELETE' });
    });
    acciones.append(whatsapp);
    if (!i.user_id) acciones.append(marcar);
    const etapa = organizadores.find((o) => o.id === i.user_id)?.etapa;
    if (admin && (!i.user_id || etapa === 'clave')) {
      const cuenta = crear('button', 'btn btn-secondary btn-sm', i.user_id ? 'Hacer otro enlace' : 'Crearle la cuenta');
      cuenta.type = 'button';
      cuenta.addEventListener('click', () => {
        if (i.user_id) { abrirCuenta(i, item, cuenta); return; }
        if (!item.querySelector('.interesado-cuenta')) item.append(formularioDeCuenta(i, item));
        item.querySelector('.interesado-cuenta input').focus();
      });
      acciones.append(cuenta);
    }
    acciones.append(quitar);
    item.append(cabeza, crear('p', 'queja-quien', `${i.nombre} · ${i.telefono}`), acciones);
    return item;
  }

  async function cargar() {
    const respuesta = await apiRequest('api/interesados');
    const { interesados } = respuesta;
    organizadores = respuesta.organizadores;
    document.getElementById('organizadores-bloque').hidden = !organizadores.length;
    document.getElementById('organizadores-lista').replaceChildren(...organizadores.map(filaOrganizador));
    contar('count-interesados', interesados.filter((i) => !i.atendido_at).length);
    lista.replaceChildren(...interesados.map(tarjeta));
    lista.hidden = interesados.length === 0;
    vacio.hidden = interesados.length > 0;
  }

  return { cargar };
}
