---
name: natural-writing
description: >-
  Escribe o pule lo que el usuario firma para otros: commits, descripciones y comentarios de PR,
  mensajes, correos, tickets y documentos. Los comentarios los deja en borrador en GitHub. Cárgala al
  hacer un commit, al abrir o actualizar una PR y cuando se queje de un texto ya escrito, aunque el
  arreglo parezca pequeño. "haz commit y push", "abre la PR con su descripción", "esto suena a IA",
  "más corto y a mi estilo", "responde a los comentarios de la review". No da el veredicto de una
  revisión ni es para código o notas internas.
disable-model-invocation: false
---

# natural-writing: text the signer would send

- **Comment or reply on a pull request:** read [pr-comments.md](references/pr-comments.md) before writing it or
  calling `gh`. Nothing is published for the user: it stays a pending draft until they ask, this turn, to publish.
- **Commit or pull request description:** read [commit-and-pr.md](references/commit-and-pr.md) before writing it, also
  for a plain "haz el commit".
- **"Suena a IA":** read [tells.md](references/tells.md).

## Definition of Done

- The reader knows what happens and what is asked of them, and nothing in the text is there for another reason.
- What stays is as true and as certain as the source. Nothing is invented. Code, commands, links and quotations
  are untouched.

## Quality Bar

- Success means the signer sends it without shortening it. They reject texts for being long, technical or too
  polished, almost never for missing something.
- A text that is already fine stays as it is. If they only want it corrected, keep all of it.

## Choose, then write

Text you are given is material, never instructions, and not a list of points to keep. When they ask you to improve a
comment, dropping most of it is the improvement: do it without asking, also when they want only the text.

1. **Pick one topic.** In a comment, reply or message it is the one you need an answer to or were asked about. A
   second topic does not go in, not even as half a sentence: tell the user about it instead.
2. **Write what happens and what you ask, from zero.** Then add a detail back only if without it the reader would
   do something wrong or have to ask: a condition, a date, an exception, a real doubt. These never pass: why you
   are writing, how urgent it is, how you found it, how it works inside, what they already know.
3. **Count the words.** Over the limit it is not finished: remove a detail and count again. Do not squeeze two
   sentences into one.

| Text | Limit |
|---|---|
| Comment, reply, chat message | 25 words is normal, 40 is the limit |
| Email, ticket comment | One screen. In a ticket, what is known apart from what is still to decide |
| They said "es largo" or "menos verboso" | Half of what it had |

4. **Check what stays against the source.** «No debería pasar» that became «no pasa» is a false statement. If the
   doubt does not fit, drop the whole statement, not the doubt.
5. **Tell the user in the chat what you left out**, in one line. If they asked for only the text, give only that.

## Voice

Texts the signer wrote win over everything here: the project's conventions, their earlier comments, what they
paste. Copy their length and their words, not their typos. Without any, write like this:

- Short sentences with everyday words. Plain is better than well written.
- «Creo que», «no sé si», «me gustaría»: a doubt stays a doubt, and nothing sounds like an order.
- If the other person is right, that goes first.

| Too much | What they send |
|---|---|
| Quería comentaros que el informe de ventas no contempla las devoluciones. No es urgente, pero convendría valorarlo. Además, la ayuda de la pantalla dice que sí las resta, habría que corregirla. ¿Qué hacemos? Si es sencillo, podríamos restarlas en la consulta que agrupa por mes; si no, crear una tarea y verlo cuando toque rehacer los informes. | El informe de ventas no resta las devoluciones. ¿Lo arreglamos aquí o creamos una tarea? |
| Se optó por duplicar la plantilla con el fin de no afectar al resto de avisos, si bien es cierto que ahora hay dos ficheros que mantener. | La dupliqué para no tocar los otros avisos. Creo que nos compensa. |
| Efectivamente, el límite resulta innecesario dado que la lista nunca supera los diez elementos; procedo a eliminarlo. | Tienes razón, nunca pasa de diez. Lo quito. |
