---
name: ui-design
description: >-
  Diseña y ajusta la interfaz de una app con su propio estilo: pantallas nuevas, componentes,
  estados, hover, espaciado y accesibilidad, comprobando dónde más se usa lo compartido. Úsala
  para "diseña la pantalla nueva", "cambia el hover de este botón", "que use el mismo estilo que
  el resto", "esto no queda profesional", "parece hecho por una IA". Si el proyecto trae su
  propia skill de diseño (impeccable u otra), va esa y no esta. No es para una página o un
  informe suelto, que se publica como artefacto.
disable-model-invocation: false
---

# ui-design: the app's own look first

## Definition of Done

- The change follows the app's look, and the report names every screen that uses an edited shared part.
- Each state the request needs (hover, focus, disabled, loading, error, empty) was seen rendered, or the
  report says which one was not.

## Quality Bar

- Success means consistent, accessible and faithful to the brief. Novelty and extra screens add no value.

## Before the first edit

1. **The project has its own design skills** (its `AGENTS.md` or skills folder names them): load those and
   leave this one. Their rules win.
2. **Design file:** read the first of `docs/DESIGN_SYSTEM.md`, `docs/DESIGN.md`, `DESIGN_SYSTEM.md`,
   `DESIGN.md`. Where it disagrees with the code, follow the code and report it. None:
   `references/design-file.md`.
3. **Shared component or token:** follow its uses up to the screens. A component that wraps it is not a screen:
   search who uses that one too. Name every screen that changes.
4. **Existing app:** copy how 2-3 sibling components do it. A deviation needs the user's request.
5. **New surface, or an app with no look yet:** agree a reference and a palette with the user. Then make
   visuals look better.

## While working

- Look at the rendered result, fix everything that look shows, and look once more. Further rounds only if
  the user asks or a fix failed.
- Refining keeps the look. Replacing it needs the user's request.
- Two or three rounds without convergence: ask for a concrete reference instead of guessing again.
