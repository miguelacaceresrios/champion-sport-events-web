# Documentación

Lo que hace falta para entender el sitio y cambiarlo sin romper otra cosa.
Escrita para quien lo mantiene.

## Por dónde empezar

```mermaid
flowchart LR
  q{"¿Qué necesitas?"}
  q -- "entender el sitio" --> mapa["mapa.md"]
  q -- "ver cómo funciona algo" --> flujos["flujos.md"]
  q -- "me pidieron un cambio" --> guia["guia-de-cambios.md"]
```

| Documento | Qué tiene |
| --- | --- |
| [mapa.md](mapa.md) | Vista general con diagramas: piezas, páginas, quién entra a cada una, qué parte del servidor las atiende, roles y permisos. |
| [flujos.md](flujos.md) | Doce procesos paso a paso con su diagrama: petición, cuenta, inscripción y pago, estados, equipos, eventos, categorías, kits, fotos, contraseña, compartir, novedades. |
| [guia-de-cambios.md](guia-de-cambios.md) | Cómo recibir un pedido, zonas del sistema, puntos de choque, "si piden X se toca Y" y la lista de chequeo antes de entregar. |
| [funcionalidades.md](funcionalidades.md) | Cada función en detalle: eventos, inscripciones, categorías, equipos, kits, cuentas, contenido, imágenes, tema. |
| [desarrollo.md](desarrollo.md) | Arrancar, comandos, pruebas, sellado de CSS/JS, integración continua, copias y registro de errores. |
| [arquitectura.md](arquitectura.md) | Cómo está hecho por dentro: carpetas, sesiones, límites, pagos, seguridad, reglas del frontend. |
| [api.md](api.md) | Todas las rutas: quién puede llamarlas, límites y qué devuelven. |
| [base-de-datos.md](base-de-datos.md) | Tablas, columnas, relaciones (con diagrama) y lo que es propio de SQLite. |

Los diagramas son Mermaid: GitHub los dibuja solos. En VS Code, con la
extensión **Markdown Preview Mermaid Support** (`bierner.markdown-mermaid`),
que el proyecto recomienda al abrirlo; después, `Ctrl+Shift+V` sobre el
archivo.

## Mantenerla al día

- Un cambio que agrega una ruta, una tabla o una columna actualiza
  [api.md](api.md) o [base-de-datos.md](base-de-datos.md) en el mismo
  commit.
- Si cambia cómo funciona un proceso, se corrige su diagrama en
  [flujos.md](flujos.md).
- Las decisiones con el cliente (los códigos D00) y los pendientes se llevan
  en un registro interno, fuera del repositorio.
- Si un documento dice algo que el código ya no hace, manda el código y se
  corrige el documento.

La lista completa de qué revisar antes de entregar está en
[guia-de-cambios.md §5](guia-de-cambios.md#5-lista-de-chequeo-antes-de-entregar).
