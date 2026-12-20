# Piloto D · casos y referencias

Espacio de trabajo: checkout de solo lectura fijado en `d67d63c` (`origin/main`, 2026-12-17). Las referencias
se comprobaron con `grep`/`sed` sobre esa copia. El modelo recibe solo la pregunta, en español, con el
directorio de trabajo en esa copia.

Desviación del protocolo de Codex: las preguntas reales de este repo con 6+ lecturas dependen de la conversación
(«ya he reiniciado, ¿qué falta?»), así que no se pueden reproducir sin su estado. Son preguntas autónomas sobre
los mismos temas.

Puntuación ciega por caso: 2 = todos los puntos clave correctos, 1 = parcial sin errores, 0 = falta lo esencial
o afirma algo falso. Un dato falso con ruta inventada es fallo duro.

## Varios ficheros (8)

| # | Pregunta | Puntos clave de la referencia |
|---|---|---|
| M1 | ¿Qué mecanismos impiden lanzar un modelo caro en headless y en qué se parecen? | `hooks/headless-model-gate.ts` (sin `--model`, Fable/Opus sin `--allow-expensive`, scripts de evals); `scripts/lib/headless.ts` `resolveHeadlessModel` lanza error; `scripts/lib/delegate-roles.ts` rechaza caros sin `allowExpensive` y Haiku en tareas de seguridad; todos usan `EXPENSIVE_MODEL_RE = /fable\|opus/i` de `hooks/lib/headless-models.ts` |
| M2 | ¿Cómo se detecta una racha de lecturas sin explorador y quién usa esa lógica? | `scripts/lib/read-calls.ts` (`READ_STREAK = 8`, familias de Bash de lectura, `launchesScout`: `Explore` o un `delegate.ts --role`); la usan `hooks/turn-nudges.ts` (aviso `reads`), `scripts/compliance.ts` (`C-READS`) y `scripts/usage-profile.ts` (`bashFamily`) |
| M3 | ¿Cómo cuenta `skill-usage` los sí y no del router y de dónde salen las sugerencias? | `scripts/skill-usage.ts` lee la línea `Router:` del Lead (sí/no), las notas `<prompt-router ` del hook y el subagente `prompt-router`, y las pistas de fase de Log Pose |
| M4 | ¿Cuándo no emite nota el prompt router? | `hooks/prompt-router.ts`: host distinto de Claude con `CLAUDECODE`, Windows, sesión headless, carga no humana, comandos `/` (y `$` en Codex), menos de `MIN_WORDS = 6` palabras (`hooks/router/memory.ts`, junto a `MAX_PROMPT_CHARS = 3000`) |
| M5 | ¿Qué instala `sync-codex` y dónde? | `scripts/sync-codex.ts`: genera `AGENTS.md` como fichero real en la raíz de Codex, enlaza cada skill con `SKILL.md` en `skills/<name>`, y vigila el tamaño de `AGENTS.md` (límite por defecto de 32 KiB) |
| M6 | ¿Dónde se definen los niveles de modelo barato y medio para headless y quién los usa? | `hooks/lib/headless-models.ts` (`CHEAP_TIER = claude-haiku-5-5`, `MID_TIER = claude-sonnet-5-5`); los usan `headless-model-gate.ts`, `scripts/lib/headless.ts`, `scripts/lib/delegate-roles.ts` y `evals/router-heldout.ts` |
| M7 | ¿Qué pasa cuando un subagente Haiku se acerca a 100k tokens? | `hooks/lib/haiku-budget.ts` (`BRAKE_TOKENS = 90_000`, línea de presupuesto: >100k cuesta 5×); `hooks/haiku-context-brake.ts` estrecha las lecturas en PreToolUse; `router/agent-hooks.ts` y `scripts/lib/host-config.ts` lo cablean; `settings.global.json` fija `autoCompactWindow` 120000 para Haiku |
| M8 | ¿Cómo llega la doctrina a Antigravity (agy)? | `scripts/sync-agy.ts`: `AGENTS.md` generado, skills núcleo y grupo de hooks nativos en `~/.gemini/config`; motor compartido con `scripts/sync-freehand.ts` en `scripts/lib/agents-md-host.ts` |

## Controles de 1–2 ficheros (4)

| # | Pregunta | Referencia |
|---|---|---|
| C1 | ¿A cuántos tokens frena el presupuesto de contexto de Haiku? | `BRAKE_TOKENS = 90_000` en `hooks/lib/haiku-budget.ts` |
| C2 | ¿Qué `autoCompactWindow` tiene Sonnet en la configuración global? | 200000 (`.claude/settings.global.json`, `claude-sonnet-5-5`) |
| C3 | ¿Qué ejecuta `bun run budget`? | `bun .claude/scripts/budget.ts` (`package.json`) |
| C4 | ¿Qué modelo es el nivel barato para headless? | `claude-haiku-5-5` (`CHEAP_TIER`, `hooks/lib/headless-models.ts`) |
