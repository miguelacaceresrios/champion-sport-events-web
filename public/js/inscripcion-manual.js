// Inscritos: lo que la organizacion hace a mano (D79). Agregar a quien pago en efectivo
// o por transferencia, o una cortesia, y corregir un error: pasar a alguien de equipo o
// de categoria, o anular. Lo llama js/inscritos.js con lo que ya cargo.
function iniciarInscripcionManual({ event, divisions, equiposAbiertos }) {
  const conPrecio = event.price_cents > 0;
  const urlDe = (ruta) => `api/events/${encodeURIComponent(event.id)}/${ruta}`;

  // Cada opcion que se puede elegir: una subcategoria, o la categoria entera si no
  // tiene subcategorias. Igual que en el formulario publico.
  const opciones = [];
  for (const cat of divisions) {
    const puestos = cat.mode === 'individual' ? 1 : cat.mode === 'parejas' ? 2 : cat.team_size;
    if (!cat.subcategories.length) opciones.push({ id: cat.id, nombre: cat.name, mode: cat.mode, puestos });
    for (const s of cat.subcategories) opciones.push({ id: s.id, nombre: `${cat.name} · ${s.name}`, mode: cat.mode, puestos });
  }
  const opcionDe = (id) => opciones.find((o) => o.id === id) || null;

  // --- Agregar -----------------------------------------------------------------
  const dialogo = document.getElementById('agregar-dialog');
  const form = document.getElementById('agregar-form');
  const f = form.elements;
  const alerta = document.getElementById('agregar-alert');
  const enviar = document.getElementById('agregar-enviar');
  const persona = document.getElementById('ag-persona');
  const pistaCuenta = document.getElementById('ag-cuenta');
  const PISTA_CUENTA = pistaCuenta.textContent;
  const hayEquipos = opciones.some((o) => o.mode !== 'individual');
  let yaTieneCuenta = false;

  const entrando = () => hayEquipos && f.modo.value === 'entrar';
  const opcionElegida = () => opcionDe(f.division_id.value);
  const conEquipo = () => opcionElegida()?.mode !== undefined && opcionElegida().mode !== 'individual';

  for (const o of opciones) f.division_id.append(new Option(`${o.nombre}${o.mode === 'individual' ? '' : o.mode === 'parejas' ? ' (parejas)' : ` (equipos de ${o.puestos})`}`, o.id));
  for (const e of equiposAbiertos) f.team_code.append(new Option(`${e.numero} · ${e.nombre} (${e.n} de ${e.size})`, e.code));

  function valorSugerido() {
    const o = opcionElegida();
    const plaza = event.price_cents * (o ? o.puestos : 1);
    return Math.round((plaza + (f.poliza.checked ? event.poliza_cents : 0)) / 100);
  }

  function pintar() {
    const cortesia = f.metodo.value === 'cortesia';
    const entra = entrando();
    document.getElementById('ag-modo').hidden = !hayEquipos;
    document.getElementById('ag-categoria').hidden = !opciones.length || entra;
    document.getElementById('ag-entrar').hidden = !entra;
    document.getElementById('ag-equipo').hidden = entra || !conEquipo();
    document.getElementById('ag-pago').hidden = entra;
    document.getElementById('ag-monto').hidden = cortesia || !conPrecio;
    document.getElementById('ag-poliza').hidden = cortesia || !(event.poliza_cents > 0) || !conEquipo();
    if (cortesia || !conEquipo()) f.poliza.checked = false;
    f.monto.value = String(valorSugerido());
  }

  function abrir() {
    form.reset();
    yaTieneCuenta = false;
    persona.hidden = false;
    pistaCuenta.textContent = PISTA_CUENTA;
    alerta.hidden = true;
    if (opciones.length === 1) f.division_id.value = opciones[0].id;
    pintar();
    dialogo.showModal();
    f.correo.focus();
  }

  f.correo.addEventListener('change', async () => {
    const correo = f.correo.value.trim();
    yaTieneCuenta = false;
    persona.hidden = false;
    pistaCuenta.textContent = PISTA_CUENTA;
    if (!correo.includes('@')) return;
    try {
      const { persona: encontrada } = await apiRequest(`${urlDe('persona')}?correo=${encodeURIComponent(correo)}`);
      if (!encontrada) return;
      yaTieneCuenta = true;
      persona.hidden = true;
      pistaCuenta.textContent = `Ya tiene cuenta: ${encontrada.name}. Usamos sus datos.`;
    } catch {
      // Si no se pudo revisar, se llenan los datos: el servidor decide igual.
    }
  });

  form.addEventListener('change', (e) => {
    if (['modo', 'metodo', 'division_id', 'poliza'].includes(e.target.name)) pintar();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alerta.hidden = true;
    enviar.disabled = true;
    const entra = entrando();
    try {
      await apiRequest(urlDe('inscripciones'), {
        method: 'POST',
        body: {
          correo: f.correo.value.trim(),
          ...(yaTieneCuenta ? {} : {
            nombre: f.nombre.value.trim(),
            document_type: f.document_type.value,
            document_number: f.document_number.value.trim(),
            phone: f.phone.value.trim(),
            birth_date: f.birth_date.value,
            gender: f.gender.value,
            city: f.city.value.trim(),
          }),
          emergency_name: f.emergency_name.value.trim(),
          emergency_phone: f.emergency_phone.value.trim(),
          medical_notes: f.medical_notes.value.trim(),
          division_id: entra ? null : f.division_id.value || null,
          team_name: entra ? null : f.team_name.value.trim(),
          team_code: entra ? f.team_code.value : null,
          metodo: f.metodo.value,
          monto: Number(f.monto.value || 0),
          poliza: f.poliza.checked,
          autorizo: f.autorizo.checked,
        },
      });
      window.location.reload();
    } catch (err) {
      alerta.textContent = err.message;
      alerta.hidden = false;
      alerta.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      enviar.disabled = false;
    }
  });

  const agregar = document.getElementById('agregar-btn');
  agregar.hidden = event.status === 'cancelled';
  agregar.addEventListener('click', abrir);

  // --- Cambiar -----------------------------------------------------------------
  const cambio = document.getElementById('cambio-dialog');
  const avisoCambio = document.getElementById('cambio-alert');
  const formEquipo = document.getElementById('cambio-equipo-form');
  const formCategoria = document.getElementById('cambio-categoria-form');
  const cajaAnular = document.getElementById('cambio-anular');
  const cajaDevolver = document.getElementById('cambio-devolver');
  let actual = null;
  const pagoDe = (r) => (r.amount_cents || 0) + (r.poliza_cents || 0);

  async function aplicar(ruta, cuerpo) {
    avisoCambio.hidden = true;
    try {
      await apiRequest(urlDe(`registrations/${encodeURIComponent(actual.id)}/${ruta}`), { method: 'POST', body: cuerpo });
      window.location.reload();
    } catch (err) {
      avisoCambio.textContent = err.message;
      avisoCambio.hidden = false;
    }
  }

  function llenar(lista, filas) {
    lista.replaceChildren(...filas.map(([texto, valor]) => new Option(texto, valor)));
  }

  function abrirCambio(r) {
    actual = r;
    const esCapitan = Boolean(r.is_captain);
    const enCategoriaPorEquipos = opcionDe(r.division_id) && opcionDe(r.division_id).mode !== 'individual';
    const equipos = equiposAbiertos.filter((e) => e.code !== r.team_code);
    const categorias = opciones.filter((o) => {
      if (o.id === r.division_id) return false;
      return esCapitan ? o.mode !== 'individual' && o.puestos === r.team_size : !r.team_id && !enCategoriaPorEquipos && o.mode === 'individual';
    });

    document.getElementById('cambio-persona').textContent = [r.name, r.team_name, r.division_label].filter(Boolean).join(' · ');
    avisoCambio.hidden = true;

    formEquipo.hidden = esCapitan || !equipos.length || !(r.team_id || enCategoriaPorEquipos);
    llenar(formEquipo.elements.team_code, equipos.map((e) => [`${e.numero} · ${e.nombre} (${e.n} de ${e.size})`, e.code]));
    formCategoria.hidden = !categorias.length;
    llenar(formCategoria.elements.division_id, categorias.map((o) => [o.nombre, o.id]));
    cajaAnular.hidden = !(r.registrado_por || (r.team_id && !esCapitan));
    document.getElementById('cambio-anular-nota').textContent = esCapitan
      ? 'Es el capitán: también se cae su equipo. Solo si la agregaste por error.'
      : 'Le avisamos por correo y su lugar queda libre.';
    // Lo que entro por Mercado Pago se devuelve desde aqui (D81).
    cajaDevolver.hidden = !(r.pago_mp && !r.registrado_por && pagoDe(r) > 0);
    document.getElementById('cambio-devolver-nota').textContent = `Pagó ${formatMoney(pagoDe(r), 'cop')} por Mercado Pago. Se le devuelve todo al mismo medio de pago y su inscripción se cancela.${esCapitan ? ' Es el capitán: también sale todo su equipo.' : ''} Le avisamos por correo.`;
    // Con el evento cancelado solo queda devolver.
    if (event.status === 'cancelled') {
      formEquipo.hidden = true;
      formCategoria.hidden = true;
      cajaAnular.hidden = true;
    }
    document.getElementById('cambio-nada').hidden = !(formEquipo.hidden && formCategoria.hidden && cajaAnular.hidden && cajaDevolver.hidden);
    cambio.showModal();
  }

  formEquipo.addEventListener('submit', (e) => {
    e.preventDefault();
    aplicar('mover', { team_code: formEquipo.elements.team_code.value });
  });
  formCategoria.addEventListener('submit', (e) => {
    e.preventDefault();
    aplicar('mover', { division_id: formCategoria.elements.division_id.value });
  });
  document.getElementById('cambio-anular-btn').addEventListener('click', () => {
    if (window.confirm(`¿Anular la inscripción de ${actual.name}? Le avisamos por correo.`)) aplicar('anular', {});
  });
  document.getElementById('cambio-devolver-btn').addEventListener('click', async (e) => {
    const monto = formatMoney(pagoDe(actual), 'cop');
    const equipo = actual.is_captain ? ' Su equipo también sale del evento.' : '';
    if (!window.confirm(`¿Devolverle ${monto} a ${actual.name} por Mercado Pago?${equipo} No se puede deshacer.`)) return;
    e.currentTarget.disabled = true;
    avisoCambio.hidden = true;
    try {
      const r = await apiRequest(urlDe(`registrations/${encodeURIComponent(actual.id)}/devolver`), { method: 'POST' });
      if (r.estado !== 'devuelta') window.alert('Mercado Pago recibió la devolución y la está procesando. La inscripción se cancela sola cuando la confirme.');
      window.location.reload();
    } catch (err) {
      avisoCambio.textContent = err.message;
      avisoCambio.hidden = false;
      document.getElementById('cambio-devolver-btn').disabled = false;
    }
  });

  for (const d of [dialogo, cambio]) {
    d.addEventListener('click', (e) => {
      if (e.target.closest('[data-cerrar]')) d.close();
    });
  }

  return { abrirCambio };
}
