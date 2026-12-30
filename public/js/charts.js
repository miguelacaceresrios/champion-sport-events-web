// Graficos del panel de admin, en SVG.
//
// Dos restricciones del sitio mandan en como esta hecho esto:
// - El CSP bloquea estilos en linea, asi que nada se posiciona con el.style:
//   todo es atributo SVG (x, y, width, transform, visibility), que si se permite.
// - Las etiquetas pueden traer texto escrito por usuarios (una ciudad), asi que
//   nunca innerHTML: siempre textContent.
//
// Todas las series son de una sola medida, asi que van en UN color (el de datos
// de la marca). Un color por barra solo tendria sentido si cada barra fuera una
// serie distinta, y aqui no lo es.

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(tag, attrs = {}, text) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  if (text !== undefined) el.textContent = text;
  return el;
}

const formatCount = (n) => new Intl.NumberFormat('es').format(n);

// Columna con el extremo del dato redondeado y la base recta (arranca de la
// linea base, no flota). r se recorta para columnas cortas.
function columnPath(x, baseline, w, h, radius) {
  const r = Math.min(radius, h, w / 2);
  const top = baseline - h;
  return `M${x},${baseline}V${top + r}A${r},${r} 0 0 1 ${x + r},${top}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${top + r}V${baseline}Z`;
}

// Escala "limpia" para el eje: 0 / 5 / 10, nunca 0 / 3.4 / 6.8. Con pocos
// datos, par: 0 / 1 / 2 y no 0 / 0.5 / 1 (no existe media inscripcion).
function niceMax(max) {
  if (max <= 6) return Math.max(2, Math.ceil(max / 2) * 2);
  const pow = 10 ** Math.floor(Math.log10(max));
  const steps = [1, 2, 2.5, 5, 10];
  const step = steps.find((s) => max <= s * pow) * pow;
  return step;
}

// Tooltip dentro del SVG: se mueve con el atributo transform, no con estilos.
function createTooltip(svg, width) {
  const group = svgEl('g', { class: 'chart-tip', visibility: 'hidden', 'aria-hidden': 'true' });
  const box = svgEl('rect', { rx: 6, ry: 6, class: 'chart-tip-box' });
  const label = svgEl('text', { class: 'chart-tip-label', x: 12, y: 20 });
  const value = svgEl('text', { class: 'chart-tip-value', x: 12, y: 40 });
  group.append(box, label, value);
  svg.append(group);

  return {
    show(title, detail, anchorX, anchorY) {
      label.textContent = title;
      value.textContent = detail;
      group.setAttribute('visibility', 'visible');
      const w = Math.max(label.getComputedTextLength(), value.getComputedTextLength()) + 24;
      box.setAttribute('width', w);
      box.setAttribute('height', 52);
      const x = Math.min(Math.max(anchorX - w / 2, 0), width - w);
      const y = Math.max(anchorY - 60, 0);
      group.setAttribute('transform', `translate(${x},${y})`);
    },
    hide() {
      group.setAttribute('visibility', 'hidden');
    },
  };
}

// La serie por semana tiene su tabla gemela: el tooltip es un extra, ningun
// valor depende de pasar el mouse por encima. (Los repartos ya escriben cada
// valor en su fila.)
function dataTable(rows, { labelHeader, valueHeader, formato = formatCount }) {
  const details = document.createElement('details');
  details.className = 'chart-data';
  const summary = document.createElement('summary');
  summary.textContent = 'Ver datos';
  const table = document.createElement('table');
  table.className = 'table table-compact';
  const head = table.createTHead().insertRow();
  for (const text of [labelHeader, valueHeader]) {
    const th = document.createElement('th');
    th.textContent = text;
    head.append(th);
  }
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    tr.insertCell().textContent = row.label;
    tr.insertCell().textContent = formato(row.value);
  }
  details.append(summary, table);
  return details;
}

function emptyChart(mount, message) {
  const p = document.createElement('p');
  p.className = 'chart-empty';
  p.textContent = message;
  mount.append(p);
}

// Reparto por categoria (genero, edad, ciudad...): una fila por categoria con
// el nombre, la cifra y el porcentaje escritos, y debajo una barra sobre una
// pista que es el total, como el medidor de cupos de la pagina del evento.
// Antes era un SVG con los nombres en una columna fija al 36% del ancho: en
// las tarjetas anchas las barras quedaban lejos de su nombre y un cero parecia
// una barra que no cargo. Como cada valor ya va escrito, no hace falta tooltip
// ni tabla aparte.
// formato: como se escribe cada cifra (pesos, por ejemplo). textoUnico: si todo cae en
// una sola fila, una frase en vez de una barra al 100 % que no dice nada (D82).
function renderBarChart(mount, rows, { unit = 'inscritos', labelHeader = 'Categoría', totalLabel, formato = formatCount, textoUnico } = {}) {
  mount.textContent = '';
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  if (rows.length === 0 || total === 0) {
    emptyChart(mount, 'Todavía no hay datos para mostrar.');
    return;
  }
  const conDatos = rows.filter((r) => r.value > 0);
  if (textoUnico && conDatos.length === 1) {
    const p = document.createElement('p');
    p.className = 'chart-unico';
    p.textContent = typeof textoUnico === 'function' ? textoUnico(conDatos[0]) : textoUnico;
    mount.append(p);
    return;
  }

  const list = document.createElement('ol');
  list.className = 'reparto';
  list.setAttribute('aria-label', labelHeader);
  const filas = rows.map((row) => {
    const li = document.createElement('li');
    li.className = row.value > 0 ? 'reparto-fila' : 'reparto-fila is-cero';
    const nombre = document.createElement('span');
    nombre.className = 'reparto-nombre';
    nombre.textContent = row.label;
    const cifra = document.createElement('span');
    cifra.className = 'reparto-cifra';
    cifra.textContent = formato(row.value);
    const unidad = document.createElement('span');
    unidad.className = 'visually-hidden';
    unidad.textContent = ` ${unit},`;
    cifra.append(unidad);
    const pct = document.createElement('span');
    pct.className = 'reparto-pct';
    pct.textContent = `${Math.round((row.value / total) * 100)}%`;
    li.append(nombre, cifra, pct);
    list.append(li);
    return [li, row.value];
  });

  // El total al pie, cuando la lista es para pedir algo (las camisetas).
  if (totalLabel) {
    const li = document.createElement('li');
    li.className = 'reparto-total';
    const nombre = document.createElement('span');
    nombre.className = 'reparto-total-nombre';
    nombre.textContent = totalLabel;
    const cifra = document.createElement('span');
    cifra.className = 'reparto-cifra';
    cifra.textContent = formatCount(total);
    li.append(nombre, cifra);
    list.append(li);
  }
  mount.append(list);

  // Las barras se dibujan con la lista ya en la pagina, al ancho real de su
  // fila (en Ciudad las filas van en dos columnas). Atributos SVG y no
  // el.style, por el CSP.
  for (const [li, value] of filas) {
    const width = Math.max(li.clientWidth, 1);
    const svg = svgEl('svg', { width, height: 8, viewBox: `0 0 ${width} 8`, class: 'reparto-barra', 'aria-hidden': 'true' });
    svg.append(svgEl('rect', { x: 0, y: 0, width, height: 8, rx: 3, class: 'reparto-pista' }));
    // Un 1 entre quinientos igual se ve: nunca menos de 6px.
    if (value > 0) svg.append(svgEl('rect', { x: 0, y: 0, width: Math.max((value / total) * width, 6), height: 8, rx: 3, class: 'chart-bar' }));
    li.append(svg);
  }
}

// Columnas por semana: la serie de las ultimas semanas (cada fila es el lunes
// que la empieza), con eje Y limpio.
function renderColumnChart(mount, rows, {
  unit = 'inscripciones', rango = 'las últimas 12 semanas', prefijo = 'Semana del ', encabezado = 'Inscripciones', columnaFecha = 'Semana del',
  formato = formatCount, formatoEje = formato, todasLasCifras = false,
} = {}) {
  mount.textContent = '';
  const total = rows.reduce((sum, r) => sum + r.value, 0);
  // Todas las semanas en cero eran una grilla vacia que parecia rota.
  if (!total) {
    emptyChart(mount, 'Todavía no hay datos para mostrar.');
    return;
  }

  const width = Math.max(mount.clientWidth, 220);
  const plotH = 150;
  const axisH = 26;
  // Con pesos el eje dice "$ 4 M": necesita mas lugar que un conteo.
  const left = formatoEje === formatCount ? 30 : 58;
  // Arriba queda lugar para la cifra de la semana mas fuerte.
  const top = 22;
  const height = top + plotH + axisH;
  const slot = (width - left) / rows.length;
  // Con pocas columnas (las visitas de los primeros dias) van mas anchas.
  const barW = Math.min(Math.max(slot - 4, 2), rows.length <= 10 ? 44 : 24);
  const maxValue = niceMax(Math.max(...rows.map((r) => r.value), 1));
  const baseline = top + plotH;

  const svg = svgEl('svg', {
    width, height, viewBox: `0 0 ${width} ${height}`, role: 'group', class: 'chart-svg',
    'aria-label': `${formatCount(total)} ${unit} en ${rango}`,
  });
  const tip = createTooltip(svg, width);

  // Eje Y: marcas enteras (0, la mitad si es entera, el maximo) y lineas
  // guia finas.
  for (const tick of [0, maxValue / 2, maxValue].filter(Number.isInteger)) {
    const y = baseline - (tick / maxValue) * plotH;
    svg.append(svgEl('line', { x1: left, x2: width, y1: y, y2: y, class: 'chart-gridline', 'aria-hidden': 'true' }));
    svg.append(svgEl('text', { x: left - 6, y, class: 'chart-axis', 'text-anchor': 'end', 'dominant-baseline': 'central', 'aria-hidden': 'true' },
      formatoEje(tick)));
  }

  // Solo la semana mas fuerte lleva su cifra encima (si empatan, la mas
  // reciente); las demas se leen contra el eje o en "Ver datos".
  const peak = rows.reduce((best, r, i) => (r.value >= rows[best].value ? i : best), 0);

  // Una etiqueta cada tantas semanas como hagan falta para que no se pisen
  // (en el celular, una de cada tres), contando desde la actual hacia atras:
  // la de esta semana siempre queda rotulada.
  const cadaCuantas = Math.ceil(56 / slot);
  const dayFmt = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  rows.forEach((row, i) => {
    const x = left + i * slot + (slot - barW) / 2;
    const h = (row.value / maxValue) * plotH;
    const date = dayFmt.format(new Date(`${row.label}T00:00:00Z`));

    if (h > 0) svg.append(svgEl('path', { d: columnPath(x, baseline, barW, h, 4), class: 'chart-bar', 'aria-hidden': 'true' }));
    if (i === peak || (todasLasCifras && row.value > 0)) {
      svg.append(svgEl('text', { x: x + barW / 2, y: baseline - h - 7, class: 'chart-value', 'text-anchor': 'middle', 'aria-hidden': 'true' },
        formatoEje(row.value)));
    }

    if ((rows.length - 1 - i) % cadaCuantas === 0) {
      svg.append(svgEl('text', { x: x + barW / 2, y: baseline + 16, class: 'chart-axis', 'text-anchor': 'middle', 'aria-hidden': 'true' }, date));
    }

    const hit = svgEl('rect', {
      x: left + i * slot, y: top, width: slot, height: plotH, class: 'chart-hit', tabindex: 0,
      role: 'img', 'aria-label': `${prefijo}${date}: ${formato(row.value)} ${unit}`,
    });
    const show = () => tip.show(`${prefijo}${date}`, `${formato(row.value)} ${unit}`, x + barW / 2, baseline - h);
    hit.addEventListener('mouseenter', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('mouseleave', tip.hide);
    hit.addEventListener('blur', tip.hide);
    svg.append(hit);
  });

  svg.append(svg.querySelector('.chart-tip'));
  const tableRows = rows.map((r) => ({ label: dayFmt.format(new Date(`${r.label}T00:00:00Z`)), value: r.value }));
  mount.append(svg, dataTable(tableRows, { labelHeader: columnaFecha, valueHeader: encabezado, formato }));
}

// --- D82: los numeros de un evento --------------------------------------------------

// Pesos cortos para un eje: "$ 4,5 M", "$ 600 mil".
function pesosCortos(cents) {
  const pesos = cents / 100;
  if (pesos >= 1_000_000) return `$ ${new Intl.NumberFormat('es-CO', { maximumFractionDigits: 1 }).format(pesos / 1_000_000)} M`;
  if (pesos >= 1000) return `$ ${Math.round(pesos / 1000)} mil`;
  return `$ ${formatCount(pesos)}`;
}

const diaFmt = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fechaDeDia = (dia) => diaFmt.format(new Date(`${dia}T00:00:00Z`));
const diasEntreDias = (a, b) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

// Camino a la meta: los equipos (o personas) pagados acumulados dia a dia, la meta
// como una linea de referencia y, si todavia hay tiempo, el ritmo que hace falta para
// llegar a ella el dia del cierre. Una sola medida en un eje.
function renderCamino(mount, c, { alto = 160 } = {}) {
  mount.textContent = '';
  const serie = c.serie || [];
  if (!serie.length) {
    emptyChart(mount, 'Todavía no hay datos para mostrar.');
    return;
  }
  const width = Math.max(mount.clientWidth, 240);
  const top = 20;
  const axisH = 26;
  const left = 30;
  const right = 14;
  const height = top + alto + axisH;
  const baseline = top + alto;
  const ultimo = serie[serie.length - 1].dia;
  const conRitmo = Boolean(c.meta) && c.total < c.meta && c.cierre > c.hoy;
  const fin = conRitmo ? c.cierre : ultimo;
  const inicio = serie[0].dia;
  const dias = Math.max(diasEntreDias(inicio, fin), 1);
  const x = (dia) => left + (diasEntreDias(inicio, dia) / dias) * (width - left - right);
  const maxY = c.meta && c.meta >= c.total ? c.meta : niceMax(Math.max(c.meta || 0, c.total, 1));
  const y = (n) => baseline - (n / maxY) * alto;

  const unidad = c.unidad === 'equipos' ? ['equipo', 'equipos'] : ['persona', 'personas'];
  const cuantos = (n) => `${formatCount(n)} ${n === 1 ? unidad[0] : unidad[1]}`;
  const svg = svgEl('svg', {
    width, height, viewBox: `0 0 ${width} ${height}`, role: 'group', class: 'chart-svg',
    'aria-label': `${cuantos(c.total)} pagados${c.meta ? ` de ${formatCount(c.meta)}` : ''}`,
  });
  const tip = createTooltip(svg, width);

  for (const tick of [0, maxY]) {
    svg.append(svgEl('line', { x1: left, x2: width - right, y1: y(tick), y2: y(tick), class: 'chart-gridline', 'aria-hidden': 'true' }));
    svg.append(svgEl('text', { x: left - 6, y: y(tick), class: 'chart-axis', 'text-anchor': 'end', 'dominant-baseline': 'central', 'aria-hidden': 'true' }, formatCount(tick)));
  }
  if (c.meta) {
    svg.append(svgEl('line', { x1: left, x2: width - right, y1: y(c.meta), y2: y(c.meta), class: 'chart-meta', 'aria-hidden': 'true' }));
    svg.append(svgEl('text', { x: left + 4, y: y(c.meta) + 14, class: 'chart-meta-texto', 'aria-hidden': 'true' }, `Meta: ${cuantos(c.meta)}`));
  }

  // Escalones: el numero cambia el dia que entra un pago y se queda asi.
  let d = `M${x(serie[0].dia)},${y(serie[0].n)}`;
  for (const p of serie.slice(1)) d += `H${x(p.dia)}V${y(p.n)}`;
  svg.append(svgEl('path', { d, class: 'chart-linea', 'aria-hidden': 'true' }));
  if (conRitmo) {
    svg.append(svgEl('path', { d: `M${x(ultimo)},${y(c.total)}L${x(c.cierre)},${y(c.meta)}`, class: 'chart-ritmo', 'aria-hidden': 'true' }));
  }
  svg.append(svgEl('circle', { cx: x(ultimo), cy: y(c.total), r: 4.5, class: 'chart-punto', 'aria-hidden': 'true' }));
  svg.append(svgEl('text', {
    x: x(ultimo), y: y(c.total) - 10, class: 'chart-value', 'text-anchor': x(ultimo) > width - 40 ? 'end' : 'middle', 'aria-hidden': 'true',
  }, formatCount(c.total)));

  // Abajo: el primer dia, hoy y el cierre, sin que se pisen.
  const marcas = [[inicio, fechaDeDia(inicio)], [ultimo, ultimo === c.hoy ? 'Hoy' : fechaDeDia(ultimo)]];
  if (conRitmo) marcas.push([c.cierre, fechaDeDia(c.cierre)]);
  let ultimaX = -Infinity;
  for (const [dia, texto] of marcas) {
    const px = x(dia);
    if (px - ultimaX < 54) continue;
    const ancla = px < left + 20 ? 'start' : px > width - right - 20 ? 'end' : 'middle';
    svg.append(svgEl('text', { x: px, y: baseline + 17, class: 'chart-axis', 'text-anchor': ancla, 'aria-hidden': 'true' }, texto));
    ultimaX = px;
  }

  // Un blanco por dia para el tooltip, mas ancho que la linea.
  const paso = (x(ultimo) - x(inicio)) / Math.max(serie.length - 1, 1);
  for (const p of serie) {
    const hit = svgEl('rect', {
      x: x(p.dia) - Math.max(paso, 8) / 2, y: top, width: Math.max(paso, 8), height: alto, class: 'chart-hit', tabindex: 0,
      role: 'img', 'aria-label': `${fechaDeDia(p.dia)}: ${cuantos(p.n)}`,
    });
    const show = () => tip.show(fechaDeDia(p.dia), cuantos(p.n), x(p.dia), y(p.n));
    hit.addEventListener('mouseenter', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('mouseleave', tip.hide);
    hit.addEventListener('blur', tip.hide);
    svg.append(hit);
  }
  svg.append(svg.querySelector('.chart-tip'));
  mount.append(svg);

  if (conRitmo) {
    const leyenda = document.createElement('p');
    leyenda.className = 'chart-leyenda';
    const muestra = (clase) => {
      const s = svgEl('svg', { width: 22, height: 8, viewBox: '0 0 22 8', 'aria-hidden': 'true' });
      s.append(svgEl('line', { x1: 0, x2: 22, y1: 4, y2: 4, class: clase }));
      return s;
    };
    const uno = document.createElement('span');
    uno.append(muestra('chart-linea'), ` ${unidad[1].charAt(0).toUpperCase()}${unidad[1].slice(1)} pagados`);
    const dos = document.createElement('span');
    dos.append(muestra('chart-ritmo'), ` Ritmo para llegar a ${formatCount(c.meta)}`);
    leyenda.append(uno, dos);
    mount.append(leyenda);
  }
  mount.append(dataTable(serie.map((p) => ({ label: fechaDeDia(p.dia), value: p.n })), { labelHeader: 'Día', valueHeader: `${unidad[1].charAt(0).toUpperCase()}${unidad[1].slice(1)} pagados` }));
}

// De la visita al pago: cada paso con su cifra y que parte es de la visita. La barra
// se mide contra el paso mas grande, no contra la suma.
function renderEmbudo(mount, pasos) {
  mount.textContent = '';
  const base = Math.max(...pasos.map((p) => p.value), 0);
  if (!base) {
    emptyChart(mount, 'Todavía no hay visitas ni inscripciones.');
    return;
  }
  const primero = pasos[0].value;
  const list = document.createElement('ol');
  list.className = 'reparto embudo';
  list.setAttribute('aria-label', 'De la visita al pago');
  const filas = pasos.map((paso, i) => {
    const li = document.createElement('li');
    li.className = paso.value > 0 ? 'reparto-fila' : 'reparto-fila is-cero';
    const nombre = document.createElement('span');
    nombre.className = 'reparto-nombre';
    nombre.textContent = paso.label;
    const cifra = document.createElement('span');
    cifra.className = 'reparto-cifra';
    cifra.textContent = formatCount(paso.value);
    const pct = document.createElement('span');
    pct.className = 'reparto-pct';
    pct.textContent = i > 0 && primero > 0 ? `${Math.round((paso.value / primero) * 100)}%` : '';
    li.append(nombre, cifra, pct);
    if (paso.nota) {
      const nota = document.createElement('span');
      nota.className = 'embudo-nota';
      nota.textContent = paso.nota;
      li.append(nota);
    }
    list.append(li);
    return [li, paso.value];
  });
  mount.append(list);
  for (const [li, value] of filas) {
    const width = Math.max(li.clientWidth, 1);
    const svg = svgEl('svg', { width, height: 8, viewBox: `0 0 ${width} 8`, class: 'reparto-barra', 'aria-hidden': 'true' });
    svg.append(svgEl('rect', { x: 0, y: 0, width, height: 8, rx: 3, class: 'reparto-pista' }));
    if (value > 0) svg.append(svgEl('rect', { x: 0, y: 0, width: Math.max((value / base) * width, 6), height: 8, rx: 3, class: 'chart-bar' }));
    li.insertBefore(svg, li.querySelector('.embudo-nota'));
  }
}

// Columnas chicas, sin eje: las visitas de las ultimas dos semanas en la mesa de
// control. Cada columna tiene su tooltip y la cifra total va escrita al lado.
function renderMiniColumnas(mount, serie, { unit = 'visitas' } = {}) {
  mount.textContent = '';
  const width = Math.max(mount.clientWidth, 140);
  const alto = 40;
  const axisH = 16;
  const height = alto + axisH + 4;
  const max = Math.max(...serie.map((r) => r.value), 1);
  const slot = width / serie.length;
  const barW = Math.min(Math.max(slot - 3, 2), 18);
  const total = serie.reduce((s, r) => s + r.value, 0);
  const svg = svgEl('svg', {
    width, height, viewBox: `0 0 ${width} ${height}`, role: 'group', class: 'chart-svg',
    'aria-label': `${formatCount(total)} ${unit} en ${serie.length} días`,
  });
  const tip = createTooltip(svg, width);
  const baseline = alto + 2;
  svg.append(svgEl('line', { x1: 0, x2: width, y1: baseline, y2: baseline, class: 'chart-gridline', 'aria-hidden': 'true' }));
  serie.forEach((r, i) => {
    const x = i * slot + (slot - barW) / 2;
    const h = (r.value / max) * (alto - 4);
    if (h > 0) svg.append(svgEl('path', { d: columnPath(x, baseline, barW, Math.max(h, 2), 3), class: 'chart-bar', 'aria-hidden': 'true' }));
    const hit = svgEl('rect', {
      x: i * slot, y: 0, width: slot, height: baseline, class: 'chart-hit', tabindex: 0,
      role: 'img', 'aria-label': `${fechaDeDia(r.label)}: ${formatCount(r.value)} ${unit}`,
    });
    const show = () => tip.show(fechaDeDia(r.label), `${formatCount(r.value)} ${unit}`, x + barW / 2, baseline - h);
    hit.addEventListener('mouseenter', show);
    hit.addEventListener('focus', show);
    hit.addEventListener('mouseleave', tip.hide);
    hit.addEventListener('blur', tip.hide);
    svg.append(hit);
  });
  svg.append(svgEl('text', { x: 0, y: baseline + 13, class: 'chart-axis', 'aria-hidden': 'true' }, fechaDeDia(serie[0].label)));
  svg.append(svgEl('text', { x: width, y: baseline + 13, class: 'chart-axis', 'text-anchor': 'end', 'aria-hidden': 'true' }, 'Hoy'));
  svg.append(svg.querySelector('.chart-tip'));
  mount.append(svg);
}

// Medidor de ocupacion: la pista es un tono claro del mismo azul, asi el
// "cuanto falta" tambien se lee. Al lado va el porcentaje o, si se pasa,
// la cuenta ("14 / 60"), que es lo que se mira en las tablas.
function occupancyMeter(pct, label) {
  const wrap = document.createElement('span');
  wrap.className = 'meter';
  const width = 72;
  const svg = svgEl('svg', { width, height: 8, viewBox: `0 0 ${width} 8`, role: 'img', 'aria-label': `Ocupación ${pct}%` });
  svg.append(svgEl('rect', { x: 0, y: 0, width, height: 8, rx: 4, class: 'meter-track' }));
  const fill = Math.min(Math.max(pct, 0), 100) / 100 * width;
  if (fill > 0) svg.append(svgEl('rect', { x: 0, y: 0, width: Math.max(fill, 8), height: 8, rx: 4, class: 'meter-fill' }));
  const text = document.createElement('span');
  text.textContent = label || `${pct}%`;
  wrap.append(svg, text);
  return wrap;
}
