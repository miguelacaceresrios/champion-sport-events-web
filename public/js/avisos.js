// Lo normal es publicar un aviso desde el panel: una novedad con etiqueta, que
// lleva a su evento, va primero y se esconde sola (D73). Esta lista queda para lo
// que el panel no sube: un video propio.
//
// Avisos ocasionales de Novedades: un "proximamente", una convocatoria, un
// cambio de fecha. Van primero en Novedades, cada uno en su ficha con el
// afiche y una frase (js/novedades.js los pinta).
//
// Para publicar uno se agrega un objeto a AVISOS con su imagen en
// public/images/novedades/ (WebP; el original en media-original/novedades/).
// Con `hasta` ("AAAA-MM-DD") se esconde solo despues de ese dia, sin tener que
// acordarse de quitarlo; con null queda hasta que se borre de aqui.
//
// Un aviso tambien puede ser un video corto: `video` es el MP4 en
// public/videos/novedades/ e `imagen` su portada (lo primero que se ve y lo que
// queda si el video no carga), con `ancho` y `alto` del video. En la galeria
// anda solo, sin sonido y en bucle mientras se ve.
//
// El afiche manda (Novedades es un tablero, D54/D55): `texto` es una sola frase
// con datos concretos (fecha, formato). Una de relleno ("doce horas de
// resistencia y disciplina") no le dice nada a nadie. El lugar y el detalle
// van dentro del evento, no aqui.
//
// `evento` es el titulo exacto del evento al que lleva el aviso: la galeria
// busca su pagina por ese nombre (asi sirve igual en desarrollo y en el
// servidor de verdad, donde el numero del evento es otro). Si el evento todavia
// no existe, el aviso abre su afiche.
const AVISOS = [];

// "hasta" incluye ese dia completo, en la hora de quien mira.
function avisoVigente(aviso) {
  if (!aviso.hasta) return true;
  return new Date() <= new Date(`${aviso.hasta}T23:59:59`);
}
