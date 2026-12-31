---
max_turns: 15
timeout_seconds: 300
allowed_tools: [Read, Glob, Grep, Skill]
---

Contesta a este comentario de un revisor como lo diría yo. Dame solo el texto.

El revisor dice: «¿Por qué se valida el dominio de la URL al importar? Si solo pueden importar los administradores, no veo qué aporta».

Lo que hay: puse la validación por si alguien editaba el fichero a mano y metía una URL cualquiera. Tiene razón: solo importa el personal desde el admin. La quito en esta PR.

Otras respuestas mías:
- «Tienes razón, estaba repetido. Lo he juntado en una función.»
- «Creo que así se lee mejor.»
- «Se me pasó. Mejor como lo dices tú.»
