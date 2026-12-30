// La mesa de entrega del dia del evento (D68), en Inscritos: un solo buscador y
// una fila por persona con su kit y sus camisetas. Quien compro la camiseta sin
// correr tambien sale. Pensada para usarse de pie, con el celular en la mano.
(function initDiaEvento() {
  const eventoId = idDeLaRuta();
  const vistaDia = document.getElementById('vista-dia');
  if (!eventoId || !vistaDia) return;

  const nodo = (tag, clase, texto) => {
    const n = document.createElement(tag);
    if (clase) n.className = clase;
    if (texto !== undefined) n.textContent = texto;
    return n;
  };
  const sinTildes = (texto) => String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const hora = (sql) => new Date(sqlToIso(sql)).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
  const MAXIMO_A_LA_VISTA = 40;

  const buscador = document.getElementById('dia-buscar');
  const lista = document.getElementById('dia-lista');
  const aviso = document.getElementById('dia-aviso');
  let personas = null;

  // --- Las dos vistas de la pagina ----------------------------------------------
  const pestanas = [...document.querySelectorAll('#vista-tabs [role="tab"]')];
  function mostrar(pestana, { historial = true } = {}) {
    for (const t of pestanas) {
      const activa = t === pestana;
      t.setAttribute('aria-selected', String(activa));
      t.tabIndex = activa ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !activa;
    }
    const enDia = pestana.id === 'vista-tab-dia';
    const enNumeros = pestana.id === 'vista-tab-numeros';
    if (historial) history.replaceState(null, '', enDia ? '#dia' : enNumeros ? '#numeros' : pestana.id === 'vista-tab-resultados' ? '#resultados' : window.location.pathname);
    if (enDia && !personas) cargar();
    if (enDia) buscador.focus();
    // "Cómo va" (D82) se dibuja con la pestaña a la vista: las graficas miden su ancho.
    pestana.dispatchEvent(new CustomEvent('mostrada'));
  }
  pestanas.forEach((t) => t.addEventListener('click', () => mostrar(t)));

  // --- Los datos ---------------------------------------------------------------
  async function cargar() {
    aviso.textContent = 'Cargando…';
    aviso.hidden = false;
    try {
      const id = encodeURIComponent(eventoId);
      const [{ registrations, teams }, camisetas] = await Promise.all([
        apiRequest(`api/events/${id}/registrations`),
        apiRequest(`api/events/${id}/camisetas/pedidos`),
      ]);
      const numeros = new Map(teams.map((t) => [t.id, t.numero]));
      const porPersona = new Map();
      const persona = (userId, datos) => {
        if (!porPersona.has(userId)) porPersona.set(userId, { ...datos, registro: null, pedidos: [] });
        return porPersona.get(userId);
      };
      for (const r of registrations.filter((x) => x.status === 'paid')) {
        const equipo = r.team_name ? [numeros.get(r.team_id), r.team_name].filter(Boolean).join(' · ') : '';
        const p = persona(r.user_id, { nombre: r.name, tipo: r.document_type, documento: r.document_number });
        p.equipo = equipo;
        p.registro = r;
      }
      for (const o of camisetas.pedidos.filter((x) => x.status === 'paid')) {
        persona(o.user_id, { nombre: o.name, tipo: o.document_type, documento: o.document_number }).pedidos.push(o);
      }
      personas = [...porPersona.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
      for (const p of personas) {
        p.buscar = sinTildes([p.nombre, p.documento, p.equipo].filter(Boolean).join(' ')).concat(' ', String(p.documento || '').replace(/\D/g, ''));
      }
      aviso.hidden = true;
      pintar();
    } catch (err) {
      aviso.textContent = err.message;
    }
  }

  function pintarCuenta() {
    const conRegistro = personas.filter((p) => p.registro);
    const kits = conRegistro.filter((p) => p.registro.kit_delivered_at).length;
    const pedidos = personas.flatMap((p) => p.pedidos);
    const camisetas = pedidos.reduce((n, o) => n + o.quantity, 0);
    const entregadas = pedidos.filter((o) => o.delivered_at).reduce((n, o) => n + o.quantity, 0);
    document.getElementById('dia-cuenta').textContent = [
      `Kits ${kits} de ${conRegistro.length}`,
      camisetas ? `Camisetas ${entregadas} de ${camisetas}` : '',
    ].filter(Boolean).join(' · ');
  }

  // Lo que le falta a alguien, para saber si ya se puede atender al siguiente.
  const leFalta = (p) => (p.registro && !p.registro.kit_delivered_at) || p.pedidos.some((o) => !o.delivered_at);

  function siguientePersona() {
    buscador.value = '';
    pintar();
    buscador.focus();
  }

  // Un boton de entrega. Hecho, dice a que hora y deja deshacer un error.
  function entrega({ etiqueta, entregadoEl, guardar, persona }) {
    const fila = nodo('div', entregadoEl ? 'dia-entrega is-hecha' : 'dia-entrega');
    const boton = nodo('button');
    boton.type = 'button';
    if (entregadoEl) {
      fila.append(nodo('span', 'dia-hecha', `${etiqueta} · ${hora(entregadoEl)}`));
      boton.className = 'link-btn';
      boton.textContent = 'Deshacer';
    } else {
      boton.className = 'btn btn-primary dia-boton';
      boton.textContent = `Entregar ${etiqueta.charAt(0).toLowerCase()}${etiqueta.slice(1)}`;
    }
    boton.addEventListener('click', async () => {
      boton.disabled = true;
      aviso.hidden = true;
      try {
        await guardar();
        pintarCuenta();
        if (!entregadoEl && buscador.value && !leFalta(persona)) siguientePersona();
        else pintar();
      } catch (err) {
        aviso.textContent = err.message;
        aviso.hidden = false;
        boton.disabled = false;
      }
    });
    fila.append(boton);
    return fila;
  }

  function filaDe(p) {
    const fila = nodo('article', leFalta(p) ? 'dia-fila' : 'dia-fila is-lista');
    const quien = nodo('div', 'dia-persona');
    const detalle = [formatDocument(p.tipo, p.documento), p.equipo || (p.registro ? '' : 'Solo camiseta')].filter(Boolean).join(' · ');
    quien.append(nodo('strong', '', p.nombre), nodo('span', '', detalle));
    const acciones = nodo('div', 'dia-acciones');
    if (p.registro) {
      const r = p.registro;
      acciones.append(entrega({
        etiqueta: 'Kit',
        entregadoEl: r.kit_delivered_at,
        persona: p,
        guardar: async () => {
          const res = await apiRequest(`api/events/${encodeURIComponent(eventoId)}/registrations/${encodeURIComponent(r.id)}/kit`, {
            method: 'POST',
            body: { delivered: !r.kit_delivered_at },
          });
          r.kit_delivered_at = res.kit_delivered_at;
        },
      }));
    }
    for (const o of p.pedidos) {
      const cuantas = o.quantity > 1 ? ` x ${o.quantity}` : '';
      acciones.append(entrega({
        etiqueta: `Camiseta ${o.modelo_nombre} ${o.size}${cuantas}`,
        entregadoEl: o.delivered_at,
        persona: p,
        guardar: async () => {
          const { pedido } = await apiRequest(`api/camisetas/${encodeURIComponent(o.id)}/entrega`, {
            method: 'POST',
            body: { entregada: !o.delivered_at },
          });
          o.delivered_at = pedido.delivered_at;
        },
      }));
    }
    fila.append(quien, acciones);
    return fila;
  }

  function pintar() {
    pintarCuenta();
    const texto = sinTildes(buscador.value.trim());
    const halladas = texto ? personas.filter((p) => p.buscar.includes(texto)) : personas;
    lista.replaceChildren(...halladas.slice(0, MAXIMO_A_LA_VISTA).map(filaDe));
    const nota = document.getElementById('dia-nota');
    nota.textContent = !personas.length ? 'Todavía no hay nadie con algo por recoger.'
      : !halladas.length ? 'Nadie coincide con esa búsqueda.'
        : halladas.length > MAXIMO_A_LA_VISTA ? `Se ven ${MAXIMO_A_LA_VISTA} de ${halladas.length}. Escribe para encontrar a la persona.` : '';
    nota.hidden = !nota.textContent;
  }
  buscador.addEventListener('input', () => { if (personas) pintar(); });

  if (window.location.hash === '#dia') mostrar(document.getElementById('vista-tab-dia'), { historial: false });
  if (window.location.hash === '#resultados') mostrar(document.getElementById('vista-tab-resultados'), { historial: false });
  if (window.location.hash === '#numeros') mostrar(document.getElementById('vista-tab-numeros'), { historial: false });
})();
