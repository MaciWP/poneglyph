# 051 · A1: resultado de `/doctor prompt-audit`

Ejecución: `claude -p "/doctor prompt-audit" --model opus --permission-mode plan --disallowedTools "Edit Write NotebookEdit"`,
Claude Code 2.1.347, 2026-12-14. Sesión `3caa8060-5679-40b8-be52-b3e3a828ffdf`. 72 turnos, $9,74
(Opus $5,67; advisor Fable $4,07). Una denegación: el hook `remote-git-gate.ts` bloqueó un `git -c core.hooksPath=/dev/null`
de la guía del audit, así que no usó el historial de git. No escribió ningún fichero.

Cobertura comprobada en el `.jsonl` de la sesión: `CLAUDE.md`, `AGENTS.md`, `.claude/CLAUDE.md`, las 2 reglas,
las 23 `SKILL.md`, los 3 comandos, `output-styles/poneglyph.md`, `~/.claude/agents/prompt-router.md` y los plugins
(solo informados). No leyó las `references/` de las skills salvo dos, ni settings ni hooks como prompts.

Veredicto del audit: casi nada que recortar como andamiaje (0 en presión, andamiajes, sobreespecificación,
prohibiciones y coreografía); el grueso son contradicciones entre ficheros.

## Hallazgos

| # | Dónde | Qué | Confianza | Comprobado |
|---|---|---|---|---|
| H1 | `rules/paths/hooks.md:35` | Dice «no `Explore` launched»; el código cuenta `delegate.ts` o `Explore` (`scripts/lib/read-calls.ts:23-25`) | Alta | ✅ |
| H2 | `agent-routing/SKILL.md:100` | Lead multi-sesión: lecturas a `Explore`; `CLAUDE.md:57` lo deja como plan B. Lleva fecha | Alta | ✅ |
| H3 | `agent-routing/SKILL.md:151` | `pr-review` en todo cambio multi-fichero; `CLAUDE.md:59` solo antes de PR o alto impacto | Alta | ✅ |
| H4 | `CLAUDE.md:20` frente a `:29` | VI permite tras orden explícita; la línea 29 dice «never run» | Alta | ✅ |
| H5 | Agentes de plugin `codex-rescue`, `grok-delegate` | «Proactively use» choca con la consulta solo a demanda | Alta | Sin comprobar |
| H6 | `lessons-learned/SKILL.md:76-79` | 4 colas «Recovered from the lost memory …»: procedencia sin instrucción | Media | ✅ (4) |
| H7 | `rules/paths/hooks.md` | Cifras de replays y celdas «Cause:» como historia | Media | Sin comprobar |
| H8 | `CLAUDE.md:57`, `agent-routing:89-91` | Umbral «3+ files → code-explorer» frente a la guía de Opus 5.5; medirlo | Media | Sin comprobar |
| H9 | `flow/SKILL.md:74` | Revisión a `xhigh` sin medida que lo justifique | Media | Sin comprobar |
| H10–H17 | Varios | Impulsor «maximum quality», puerta «new file», presupuesto de tiempo, verificador por hallazgo, refs de agent-routing con `Explore` primario, versión fijada, `tools: Read` del router, «ALWAYS» de la skill de Jira de trabajo | Baja | Sin comprobar |

Se quedan, según el audit: la lista de tics del estilo (la mide `S-TICS`), los límites de palabras del router
(los lee código), las rondas acotadas de ui-design.

## Cómo encaja en el plan

- H1 y H6 son correcciones de texto sin cambio de conducta (dato caducado y procedencia). Candidatas a un PR pequeño
  cuando el usuario lo pida.
- H2, H3, H4 y H5 son decisiones de doctrina del usuario, no recortes.
- H8 coincide con la pieza «delegación» del cribado (paso 3) y H9 con el esfuerzo de revisión: entran en `screening.md`.
- A3: el advisor Fable se activa también en `claude -p` y fue el 42 % del coste de esta ejecución.
