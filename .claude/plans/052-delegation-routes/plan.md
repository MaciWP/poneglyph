# 052: subagentes en proceso frente a headless, sesión aparte y router

Estado: cerrado (2026-12-17). Paso 2 en `results.md` (sin el cribado del paso 1, a petición del usuario); decisión final: sin hook. Origen: revisión de novedades (2026-12-17). Sustituye la
candidata 3 (delegación) del paso 4 del plan 051.

## Objetivo

El usuario quiere dejar de usar subagentes en proceso (herramienta `Agent`) y llevar el trabajo a headless
(`delegate.ts`) o a sesiones completas (`aos`, del mismo arnés o de otro). Antes de prohibir nada hay que
comparar las rutas en valor, precio y rendimiento, con datos. La decisión de prohibir se toma con ese
resultado.

## Decisiones

| Decisión | Quién | Estado |
|---|---|---|
| Comparar antes de prohibir | Usuario | Tomada |
| Si se prohíbe, lo hace cumplir un hook `PreToolUse` que niega `Agent` y nombra la ruta | Usuario | Sin efecto: no se prohíbe |
| Sin hook ni agentes propios. `Explore` en el tier barato y `code-explorer` son equivalentes para leer código; `delegate.ts` para la web, la cuota de otro proveedor y los hosts sin subagentes; `general-purpose` en Opus para revisiones | Usuario | Tomada (2026-12-17). Revocó «restringir» tras leer la guía de Anthropic, el artículo de Lance Martin y el gasto de 14 días |

## Rutas a comparar

| Ruta | Qué es | Dónde se ve hoy |
|---|---|---|
| A. Subagente en proceso | `Agent` (`Explore`, `general-purpose`, `prompt-router`) | Transcripts `.jsonl`, `toolUseResult` |
| B. Headless | `delegate.ts` por rol (Haiku 5.5, `claude -p` u otro arnés) | `delegation.log`, `delegation-report.ts` |
| C. Sesión aparte | Otra sesión principal vía `aos` (mismo arnés u otro) | Mensajes `aos`, transcript de esa sesión |
| D. Router actual | Hook `prompt-router.ts` (headless Haiku) y agente `prompt-router` | Run log del router |

## Pasos

1. **Cribado sin coste.** Con transcripts y logs existentes de 14 días, por ruta: arranque de contexto
   (`firstCtx`), tokens por clase de facturación, coste, tiempo de pared, turnos, fallos y relanzamientos,
   y cuánto lee el Lead del informe devuelto. Separar *si* delegar de *qué* ruta usar. Fuentes previas:
   `049-delegation-efficiency`, `051-scaffolding-audit/screening.md` (C-READS 21 %, H8),
   `scripts/delegation-report.ts`. Resultado: `screening.md` con una tabla por ruta y los huecos de datos.
2. **Prueba emparejada, solo si el cribado no decide.** Protocolo fijado antes de ejecutar, como en el paso 4
   del 051: 6 a 10 tareas reales (barrido amplio, lectura de 3 ficheros, investigación web, segunda opinión),
   cada una por A, B y C con el mismo modelo y esfuerzo, orden rotado y puntuación ciega. Presupuesto
   declarado y aprobado antes de gastar. Un piloto solo puede mostrar daño grueso.
3. **Decisión del usuario** con la tabla: prohibir, restringir o dejarlo como está.
4. **Si se prohíbe:** hook `PreToolUse` sobre `Agent` (patrón de `remote-git-gate.ts`) con tests, mensaje de
   denegación que nombra `delegate.ts` o `aos` sin ampliar la prohibición a otras rutas, y barrido de
   doctrina: `CLAUDE.md:57,62`, `agent-routing` (SKILL y `references/03`, `04`), `deep-research`,
   `harness-adapters.md`, `turn-nudges.ts`, la regla `C-READS` y `delegation-report.ts`. `sensitive:` si toca
   `settings.global.json`. Después `budget`, `check:config`, `doctor` y sync.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Los subagentes los lanzan también herramientas del arnés (router, `claude-code-guide`, plugins) | Inventario de tipos en el paso 1 antes de escribir el hook |
| Headless arranca en frío y relee contexto; puede costar más por tarea completada | Medir coste por tarea completada, no por llamada |
| Una sesión aparte no devuelve nada si nadie la lee | Medir cuántas respuestas `aos` llegan y se usan |
| `web-fetch` integrado aparece como no disponible en 2.1.351 | Confirmarlo en el changelog antes del barrido (marca de `lookup.md`) |

## Definición de terminado

Tabla por ruta con datos y huecos declarados, decisión del usuario registrada aquí y, si se prohíbe, el hook
con tests verdes, la doctrina sin referencias contradictorias y `doctor` en verde.

## Cierre

Barrido aplicado: `CLAUDE.md:57`, `agent-routing` (SKILL P3 y tabla de herramientas, `references/03` y `04`),
`deep-research/references/escalation.md`, `docs/system-inventory.md`, `docs/harness-adapters.md`, el comentario de `read-calls.ts` y el aviso de
lecturas de `turn-nudges.ts`. Presupuesto ajustado con `--tighten`, sync a los hosts y `doctor` con los dos rojos
que ya existían (`051/audit.md` y la memoria `local-handoffs-private.md`). Pendiente: la regresión de evals
(`bun .claude/evals/run.ts`) sobre la doctrina nueva; hoy solo 1 de 32 casos cubre la delegación (plan 051, paso 4).
