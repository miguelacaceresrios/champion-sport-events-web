// La pestaña Resultados de Inscritos (D98): se elige el Excel o se pega la tabla, se ve
// como va a quedar y se publica. Lee la tabla js/leer-tabla.js.
(function initResultadosPanel() {
  const id = idDeLaRuta();
  const pestana = document.getElementById('vista-tab-resultados');
  if (!id || !pestana) return;
  const ruta = `api/events/${encodeURIComponent(id)}/resultados`;
  const $ = (n) => document.getElementById(`res-${n}`);
  let lista = null;

  function avisar(texto) {
    $('alerta').textContent = texto || '';
    $('alerta').hidden = !texto;
    if (texto) $('alerta').scrollIntoView({ block: 'center' });
  }

  async function estado() {
    try {
      const { filas, updated_at: cuando } = await apiRequest(ruta);
      $('publicado').hidden = !filas.length;
      if (filas.length) {
        $('cuantos').textContent = `${cuentaTexto(filas.length, 'resultado publicado', 'resultados publicados')} el ${new Date(sqlToIso(cuando)).toLocaleDateString('es-CO', { day: 'numeric', month: 'long', timeZone: 'America/Bogota' })}`;
        $('ver').href = `/eventos/${encodeURIComponent(id)}#resultados`;
      }
      $('subir-titulo').textContent = filas.length ? 'Cambiar la tabla' : 'Subir la tabla';
    } catch (err) {
      avisar(err.message);
    }
  }

  function revisar(tabla) {
    avisar('');
    lista = entenderTabla(tabla);
    const campos = [['puesto', 'Puesto'], ['nombre', 'Nombre'], ['equipo', 'Equipo'], ['categoria', 'Categoría'], ['marca', lista.nombreMarca || 'Tiempo']]
      .filter(([campo]) => lista.filas.some((f) => f[campo]));
    const celda = (tag, texto) => Object.assign(document.createElement(tag), { textContent: texto });
    const fila = (celdas) => { const tr = document.createElement('tr'); tr.append(...celdas); return tr; };
    $('cabeza').replaceChildren(fila(campos.map(([, titulo]) => celda('th', titulo))));
    $('muestra').replaceChildren(...lista.filas.slice(0, 8).map((f) => fila(campos.map(([campo, titulo]) => {
      const td = celda('td', f[campo] || '–');
      td.dataset.label = titulo;
      return td;
    }))));
    $('total').textContent = `Se van a publicar ${cuentaTexto(lista.filas.length, 'resultado', 'resultados')}${lista.filas.length > 8 ? '. Estos son los primeros 8' : ''}:`;
    $('fuera').textContent = lista.ignoradas.length ? `No se publican estas columnas: ${lista.ignoradas.join(', ')}.` : '';
    $('previa').hidden = false;
    $('previa').scrollIntoView({ block: 'start' });
  }

  function cerrarPrevia() {
    lista = null;
    $('previa').hidden = true;
    $('archivo').value = '';
    $('pegado').value = '';
  }

  const intentar = async (leer) => {
    try {
      revisar(await leer());
    } catch (err) {
      $('previa').hidden = true;
      lista = null;
      avisar(err.message);
    }
  };
  $('archivo').addEventListener('change', () => {
    const [archivo] = $('archivo').files;
    if (archivo) intentar(() => leerArchivo(archivo));
  });
  $('leer').addEventListener('click', () => intentar(async () => {
    if (!$('pegado').value.trim()) throw new Error('Pega primero la tabla, con sus títulos.');
    return leerTexto($('pegado').value);
  }));
  $('cancelar').addEventListener('click', cerrarPrevia);

  $('publicar').addEventListener('click', async () => {
    $('publicar').disabled = true;
    try {
      await apiRequest(ruta, { method: 'PUT', body: { filas: lista.filas, nombre_marca: lista.nombreMarca } });
      cerrarPrevia();
      avisar('');
      await estado();
      $('publicado').scrollIntoView({ block: 'center' });
    } catch (err) {
      avisar(err.message);
    } finally {
      $('publicar').disabled = false;
    }
  });
  $('quitar').addEventListener('click', async () => {
    if (!window.confirm('¿Quitar los resultados de la página del evento?')) return;
    try {
      await apiRequest(ruta, { method: 'DELETE' });
      await estado();
    } catch (err) {
      avisar(err.message);
    }
  });

  pestana.addEventListener('mostrada', estado);
})();
