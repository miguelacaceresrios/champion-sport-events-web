// Panel > Cobros (D88): el organizador de afuera conecta la cuenta de Mercado Pago
// donde le cae la plata de sus eventos. A los de Champion no les sale la pestaña. Lo
// llama js/dashboard.js, que ya trae el estado.
function iniciarCobros({ estado, toast }) {
  const alerta = document.getElementById('cobros-alert');
  const cuenta = estado.cuenta;
  const conectada = Boolean(cuenta && !cuenta.caida);

  // Como volvio de Mercado Pago (/panel?cobro=...).
  const RESULTADOS = {
    cancelada: 'No diste el permiso en Mercado Pago, así que la cuenta no quedó conectada.',
    vencida: 'La conexión se demoró demasiado o se abrió con otra cuenta. Inténtalo de nuevo.',
    'de-otro': 'Esa cuenta de Mercado Pago ya la usa otro organizador. Entra a Mercado Pago con la tuya e inténtalo de nuevo.',
    'de-champion': 'Esa es la cuenta de Mercado Pago de Champion. Entra a Mercado Pago con la tuya e inténtalo de nuevo.',
    error: 'No pudimos conectar la cuenta con Mercado Pago. Inténtalo de nuevo en un momento.',
  };

  function fallo(texto) {
    alerta.textContent = texto;
    alerta.hidden = false;
  }

  function fila(nombre, texto, tono = 'nada') {
    const li = document.createElement('li');
    li.className = `estado-fila estado-fila--${tono}`;
    const titulo = document.createElement('strong');
    titulo.textContent = nombre;
    const detalle = document.createElement('span');
    detalle.textContent = texto;
    li.append(titulo, detalle);
    return li;
  }

  const comision = formatMoney(estado.comision_cents, 'cop');
  const filas = [
    conectada ? fila('Tu cuenta', cuenta.nombre ? `Conectada a la de ${cuenta.nombre}.` : 'Conectada.', 'bien')
      : cuenta ? fila('Tu cuenta', 'Mercado Pago ya no acepta el permiso. Conéctala de nuevo: mientras tanto tus eventos no reciben inscripciones.', 'mal')
        : fila('Tu cuenta', estado.disponible
          ? 'Sin conectar. La necesitas para abrir inscripciones.'
          : 'Sin conectar. Champion todavía está activando esta parte.', 'mal'),
    fila('Champion', `Recibe ${comision} por cada atleta. Por un equipo de 5, ${formatMoney(estado.comision_cents * 5, 'cop')}.`),
    fila('Mercado Pago', 'Descuenta su tarifa de lo que recibes. Depende de qué tan rápido quieras la plata, y eso lo eliges en tu cuenta de Mercado Pago.'),
  ];
  if (estado.recaudo.cobrado_cents > 0) {
    filas.push(fila('Hasta hoy', `Tus atletas han pagado ${formatMoney(estado.recaudo.cobrado_cents, 'cop')}. De ahí, ${formatMoney(estado.recaudo.comision_cents, 'cop')} fueron para Champion.`));
  }
  document.getElementById('cobros-lista').replaceChildren(...filas);

  const conectar = document.getElementById('cobros-conectar');
  conectar.hidden = conectada || !estado.disponible;
  conectar.addEventListener('click', async () => {
    alerta.hidden = true;
    conectar.disabled = true;
    try {
      const { url } = await apiRequest('api/cobros/conectar', { method: 'POST' });
      window.location.href = url;
    } catch (err) {
      fallo(err.message);
      conectar.disabled = false;
    }
  });

  const desconectar = document.getElementById('cobros-desconectar');
  desconectar.hidden = !cuenta;
  desconectar.addEventListener('click', async () => {
    if (!window.confirm('¿Desconectar tu cuenta de Mercado Pago? Tus eventos dejan de recibir inscripciones hasta que conectes otra. Los pagos que ya entraron no cambian.')) return;
    desconectar.disabled = true;
    try {
      await apiRequest('api/cobros/desconectar', { method: 'POST' });
      window.location.reload();
    } catch (err) {
      fallo(err.message);
      desconectar.disabled = false;
    }
  });

  // Debajo del precio, al publicar: cuanto le queda de cada atleta.
  const precio = document.getElementById('price');
  const nota = document.getElementById('precio-cobro');
  function pintarNota() {
    const cents = Math.round(Number(precio.value || 0)) * 100;
    nota.hidden = cents <= 0;
    nota.textContent = cents < estado.precio_minimo_cents
      ? `El precio mínimo para abrir inscripciones es ${formatMoney(estado.precio_minimo_cents, 'cop')}.`
      : `Recibes ${formatMoney(cents - estado.comision_cents, 'cop')} por atleta, menos la tarifa de Mercado Pago. Champion recibe ${comision}.`;
  }
  precio.addEventListener('input', pintarNota);

  const resultado = new URLSearchParams(location.search).get('cobro');
  if (resultado) {
    // Recargar no debe repetir el aviso.
    history.replaceState(null, '', `${location.pathname}${location.hash}`);
    if (resultado === 'conectada') toast('Tu cuenta de Mercado Pago quedó conectada.');
    else fallo(RESULTADOS[resultado] || RESULTADOS.error);
  }

  return { conectada, pintarNota };
}
