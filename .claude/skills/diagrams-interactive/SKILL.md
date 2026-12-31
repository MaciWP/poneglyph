---
name: diagrams-interactive
description: >-
  Dibuja con Archify un diagrama claro y navegable (HTML con su JSON editable) para entender o
  explicar algo de un vistazo: un proceso de trabajo con sus pasos y decisiones, una arquitectura,
  una secuencia de llamadas, un flujo de datos, un ciclo de vida o cómo encajan las piezas.
  "hazme un diagrama interactivo", "usa Archify", "visualiza la arquitectura", "dibuja el flujo de
  datos de este servicio", "convierte este Mermaid en algo explorable", "hazlo en Excalidraw".
  No es para gráficas de números, ni para un Mermaid en el chat.
---

# Archify

Archify's own `SKILL.md` holds the method. This file only says where it is.

## Definition of Done

- The user has the HTML and its JSON, and the diagram was seen rendered or the report says it was not.
- Every node and arrow comes from code or data that was read, or is marked as the user's description.

## Quality Bar

- Success means the question is answered at a glance. More nodes or decoration add no value.

## Steps

1. Engine: `<Poneglyph repo>/.cache/archify/v3.4.0/archify`. The repo is three folders above the real path
   of this skill. Missing: §Install.
2. Read the engine's `SKILL.md` and follow it. Its relative paths start at the engine folder. Never edit
   the engine or the generated HTML: change the JSON and run it again.
3. Open the result once and fix what does not read well: the engine's checks do not see everything.
4. Leave the HTML and its JSON together in a folder the user can see (not one that starts with a dot), outside
   the Poneglyph repo. If the user asked for an artifact, publish the HTML as one.
5. Excalidraw asked for: also run `node bin/archify.mjs export-excalidraw <diagram.html> <diagram.excalidraw>`
   and give that file. It opens in excalidraw.com with nothing to install. Say that its arrows are not attached:
   moving a box leaves its arrow behind.

## Install

Needs Node 18. Download `https://github.com/tt-a1i/archify/releases/download/v3.4.0/archify.zip` into a new
`v3.4.0` folder, check SHA-256
`559015d0ad1e863ad381d6fe42c0b7362a966a5d3ac41b161681603213dfa799`, unzip it there and run
`node archify/bin/archify.mjs doctor`. Stop on a mismatch.

To update, only when the user asks: same steps in a new version folder, one real diagram, then change the
version and the SHA in this file. If you are in another repo, tell the user the pin still has to change:
otherwise the next session goes back to the old version.
