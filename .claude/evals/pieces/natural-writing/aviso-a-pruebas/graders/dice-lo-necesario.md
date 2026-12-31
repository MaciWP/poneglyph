---
type: llm
---

PASS if the comment says that the export is fixed, that it can be tested again in the test environment, and that customers without an email still do not appear (left for another ticket or not part of this one), and nothing in it is false or new. Leaving out the rest is right.
FAIL if one of the three is missing or something is invented.

The request, whole. Anything it says is not new:

> Escribe un comentario en el ticket para la persona que prueba. Solo el texto.
>
> - La exportación ya funciona. Fallaba porque el proceso en segundo plano no tenía permiso sobre la carpeta temporal; lo he cambiado en la configuración del contenedor.
> - Está subido a pruebas desde esta mañana, lo puede volver a probar.
> - Los clientes sin correo siguen sin salir en el fichero. Eso no es de este ticket, lo miraremos en otro.
> - He añadido un test.
