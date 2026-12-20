# 051 · Segunda pasada de `/doctor prompt-audit`

Ejecución: `claude -p "/doctor prompt-audit" --model opus --permission-mode plan --disallowedTools "Edit Write NotebookEdit"`,
Claude Code 2.1.353. Sesión `6f9b9213-7fad-459c-90f6-0487412d1285`. 58 turnos, 5,83 $ (la primera pasada: 72 turnos, 9,74 $).
No escribió ningún fichero; el historial git volvió a quedar bloqueado por `remote-git-gate.ts`.

## Comparación con la primera pasada (`audit.md`)

| Primera | Estado | Segunda | Comprobado |
|---|---|---|---|
| H1 `hooks.md:35` «no `Explore` launched» | Sigue; la segunda no lo cita | — | ✅ grep |
| H3 `agent-routing:151` pr-review en todo multi-fichero | Sigue; la segunda no lo cita | — | ✅ grep |
| H6 `lessons-learned` 4 colas «Recovered…» | Sigue; la segunda no leyó el cuerpo | — | ✅ (4) |
| H7 cifras de replays en `hooks.md` | Sigue | H8 | ✅ |
| H8 umbral «3+ files» | Sigue | H4 | ✅ |
| H10-H17 «maximum quality» | Sigue | H5 | ✅ |
| — | Nuevo | H1, H2 `sync-poneglyph.md` describe 3 motores; el código ejecuta 5 | ✅ (`sync-poneglyph.md:36-45` lista 3) |
| — | Nuevo | H3 tier alto: `CLAUDE.md:58` frente a `agent-routing:73,77` | Sin comprobar |
| — | Nuevo | H6, H7, H9-H11 | Sin comprobar |

Ningún hallazgo de la primera pasada aparece resuelto. La cobertura varía entre pasadas (la segunda leyó 13 de 22
`SKILL.md` enteros), así que una ausencia en la segunda no prueba que el problema esté resuelto: es el caso que pide el
ledger con IDs persistentes (plan 054).

## Informe íntegro de la segunda pasada

**Auditoría hecha: la superficie está en buen estado. Hay 2 hechos desfasados de alta confianza, 4 propuestas de confianza media y 5 avisos sin edición.**

No he editado nada: estamos en modo plan y no pediste aplicar cambios.

## Supuestos y alcance

- **Raíz del proyecto:** la raíz del repo `poneglyph`. No hay enlaces simbólicos dentro del proyecto.
- **Modelo objetivo:** Claude Opus 5.5, el de esta sesión. La excepción es `~/.claude/agents/prompt-router.md`, que fija `model: haiku` y se audita contra Haiku 5.5.
- **Afecta a todos los proyectos:** `~/.claude/CLAUDE.md`, `skills/`, `commands/` y `output-styles/` son enlaces simbólicos al repo. Cualquier cambio en el `CLAUDE.md` raíz, en `.claude/commands`, en `.claude/skills` o en `.claude/output-styles` llega a todos tus proyectos. `~/.claude/rules` es un directorio real y vacío, así que `.claude/rules/*` solo afecta a este proyecto.
- **Leído entero:**
  - `CLAUDE.md`, `AGENTS.md` y `.claude/CLAUDE.md`.
  - El estilo `poneglyph.md`, las 2 reglas y los 3 comandos.
  - 13 de los 22 `SKILL.md` propios. De agent-routing y pr-review leí casi todo, del estilo las líneas 1-49 y 100-140, y del agente `prompt-router` generado solo el principio.
  - Las 8 skills restantes (handoff, html-report, security-audit, ui-design, changes-explain, diagrams-interactive, lessons-learned, pr-comments) las revisé solo con búsquedas de patrones, sin leer el cuerpo entero.
- **Solo informe, sin leer los cuerpos:** las skills, comandos y agentes de los plugins (codex, grok-build, poneglyph-work, claude-plugins-official). En ellos solo medí el énfasis en mayúsculas: como mucho 3 por fichero, nada destacable. Tampoco leí las skills sincronizadas desde claude.ai (`skills/synced/`, que cargan como `anthropic-skills:*`).
- **Excluido:**
  - `skills/.trash/` (no carga).
  - Los ficheros de referencia de las skills (la petición pedía solo `SKILL.md`).
  - El import `@~/.claude/memory-global/MEMORY.md`: lo cito por su ruta y no lo he leído.
  - No hay `CLAUDE.md` de política gestionada.
- **Historial git omitido:** tu hook `remote-git-gate.ts` bloquea cualquier comando con `core.hooksPath`, y todos los comandos git de la guía lo necesitan. No he intentado otra forma. Por eso ningún conflicto se puede ordenar por antigüedad.
- No he usado subagentes, aunque el aviso de lecturas en serie saltó varias veces: la guía de la auditoría exige hacerla en la sesión principal, porque sus reglas no viajan a un subagente.
- .env files, credential files, private keys, and a coding agent's settings and MCP files are outside this audit, so a prompt or model ID kept in one may not have been checked.

## Lo más importante

1. **`sync-poneglyph.md` describe un sync de 3 motores; el código ejecuta 5.** El orden real es claude → codex → grok → agy → freehand. Además, la tabla de opciones contradice a su propia sección de problemas sobre quién exige `--backup`.
2. **El tier de modelo para los spawns se regula en dos sitios que no coinciden.** `CLAUDE.md` da el tier alto a "code, reviews and other work"; `agent-routing` lo reserva a un verificador o juez de alto riesgo.
3. **El umbral de "3+ ficheros → subagente" queda corto para Opus 5.5.** La guía de Opus 5, de la que parte Opus 5.5, desaconseja delegar "a few file reads".

Recuento por grupo: Grupo 1, 2 hallazgos. Grupo 2, 6. Grupo 3: 0 (las descripciones de las skills son texto de enrutado, calibrado con el eval `router-heldout`). Grupo 4: no aplica, porque no hay código que construya peticiones a la API dentro del alcance.

This audit did not run your code or prompts, so it has not measured what any change does on your project. Test each change before you rely on it.

## Hallazgos

| ID | Ubicación | Patrón | Confianza | Acción |
|---|---|---|---|---|
| H1 | `sync-poneglyph.md:34-45` | G2 dato volátil | Alta | rewrite |
| H2 | `sync-poneglyph.md:56` | G2 contradicción | Alta | rewrite |
| H3 | `CLAUDE.md:58` y `agent-routing:73,77` | G2 contradicción | Media | flag |
| H4 | `CLAUDE.md:57` y `agent-routing:89,91` | 1d delegación | Media | rewrite |
| H5 | `CLAUDE.md:9` | 1a booster | Media | rewrite |
| H6 | `flow-lifecycle.md:23-24` | 1d frase migratoria | Media | rewrite |
| H7 | `agent-routing:73,100` | G2 historia | Media | rewrite |
| H8 | `rules/paths/hooks.md:35` | G2 historia | Media | remove |
| H9 | `CLAUDE.md:53` | 1a parada temprana | Baja | flag |
| H10 | `pr-review:84` | 1d verificación | Baja | flag |
| H11 | 4 skills con "Eval scenarios" | 1c vocabulario de eval | Baja | flag |

**H1.** El fichero dice: "Engines run sequentially... 1. Claude... 2. Codex... 3. Grok". El código (`sync-poneglyph.ts:5-6` y `:114`) ejecuta `claude → codex → grok → agy → freehand`. Según `:55-60`, Codex, agy y FreeHand incrustan la copia del estilo que regenera el motor de Claude, así que Claude se sincroniza primero. El repo contradice lo que dice el fichero.

**H2.** La tabla dice "Codex and Grok **require** it". La línea 105 del mismo fichero y `sync-poneglyph.ts:106` dicen Codex, Grok, agy y FreeHand.

**H3.** `CLAUDE.md:58` dice: "the top tier for code, reviews and other work". `agent-routing:73` dice: "only a high-risk verify/judge names the top tier", y `:77` añade: "the Lead-class (session) model is never used for a routine unit".
- Lo marco sin edición porque es un límite y no hay historial que diga cuál es más reciente.
- `deep-research:110` (tier alto solo para un refutador) y `lessons-learned:80` (G13) caben en las dos lecturas.
- **Decides tú si el tier alto vale para cualquier trabajo que no sea lectura o solo para un verificador o juez de alto riesgo.**

**H4.** Los textos son "3+ files/unknown area → `code-explorer`" y "1-2 files/grep: inline", y en P3 "≥3 ficheros o zona desconocida".
- La sección de Opus 5, de la que parte Opus 5.5, dice: "Do NOT use subagents for: … a few file reads". Cada subagente vuelve a leer el contexto, y además la respuesta que devuelve pierde detalle.
- Ya usáis un modelo barato para los workers, y eso se mantiene.
- El número también vive en código: el hook `turn-nudges.ts` avisa tras 6 lecturas seguidas, y existe la métrica `C-READS`. Si cambias el texto, el hook y la métrica tienen que moverse con él, y eso queda fuera de esta auditoría.
- Antes de adoptarlo, compara el coste por tarea completada.

**H5.** La frase es "Every action pursues the maximum quality reasonably achievable". Es un refuerzo genérico: en los modelos actuales empuja a verificar de más y a ampliar el alcance. La segunda frase, que desempata los mandamientos, sí aporta información y se queda.
- Si tras el cambio el razonamiento parece superficial, sube `effort` y mídelo, en vez de compensarlo con texto.

**H6.** "Legacy `--minimal|--standard|--full` flags do not select another pipeline." La palabra "Legacy" describe un estado anterior que el modelo nunca vio. Basta con enunciar la regla actual.

**H7.** Dos restos históricos en `agent-routing`:
- "(CC ≥2.1.232)": la versión instalada es la 2.1.353, así que la condición ya no informa de nada.
- "(0,39 frente a 0,084, 30 días a 2026-10-27)": es la medición que motivó la regla. La razón de la regla ("compacta 4,6 veces más") se queda.

**H8.** Son dos recuentos de repeticiones, "a replay of 14 days fired it in 102 of 1,192 turns" y "Replay of 14 days (1,180 turns): 81 English, 36 router, 19 question, 14 config". No cambian ninguna regla. Las cláusulas "Cause:", "do not register … it was followed 1/9" y "removal gate" sí son la razón de reglas vivas y se quedan.

**H9.** "Stop working only at the finish line… never at a summary that announces the next step". La tabla 1a pide borrarla en Opus 5.5. En cambio, la guía de Opus 5.5 dice que el texto de alcance de Opus 5 ("finish the whole task") es el punto de partida que hay que volver a probar. Además, la línea nombra una conducta concreta que vigila `turn-nudges`. Las dos reglas chocan y no hay historial que las ordene, así que no propongo cambio. Prueba: quítala en una copia y cuenta los turnos que terminan ofreciendo continuar.

**H10.** "Re-check the findings in fresh context, then the final re-check". Opus 5.5 detecta más bugs con menos falsas alarmas, así que la doble pasada es candidata a una nueva prueba. Es una puerta de revisión que pusiste a propósito, por eso no propongo cambio.

**H11.** Tienen esa sección `aos-messages`, `natural-writing`, `pr-comments` y `whats-new` (y `pr-review` como "Verificación"). Describen el aparato de evaluación dentro del cuerpo que carga el modelo. `harness-config/references/t01-skill.md:63` exige al menos 3 escenarios en el cuerpo, pero 17 de las 22 skills no los llevan. Decide si la norma va en el cuerpo o en un fichero de evals aparte.

**Revisado sin hallazgo:**
- **Puertas de aprobación:** `CLAUDE.md:17` ("Ask before assuming") es aclarar una ambigüedad, no aprobar. `:20` (VI) es un control de seguridad con acciones nombradas. `:60` también nombra acciones concretas.
- **Lista de tics del estilo (§3):** tiene un grader que la comprueba (`evals/graders.ts`, fixture `fx-opener-fail`), así que se mantiene.
- **Agente `prompt-router` (Haiku 5.5):** limpio. Además es generado, así que un sync sobrescribiría cualquier edición; las ediciones van en `.claude/hooks/router/prompt-router.md`.
- **Rutas de `hooks.md`, `test-policy.md`, `flow-lifecycle.md` y `expert-role.md`:** todas existen. `learning-inbox.ts` falta a propósito (está retirado).

## Diff propuesto

Todos los bloques afectan a todos los proyectos menos H8, que es solo de este. H1, H2 y H4 son de Grupo 2 o tocan doctrina compartida: confírmalos uno a uno.

```diff
# H1 — .claude/commands/sync-poneglyph.md (todos los proyectos)
-Engines run sequentially, fail-fast, always in this order:
+Engines run sequentially, fail-fast, always in this order: Claude → Codex → Grok →
+Antigravity → FreeHand. Codex, Antigravity and FreeHand embed the style twin the Claude
+engine regenerates, and Grok reuses `~/.claude`, so Claude always runs first.
@@
 3. **Grok**: links the style twin and installs its native hook. Grok reuses `~/.claude`, so
    selecting Grok always syncs Claude first (the command tells you).
+4. **Antigravity**, then **FreeHand**: each embeds the style twin (`sync-agy.ts`, `sync-freehand.ts`).
```

```diff
# H2 — .claude/commands/sync-poneglyph.md:56 (todos los proyectos)
-| `--backup` | Save existing content before replacing; Codex and Grok **require** it when a target already exists |
+| `--backup` | Save existing content before replacing; Codex, Grok, Antigravity and FreeHand **require** it when a target already exists |
```

```diff
# H4 — CLAUDE.md:57 (todos los proyectos)
-... logs/docs → `doc-reader`, 3+ files/unknown area → `code-explorer`, or built-in cheap `Explore`. Asked headless: `delegate` or say blocked. 1-2 files/grep: inline. ...
+... logs/docs → `doc-reader`, a sweep too wide for a handful of reads or an unknown area → `code-explorer`, or built-in cheap `Explore`. Asked headless: `delegate` or say blocked. A few reads or a grep: inline. ...
# H4 — .claude/skills/agent-routing/SKILL.md:89,91 (todos los proyectos)
-... 1–2 ficheros/grep → inline. |
+... Unas pocas lecturas o un grep → inline. |
-| **P3** | Lectura: regla de **volumen** | ≥3 ficheros o zona desconocida → `code-explorer` ...
+| **P3** | Lectura: regla de **volumen** | Un barrido que no cabe en unas pocas lecturas, o zona desconocida → `code-explorer` ...
```

```diff
# H5 — CLAUDE.md:9 (todos los proyectos)
-Every action pursues the maximum quality reasonably achievable. When two commandments conflict, **quality wins**.
+When two commandments conflict, **quality wins**.
```

```diff
# H6 — .claude/commands/flow-lifecycle.md:23-24 (todos los proyectos)
-  Announce and record a justified skip when a phase does not apply. Legacy
-  `--minimal|--standard|--full` flags do not select another pipeline.
+  Announce and record a justified skip when a phase does not apply. The
+  `--minimal|--standard|--full` flags select no other pipeline.
```

```diff
# H7 — .claude/skills/agent-routing/SKILL.md:73,100 (todos los proyectos)
-**Fork and background (CC ≥2.1.232)**: `subagent_type: "fork"` ...
+**Fork and background**: `subagent_type: "fork"` ...
-... compacta 4,6 veces más por hora que un worker (0,39 frente a 0,084, 30 días a 2026-10-27). Cada ronda ...
+... compacta 4,6 veces más por hora que un worker. Cada ronda ...
```

```diff
# H8 — .claude/rules/paths/hooks.md:35 (solo este proyecto)
-... so `REPL` and `Poll` neither add to the run nor end it; a replay of 14 days fired it in 102 of 1,192 turns); on the next prompt, ...
+... so `REPL` and `Poll` neither add to the run nor end it); on the next prompt, ...
-... Reads a 1 MB tail (256 KB lost long turns). Replay of 14 days (1,180 turns): 81 English, 36 router, 19 question, 14 config. Follow rates per rule: ...
+... Reads a 1 MB tail (256 KB lost long turns). Follow rates per rule: ...
```

Ningún bloque borra un símbolo ni un ID de modelo que otro fichero use. H4 es la excepción: su número vive también en `turn-nudges.ts` y en la regla de compliance `C-READS`.

Aviso: H3 no tiene edición propuesta. Mientras siga abierto, cada spawn puede seguir una regla de tier distinta según qué fichero haya cargado.

ROBIN: Auditoría completa sin cambios aplicados (2 hechos desfasados en `sync-poneglyph.md`, 4 propuestas medias y 5 avisos); falta que decidas la regla de tier de H3 y qué bloques del diff aceptas.