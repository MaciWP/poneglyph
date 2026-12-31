---
name: prompt-design
description: >-
  Escribe, mejora o revisa un prompt o un mensaje que va a leer otro modelo u otra sesión, para que
  pueda empezar sin preguntar lo que aquí ya se sabe. Mira el código antes de escribirlo y separa lo que
  pidió el usuario de lo que se supone. Úsala para "genérame un prompt", "mejora este prompt", "pásale un
  buen prompt", "¿está bien este mensaje para la otra sesión?". No es para instrucciones fijas como
  CLAUDE.md o una skill (harness-config).
disable-model-invocation: false
---

# prompt-design: write a prompt another session can follow

## Definition of Done

- One prompt ready to paste and, outside it, the points only the user can settle.

## Quality Bar

- Its reader never saw this conversation, and starts without asking for anything already known here.

## Write or improve

1. **Look first.** Open the code, tests and rules the prompt touches. Name the real files, causes and limits
   you find. Leave no blank for something you can look up.
2. **Carry over** the goal in the user's words, what is decided, what was tried and failed, and the limits.
   A suspicion stays a suspicion.
3. **Do not decide for the user.** A target, a format or a meaning they left open is a question outside the
   prompt, or goes inside marked as not confirmed.
4. **Say how to check** that it is finished, and what to report.

## Review

Compare the text with what the user asked and with the code: limits lost, orders added, facts that are wrong,
references the reader cannot see, an end nobody can check. Give the corrected text.
