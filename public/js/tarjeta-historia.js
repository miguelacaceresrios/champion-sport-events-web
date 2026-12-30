// La tarjeta para historias de Instagram (D58): una imagen vertical de 1080 x
// 1920 con la imagen del evento, el sello de inscrito, el nombre del atleta,
// su equipo y la fecha, lista para subir a historias. Cada inscrito que la
// publica le hace publicidad al evento. Se dibuja aqui, en el navegador, con
// los datos de quien la pide: nada sale a otro servidor. Va en la
// confirmacion del pago y en Mi cuenta.

const HISTORIA_ANCHO = 1080;
const HISTORIA_ALTO = 1920;

// Solo imagenes del propio sitio: una de otro dominio "ensucia" el lienzo y
// el navegador ya no deja sacar la foto. Sin imagen, la tarjeta sale igual.
function imagenParaHistoria(src) {
  return new Promise((listo) => {
    let url;
    try {
      // Contra la base de la pagina (<base href="/">): desde /pago/listo,
      // "images/logo.webp" es /images/logo.webp y no /pago/images/...
      url = new URL(src, document.baseURI);
    } catch {
      listo(null);
      return;
    }
    if (!src || url.origin !== window.location.origin) {
      listo(null);
      return;
    }
    const img = new Image();
    img.onload = () => listo(img);
    img.onerror = () => listo(null);
    img.src = url.href;
  });
}

// El color de un equipo, el mismo de su cartel (css/05-cuenta.css).
function colorDeEquipo(numero) {
  const prueba = document.createElement('span');
  prueba.className = tintaDeEquipo(numero);
  prueba.hidden = true;
  document.body.append(prueba);
  const color = getComputedStyle(prueba).getPropertyValue('--tinta').trim();
  prueba.remove();
  return color || '#f2f2f3';
}

// Parte un texto en las lineas que caben en un ancho (a lo sumo dos), con la
// letra mas grande posible entre maxPx y minPx.
function lineasQueCaben(g, texto, familia, maxPx, minPx, ancho) {
  for (let px = maxPx; px >= minPx; px -= 4) {
    g.font = `${px}px ${familia}`;
    if (g.measureText(texto).width <= ancho) return { px, lineas: [texto] };
  }
  const palabras = texto.split(/\s+/);
  for (let px = maxPx; px >= minPx; px -= 4) {
    g.font = `${px}px ${familia}`;
    for (let corte = palabras.length - 1; corte > 0; corte -= 1) {
      const lineas = [palabras.slice(0, corte).join(' '), palabras.slice(corte).join(' ')];
      if (lineas.every((l) => g.measureText(l).width <= ancho)) return { px, lineas };
    }
  }
  g.font = `${minPx}px ${familia}`;
  return { px: minPx, lineas: [texto] };
}

function rectanguloRedondo(g, x, y, w, h, r) {
  g.beginPath();
  if (g.roundRect) g.roundRect(x, y, w, h, r);
  else g.rect(x, y, w, h);
}

// datos: { titulo, fecha, horaConfirmada, lugar, imagen, nombre, categoria,
// equipo: { nombre, numero } | null }
async function dibujarHistoria(datos) {
  await Promise.all(['150px Anton', '500 34px Oswald', '700 46px Nunito'].map((f) => document.fonts.load(f).catch(() => null)));
  const [logo, foto] = await Promise.all([imagenParaHistoria('images/logo.webp'), imagenParaHistoria(datos.imagen)]);

  const W = HISTORIA_ANCHO;
  const H = HISTORIA_ALTO;
  const M = 84;
  const lienzo = document.createElement('canvas');
  lienzo.width = W;
  lienzo.height = H;
  const g = lienzo.getContext('2d');
  const espaciado = (px) => { if ('letterSpacing' in g) g.letterSpacing = `${px}px`; };

  // El tablero: casi negro con puntos, como el cartel del equipo.
  g.fillStyle = '#0f0f11';
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(242, 242, 243, 0.06)';
  for (let y = 7; y < H; y += 14) for (let x = 7; x < W; x += 14) g.fillRect(x, y, 2, 2);

  // Arriba, la marca. Instagram tapa los primeros 150 px con su barra.
  let y = 180;
  if (logo) {
    const w = 500;
    const h = (w * logo.naturalHeight) / logo.naturalWidth;
    g.drawImage(logo, (W - w) / 2, y, w, h);
    y += h;
  }
  y += 64;

  // La imagen del evento, recortada al marco sin deformarse.
  const fw = W - 2 * M;
  const fh = 560;
  g.save();
  rectanguloRedondo(g, M, y, fw, fh, 12);
  g.clip();
  g.fillStyle = '#18181b';
  g.fillRect(M, y, fw, fh);
  if (foto) {
    const escala = Math.max(fw / foto.naturalWidth, fh / foto.naturalHeight);
    const w = foto.naturalWidth * escala;
    const h = foto.naturalHeight * escala;
    g.drawImage(foto, M + (fw - w) / 2, y + (fh - h) / 2, w, h);
  }
  g.restore();
  g.strokeStyle = 'rgba(242, 242, 243, 0.18)';
  g.lineWidth = 2;
  rectanguloRedondo(g, M, y, fw, fh, 12);
  g.stroke();

  // El sello, como el de la confirmacion: sobre la esquina de la imagen.
  g.save();
  g.translate(W - M - 170, y + fh - 26);
  g.rotate((-8 * Math.PI) / 180);
  g.font = '70px Anton';
  espaciado(4);
  const sello = 'INSCRITO';
  const ancho = g.measureText(sello).width;
  g.fillStyle = 'rgba(15, 15, 17, 0.82)';
  g.fillRect(-ancho / 2 - 22, -56, ancho + 44, 92);
  g.strokeStyle = '#7fd8a8';
  g.lineWidth = 6;
  g.strokeRect(-ancho / 2 - 22, -56, ancho + 44, 92);
  g.fillStyle = '#7fd8a8';
  g.textAlign = 'center';
  g.fillText(sello, 0, 14);
  g.restore();
  g.textAlign = 'left';
  y += fh + 92;

  // El evento, y debajo el nombre en grande.
  g.fillStyle = '#a1a1a9';
  g.font = '500 36px Oswald';
  espaciado(6);
  g.fillText(datos.titulo.toUpperCase(), M, y);
  espaciado(0);
  const { px, lineas } = lineasQueCaben(g, datos.nombre.toUpperCase(), 'Anton', 150, 86, fw);
  g.fillStyle = '#f2f2f3';
  for (const linea of lineas) {
    y += px * 1.04;
    g.fillText(linea, M, y);
  }
  y += 56;

  // La linea picada de la boleta.
  g.strokeStyle = 'rgba(242, 242, 243, 0.32)';
  g.lineWidth = 3;
  g.setLineDash([14, 12]);
  g.beginPath();
  g.moveTo(M, y);
  g.lineTo(W - M, y);
  g.stroke();
  g.setLineDash([]);
  y += 76;

  // Las filas: nombre arriba y valor debajo, como en la boleta.
  const fila = (etiqueta, pintar) => {
    g.fillStyle = '#a1a1a9';
    g.font = '500 30px Oswald';
    espaciado(5);
    g.fillText(etiqueta, M, y);
    espaciado(0);
    pintar(y + 58);
    y += 132;
  };
  const valor = (texto, x, yy, color = '#f2f2f3') => {
    g.fillStyle = color;
    g.font = '700 46px Nunito';
    g.fillText(texto, x, yy);
    return g.measureText(texto).width;
  };
  if (datos.equipo) {
    fila('EQUIPO', (yy) => {
      let x = M;
      if (datos.equipo.numero) x += valor(`${datos.equipo.numero} · `, x, yy, colorDeEquipo(datos.equipo.numero));
      valor(datos.equipo.nombre, x, yy);
    });
  }
  if (datos.categoria) fila('CATEGORÍA', (yy) => valor(datos.categoria, M, yy));
  const fecha = new Date(datos.fecha);
  const dia = fecha.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', timeZone: ZONA });
  const hora = datos.horaConfirmada ? ` · ${formatTime(datos.fecha).replace(/ /g, ' ')}` : '';
  fila('FECHA', (yy) => valor(`${dia.charAt(0).toUpperCase()}${dia.slice(1)}${hora}`, M, yy));
  if (datos.lugar && !/por confirmar/i.test(datos.lugar)) fila('LUGAR', (yy) => valor(datos.lugar, M, yy));

  // Abajo, donde inscribirse.
  g.fillStyle = '#a1a1a9';
  g.font = '500 34px Oswald';
  espaciado(4);
  g.textAlign = 'center';
  g.fillText('CHAMPIONSPORTEVENTS.COM', W / 2, H - 150);
  return lienzo;
}

// La imagen se prepara antes del toque: en el iPhone, compartir solo funciona
// si sale enseguida del toque, sin esperar a que se dibuje. Devuelve el
// archivo y una vista chica para mostrarla.
async function prepararHistoria(datos) {
  const lienzo = await dibujarHistoria(datos);
  const blob = await new Promise((listo) => lienzo.toBlob(listo, 'image/png'));
  const nombre = `${datos.titulo.toLowerCase().normalize('NFD').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-')}-inscrito.png`;
  return { archivo: new File([blob], nombre, { type: 'image/png' }), vista: lienzo.toDataURL('image/jpeg', 0.8) };
}

// En el celular abre el menu de compartir con la imagen (Instagram aparece
// ahi); en el computador la descarga. Devuelve 'compartida', 'cancelada' o
// 'descargada'.
async function compartirHistoria(archivo, titulo) {
  if (navigator.canShare?.({ files: [archivo] })) {
    try {
      await navigator.share({ files: [archivo], title: titulo });
      return 'compartida';
    } catch (err) {
      if (err.name === 'AbortError') return 'cancelada';
    }
  }
  const enlace = document.createElement('a');
  enlace.href = URL.createObjectURL(archivo);
  enlace.download = archivo.name;
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(enlace.href), 5000);
  return 'descargada';
}

// Lo que dice el boton: compartir donde se puede, si no, descargar.
function etiquetaHistoria() {
  const prueba = typeof File === 'function' ? new File([''], 'x.png', { type: 'image/png' }) : null;
  return prueba && navigator.canShare?.({ files: [prueba] }) ? 'Compartir en historias' : 'Descargar para historias';
}

// Los datos de la tarjeta a partir de una inscripcion de Mi cuenta.
function datosDeHistoria(reg, nombre) {
  return {
    titulo: reg.title,
    fecha: reg.starts_at,
    horaConfirmada: reg.time_confirmed !== 0,
    lugar: reg.location,
    imagen: reg.event_image_url,
    nombre,
    categoria: reg.division_label,
    equipo: reg.team ? { nombre: reg.team.name, numero: reg.team.number } : null,
  };
}
