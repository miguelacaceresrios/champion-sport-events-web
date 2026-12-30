// Boton "Mostrar" en cada campo de contrasena.
//
// En el celular nadie ve lo que escribe en un campo de puntos, y una letra mal
// puesta termina en "credenciales invalidas" y un mensaje por Instagram. Se
// arma desde aqui para no repetir el mismo marcado en cuatro paginas.
(function initPasswordToggles() {
  document.querySelectorAll('.field input[type="password"]').forEach((input) => {
    const wrap = document.createElement('div');
    wrap.className = 'password-wrap';
    input.replaceWith(wrap);
    wrap.append(input);

    const boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'password-toggle';
    boton.textContent = 'Mostrar';
    boton.setAttribute('aria-controls', input.id);
    boton.setAttribute('aria-pressed', 'false');
    boton.setAttribute('aria-label', 'Mostrar contraseña');

    boton.addEventListener('click', () => {
      const visible = input.type === 'password';
      input.type = visible ? 'text' : 'password';
      boton.textContent = visible ? 'Ocultar' : 'Mostrar';
      boton.setAttribute('aria-pressed', String(visible));
      boton.setAttribute('aria-label', visible ? 'Ocultar contraseña' : 'Mostrar contraseña');
      input.focus();
    });

    // Al enviar el formulario vuelve a ocultarse, por si el navegador ofrece
    // guardarla o alguien mira la pantalla despues.
    if (input.form) {
      input.form.addEventListener('submit', () => {
        input.type = 'password';
        boton.textContent = 'Mostrar';
        boton.setAttribute('aria-pressed', 'false');
        boton.setAttribute('aria-label', 'Mostrar contraseña');
      });
    }

    wrap.append(boton);
  });
})();
