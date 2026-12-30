// La camiseta oficial del evento en Inscritos (D66): cuantas van de cada modelo y
// talla, para mandarlas a hacer, y la lista para entregarlas el dia del evento.
// Desde D81 los modelos tambien se crean y se editan aqui, con sus fotos de frente
// y de espalda: antes estaban escritos en el codigo y solo existia la de 12 Horas.
(async function initCamisetasPanel() {
  const seccion = document.getElementById('camisetas-panel');
  const eventoId = idDeLaRuta();
  if (!seccion || !eventoId) return;
  const base = `api/events/${encodeURIComponent(eventoId)}/camisetas`;

  const nodo = (tag, clase, texto) => {
    const n = document.createElement(tag);
    if (clase) n.className = clase;
    if (texto !== undefined) n.textContent = texto;
    return n;
  };
  const hora = (sql) => new Date(sqlToIso(sql)).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Bogota' });
  let datos = null;

  async function pintar() {
    try {
      datos = await apiRequest(`${base}/pedidos`);
    } catch {
      return;
    }
    const hay = datos.modelos.length > 0;
    if (!hay && !datos.se_puede_vender) return;

    document.getElementById('camisetas-cuenta').textContent = !hay
      ? 'Este evento no vende camiseta. Para venderla en la web, agrega un modelo con sus fotos de frente y de espalda.'
      : datos.camisetas
        ? `${cuentaTexto(datos.camisetas, 'camiseta pagada', 'camisetas pagadas')} · ${formatMoney(datos.total_cents, 'cop')} · entregadas ${datos.entregadas} de ${datos.camisetas}`
        : 'Todavía no hay camisetas pagadas.';

    // Cuantas van de cada modelo y talla. Las tallas son las que ofrece algun modelo.
    const tallas = datos.tallas.filter((t) => datos.resumen.some((m) => m.tallas.some((x) => x.talla === t)));
    document.getElementById('camisetas-resumen-tabla').hidden = !datos.camisetas;
    document.getElementById('camisetas-resumen-cabeza').replaceChildren(...['Modelo', ...tallas, 'Total'].map((t) => nodo('th', '', t)));
    document.getElementById('camisetas-resumen').replaceChildren(...datos.resumen.map((m) => {
      const fila = nodo('tr');
      fila.append(nodo('td', '', m.nombre));
      for (const t of tallas) fila.append(nodo('td', '', String(m.tallas.find((x) => x.talla === t)?.cantidad ?? '—')));
      fila.append(nodo('td', '', String(m.tallas.reduce((n, t) => n + t.cantidad, 0))));
      return fila;
    }));

    // data-label: en celular cada pedido pasa a ser una tarjeta. De lado, el boton de
    // entregar quedaba fuera de la pantalla.
    const celda = (etiqueta, texto) => {
      const td = nodo('td', '', texto);
      td.dataset.label = etiqueta;
      return td;
    };
    const lista = document.getElementById('camisetas-lista');
    document.getElementById('camisetas-tabla').hidden = !datos.pedidos.length;
    lista.replaceChildren(...datos.pedidos.map((p) => {
      const fila = nodo('tr');
      const persona = nodo('td', 'cell-title');
      persona.append(nodo('span', 'cell-main', p.name), nodo('span', 'cell-sub', [formatDocument(p.document_type, p.document_number), p.phone].filter(Boolean).join(' · ')));
      const entrega = celda('Entrega');
      if (p.status !== 'paid') {
        entrega.textContent = 'Pago en proceso';
      } else {
        const boton = nodo('button');
        boton.type = 'button';
        if (p.delivered_at) {
          entrega.append(nodo('span', 'kit-done', `Entregada · ${hora(p.delivered_at)}`));
          boton.className = 'link-btn kit-undo';
          boton.textContent = 'Deshacer';
        } else {
          boton.className = 'btn btn-secondary btn-sm kit-btn';
          boton.textContent = 'Entregar';
        }
        boton.addEventListener('click', async () => {
          boton.disabled = true;
          await apiRequest(`api/camisetas/${p.id}/entrega`, { method: 'POST', body: { entregada: !p.delivered_at } });
          await pintar();
        });
        entrega.append(boton);
        // Devolver lo pagado por Mercado Pago (D81): la camiseta queda cancelada.
        if (p.pago_mp) {
          const devolver = nodo('button', 'link-btn camisetas-devolver', 'Devolver');
          devolver.type = 'button';
          devolver.setAttribute('aria-label', `Devolver la camiseta de ${p.name}`);
          devolver.addEventListener('click', () => devolverPedido(p, devolver));
          entrega.append(devolver);
        }
      }
      fila.append(persona, celda('Modelo', p.modelo_nombre), celda('Talla', p.size), celda('Cantidad', String(p.quantity)), entrega);
      return fila;
    }));

    pintarCatalogo();
    seccion.hidden = false;
  }

  async function devolverPedido(p, boton) {
    const monto = formatMoney(p.amount_cents, 'cop');
    if (!window.confirm(`¿Devolverle ${monto} a ${p.name} por Mercado Pago? Su pedido se cancela y no se puede deshacer.`)) return;
    boton.disabled = true;
    try {
      const r = await apiRequest(`api/camisetas/${encodeURIComponent(p.id)}/devolver`, { method: 'POST' });
      if (r.estado !== 'devuelta') window.alert('Mercado Pago recibió la devolución y la está procesando. El pedido se cancela solo cuando la confirme.');
      await pintar();
    } catch (err) {
      window.alert(err.message);
      boton.disabled = false;
    }
  }

  // --- El catalogo ----------------------------------------------------------------
  function pintarCatalogo() {
    const fichas = document.getElementById('camisetas-fichas');
    fichas.replaceChildren(...datos.modelos.map((m) => {
      const li = nodo('li', 'camisetas-ficha');
      if (m.frente) {
        const img = nodo('img', 'camisetas-miniatura');
        img.src = m.frente.src;
        img.alt = '';
        img.style.background = m.color;
        li.append(img);
      } else {
        li.append(nodo('span', 'camisetas-miniatura'));
      }
      const texto = nodo('div', 'camisetas-ficha-texto');
      const partes = [m.detalle, formatMoney(m.precio_cents, 'cop'), m.tallas.join(', ')];
      if (m.agotadas.length) partes.push(`Agotadas: ${m.agotadas.join(', ')}`);
      texto.append(nodo('strong', '', m.nombre), nodo('span', 'cell-sub', partes.filter(Boolean).join(' · ')));
      li.append(texto);
      if (datos.se_puede_vender) {
        const editar = nodo('button', 'btn btn-secondary btn-sm', 'Editar');
        editar.type = 'button';
        editar.setAttribute('aria-label', `Editar ${m.nombre}`);
        editar.addEventListener('click', () => abrirModelo(m));
        li.append(editar);
      }
      return li;
    }));
    fichas.hidden = !datos.modelos.length;
    document.getElementById('camisetas-agregar').hidden = !datos.se_puede_vender;
    const recibe = document.getElementById('camisetas-recibe');
    recibe.checked = datos.recibe_pedidos;
    document.getElementById('camisetas-recibe-campo').hidden = !datos.modelos.length;
  }

  const nota = document.getElementById('camisetas-guardado');
  document.getElementById('camisetas-recibe').addEventListener('change', async (e) => {
    try {
      await apiRequest(`${base}/ajustes`, { method: 'PUT', body: { recibe_pedidos: e.target.checked } });
      nota.textContent = e.target.checked ? 'Listo: la página del evento recibe pedidos.' : 'Listo: la página del evento ya no recibe pedidos.';
    } catch (err) {
      e.target.checked = !e.target.checked;
      nota.textContent = err.message;
    }
    nota.hidden = false;
  });

  // --- Agregar o editar un modelo -------------------------------------------------
  const dialogo = document.getElementById('modelo-dialog');
  const form = document.getElementById('modelo-form');
  const alerta = document.getElementById('modelo-alert');
  const quitar = document.getElementById('modelo-quitar');
  const guardar = document.getElementById('modelo-guardar');
  let actual = null;
  const fotos = { frente: null, espalda: null };

  // Hasta 1000 px por lado, en WebP para no perder el fondo transparente. Si el
  // navegador no sabe hacer WebP (Safari viejo), en PNG.
  async function achicarFoto(archivo) {
    const bitmap = await createImageBitmap(archivo, { imageOrientation: 'from-image' }).catch(() => null);
    if (!bitmap) throw new Error('No se pudo leer esa foto. Prueba con una PNG o JPG.');
    const escala = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.max(1, Math.round(bitmap.width * escala));
    lienzo.height = Math.max(1, Math.round(bitmap.height * escala));
    lienzo.getContext('2d').drawImage(bitmap, 0, 0, lienzo.width, lienzo.height);
    bitmap.close?.();
    let url = lienzo.toDataURL('image/webp', 0.9);
    if (!url.startsWith('data:image/webp')) url = lienzo.toDataURL('image/png');
    return { url, data: url.slice(url.indexOf(',') + 1), ancho: lienzo.width, alto: lienzo.height };
  }

  function casillas(contenedor, nombre, opciones, marcadas) {
    contenedor.replaceChildren(...opciones.map((talla) => {
      const opcion = nodo('label', 'checkbox-field');
      const marca = nodo('input');
      marca.type = 'checkbox';
      marca.name = nombre;
      marca.value = talla;
      marca.checked = marcadas.includes(talla);
      opcion.append(marca, nodo('span', '', talla));
      return opcion;
    }));
  }

  const marcadas = (nombre) => [...form.querySelectorAll(`input[name="${nombre}"]:checked`)].map((m) => m.value);

  // Solo se agota lo que se ofrece.
  function pintarAgotadas(antes) {
    const ofrecidas = marcadas('tallas');
    casillas(document.getElementById('modelo-agotadas'), 'agotadas', ofrecidas, antes);
    document.getElementById('modelo-agotadas-campo').hidden = !actual || !ofrecidas.length;
  }

  function pintarFoto(lado, src) {
    const vista = document.getElementById(`modelo-${lado}-vista`);
    vista.hidden = !src;
    if (src) vista.src = src;
    else vista.removeAttribute('src');
    vista.style.background = form.elements.color.value;
  }

  function abrirModelo(m) {
    actual = m;
    form.reset();
    alerta.hidden = true;
    fotos.frente = null;
    fotos.espalda = null;
    document.getElementById('modelo-titulo').textContent = m ? `Editar ${m.nombre}` : 'Agregar modelo';
    form.elements.nombre.value = m?.nombre || '';
    form.elements.detalle.value = m?.detalle || '';
    form.elements.precio.value = m ? String(Math.round(m.precio_cents / 100)) : '';
    form.elements.color.value = m?.color || '#4db5f2';
    casillas(document.getElementById('modelo-tallas'), 'tallas', datos.tallas, m ? m.tallas : ['S', 'M', 'L', 'XL']);
    pintarAgotadas(m ? m.agotadas : []);
    pintarFoto('frente', m?.frente?.src);
    pintarFoto('espalda', m?.espalda?.src);
    // Un modelo con pedidos no se quita: sus pedidos lo nombran.
    quitar.hidden = !m || m.pedidos > 0;
    guardar.disabled = false;
    dialogo.showModal();
  }

  document.getElementById('modelo-tallas').addEventListener('change', () => pintarAgotadas(marcadas('agotadas')));
  form.elements.color.addEventListener('input', () => {
    for (const lado of ['frente', 'espalda']) document.getElementById(`modelo-${lado}-vista`).style.background = form.elements.color.value;
  });

  for (const lado of ['frente', 'espalda']) {
    document.getElementById(`modelo-${lado}`).addEventListener('change', async (e) => {
      const archivo = e.target.files[0];
      if (!archivo) return;
      alerta.hidden = true;
      try {
        fotos[lado] = await achicarFoto(archivo);
        pintarFoto(lado, fotos[lado].url);
      } catch (err) {
        e.target.value = '';
        alerta.textContent = err.message;
        alerta.hidden = false;
      }
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alerta.hidden = true;
    if (!actual && (!fotos.frente || !fotos.espalda)) {
      alerta.textContent = 'Sube las dos fotos: de frente y de espalda.';
      alerta.hidden = false;
      return;
    }
    guardar.disabled = true;
    const foto = (f) => (f ? { data: f.data, ancho: f.ancho, alto: f.alto } : undefined);
    try {
      await apiRequest(actual ? `${base}/modelos/${encodeURIComponent(actual.modelo_id)}` : `${base}/modelos`, {
        method: actual ? 'PUT' : 'POST',
        body: {
          nombre: form.elements.nombre.value,
          detalle: form.elements.detalle.value,
          precio: Math.round(Number(form.elements.precio.value || 0)),
          color: form.elements.color.value,
          tallas: marcadas('tallas'),
          agotadas: marcadas('agotadas'),
          frente: foto(fotos.frente),
          espalda: foto(fotos.espalda),
        },
      });
      dialogo.close();
      nota.textContent = actual ? 'Guardado. Ya se ve en la página del evento.' : 'Modelo agregado. Ya sale en la página del evento.';
      nota.hidden = false;
      await pintar();
    } catch (err) {
      alerta.textContent = err.message;
      alerta.hidden = false;
      guardar.disabled = false;
    }
  });

  quitar.addEventListener('click', async () => {
    if (!actual || !window.confirm(`¿Quitar el modelo ${actual.nombre}? Deja de salir en la página del evento.`)) return;
    try {
      await apiRequest(`${base}/modelos/${encodeURIComponent(actual.modelo_id)}`, { method: 'DELETE' });
      dialogo.close();
      await pintar();
    } catch (err) {
      alerta.textContent = err.message;
      alerta.hidden = false;
    }
  });

  document.getElementById('camisetas-agregar').addEventListener('click', () => abrirModelo(null));
  dialogo.addEventListener('click', (e) => {
    if (e.target.closest('[data-cerrar]')) dialogo.close();
  });

  await pintar();
})();
