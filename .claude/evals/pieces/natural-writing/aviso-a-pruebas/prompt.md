---
max_turns: 15
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---

Escribe un comentario en el ticket para la persona que prueba. Solo el texto.

- La exportación ya funciona. Fallaba porque el proceso en segundo plano no tenía permiso sobre la carpeta temporal; lo he cambiado en la configuración del contenedor.
- Está subido a pruebas desde esta mañana, lo puede volver a probar.
- Los clientes sin correo siguen sin salir en el fichero. Eso no es de este ticket, lo miraremos en otro.
- He añadido un test.
