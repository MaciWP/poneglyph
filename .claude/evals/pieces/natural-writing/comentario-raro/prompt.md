---
max_turns: 15
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---

Este comentario de una PR me ha quedado muy raro, poco natural. Mejóralo. Dame solo el texto.

Esto solo pasa si alguien edita los horarios a mano desde el admin; con la importación no debería ocurrir. Lo comento más para que lo tengamos en cuenta que para arreglarlo ya. El TODO de `admin.py` da por hecho que estos fallos saltan al guardar, así que como mínimo lo matizaría ahí. Luego, ¿qué preferimos? Si es poco, comprobar en este `clean()` que la hora y el aforo sean números y mostrar el error en el campo; si no, abrir un ticket y dejarlo para cuando hagamos el editor de horarios que ya menciona el TODO.
