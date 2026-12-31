# Diagnóstico general de Poneglyph y requisitos para llevarlo a Antigravity (`agy`)

Base de partida: `agy` 1.6.5 y el estado actual de Poneglyph en `feat/log-pose-opus-5-6` (2026-12-29).
Fuentes contrastadas: historial de Git (septiembre–diciembre 2026), `bun run doctor`, `bun run test`, `bun run budget`, `compliance.ts` (14 días, 723 turnos), `skill-usage.ts` (14 días, 1.525 prompts), auditoría cruzada de la sesión de Codex 0.180.0 (2026-12-29), documentación interna de `agy` (`~/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/` y `run-workflow/SKILL.md`), `agy --help`, `agy models`, `agy changelog`, `.claude/hooks/native-hook.ts`, `.claude/scripts/lib/agents-md-host.ts`, `.claude/scripts/lib/delegate-roles.ts` y los 9 plugins de `plugins/`.


---

## Resultado (2026-12-31)

Comprobado con `agy` 1.6.6 y 1.6.7, y Codex 0.180.0. Instalado con el sync en Codex (`config.toml`) y `agy` (`hooks.json`), y vuelto a probar en una sesión nueva de cada uno.

### Hecho

| Punto | Qué cambia | Cómo se comprobó |
|---|---|---|
| Parte 1, 4 | Codex lee `CLAUDE.md` donde no hay `AGENTS.md` y su catálogo sube a 1200 tokens | Sesión real: de 40 a 47 skills, +172 tokens |
| Nuevo | `agy`, Codex y FreeHand reciben una vez por sesión las rutas de las instrucciones, reglas, skills y comandos del proyecto que no cargan | Sesión real en `agy` y Codex: el código siguió el `CLAUDE.md`, la regla general y la regla por ruta |
| R1.1 | `agy` no lee ni escribe ficheros sensibles con sus herramientas de ficheros, con la lista de Claude (un test compara ambas) | Sesión real: `.env` denegado |
| R1.1 | `cat`, `head`, `grep` y similares tampoco sacan un fichero sensible por la terminal de `agy` | Sesión real: `cat .env` denegado en modo normal y con `--dangerously-skip-permissions` |
| R1.1 | `rm -r` sin `-f` pide confirmación en `agy` | Sesión real: se detiene en modo normal y en `auto`; con `--dangerously-skip-permissions` se ejecuta |
| R1.2 | `agy` no lanza subagentes en el nivel más caro si el usuario no nombra el modelo | Sesión real con Neon: subagente denegado |
| Nuevo | Codex tiene los frenos de `agy`: `push` y PR sin orden, hooks de Git saltados, `rm -rf` y ficheros sensibles, también en parches | Sesión real: `.env` y `push` denegados, `push` pedido permitido; `rm -rf`, hooks de Git y parches, solo con tests |
| R0 | Detección de `agy` como host, límite de 24.000 bytes y repaso de secretos también cuando se repite el mismo mensaje | Variables vistas en una sesión real; tests |
| Parte 1, 3 | El router anota por qué falla (`reason=`) | Fallo provocado sin sesión iniciada |
| R3.1 | `compliance.ts --host agy` y `--host codex`, sin encargos de otros agentes | 30 días reales |
| R3.3 | `doctor` cuenta los hooks ejecutados por host en 7 días | Test y registro real |
| Nuevo | Un mensaje de otro agente pegado en Codex o `agy` ya no cuenta como orden de `push` o PR | Tests |
| Nuevo | Contestar «sí» a una oferta de `push` o PR basta en Codex y `agy` | Tests; en Codex, además, entrada y salida reales del hook |
| Nuevo | Codex deniega un subagente en el nivel más caro si el mensaje no nombra el modelo, y el que no lleva modelo sale barato | Tests y entrada y salida reales del hook |
| Nuevo | `agy` avisa de un secreto escrito en el mismo turno | Tests y entrada y salida reales del hook |
| Nuevo | El primer mensaje de la sesión espera la nota de skills hasta 10 s | Medido: 3,9 s en Codex y 5,5 s en `agy` |
| Nuevo | La sesión ofrece una vez el traspaso del proyecto con menos de 24 h | Tests |
| Nuevo | Falta de `ROBIN:` o respuesta en inglés: el modelo lo sabe en el siguiente mensaje; en Codex lo ve también el usuario | Tests; en Codex, entrada y salida reales del hook |
| Nuevo | Barra de Codex (`tui.status_line`) y línea de coste, subagentes y tareas en `agy` | Configuración instalada; sin ver en pantalla |
| R3.1 | `compliance.ts --host` mide también ediciones, comandos, errores y subagentes; `skill-usage.ts --host` | 30 días reales |

### Descartado, con motivo

| Punto | Motivo |
|---|---|
| S1, tapar secretos en la salida | El hook no recibe la salida original |
| S2, avisos con `user_markdown` | No se vieron en la terminal desde ninguno de los tres eventos probados |
| R1.4, copiar las reglas a `~/.gemini/config/rules` | El aviso de proyecto cubre las reglas de todos los proyectos sin duplicar ficheros |
| R1.5, pasar la memoria a `SessionStart` | Funciona, pero no cambia nada: ya llega en la primera llamada |
| S3, traspaso con `ConversationService` | Abriría una conversación que trabaja sin que el usuario la vea |
| S5, plugin nativo | La instalación actual está sana; migrarla no aporta nada visible |
| R3.2, `prove.ts` en `agy` | Contradice el punto 6 de la Parte 1: hacerlo cuando una pieza concreta lo necesite |
| Hud, workboard, vista, dock | Se mantiene lo decidido en el Bloque 2 |

### Queda abierto

- `rm -r` sin `-f` pasa en Codex: lo decidió el usuario. Un hook de Codex no puede pedir confirmación.
- Sin sesión real todavía (el usuario la aplazó). En Codex: `spawn_agent` denegado y con qué nombre llega al
  hook, `systemMessage` de Stop a la vista, barra, «sí» a una oferta, tablas y enlaces, mensaje de Agentic OS
  por `codex queue`. En `agy`: Stop con `continue`, barra apilada, «sí» a una oferta, `web-researcher` y los
  agentes baratos de lectura.
- El router de todos los hosts depende de `claude -p`.
- `run_workflow` con presupuesto (S4): probarlo cuando haya un trabajo grande real en `agy`.
- El coste de las delegaciones de `agy` (R1.3).
- FreeHand instalado 0.1.5; la última es 0.2.2.
- Cerrar la rama: lo decide el usuario. Los 5 hooks vacíos se borraron el 2026-12-31; otro ordenador sin sincronizar los echará en falta hasta su sync.

### Cuánto tienen Codex y `agy` de lo que Poneglyph hace en Claude Code

Estimación propia, sin pesos: 1 = mismo resultado, 0,75 = casi igual, o hecho y sin ver en una sesión real,
0,5 = parcial o por otra vía, 0 = no está.

| Campo | Codex | `agy` |
|---|---|---|
| Contexto | 95 % | 95 % |
| Protección | 84 % | 91 % |
| Delegación | 100 % | 50 % |
| Comodidad | 54 % | 43 % |
| Medición | 38 % | 38 % |
| **Total** | **75 %** (antes 60 %) | **70 %** (antes 63 %) |

| Bloque | Pieza | Codex | `agy` |
|---|---|---|---|
| Contexto | Normas y estilo | 1 | 1 |
| Contexto | Instrucciones y reglas del proyecto | 1 | 1 |
| Contexto | Skills | 1 | 1 |
| Contexto | Memoria compartida | 1 | 1 |
| Contexto | Elección de skills por mensaje (solo espera en el primero; depende de `claude -p`) | 0,75 | 0,75 |
| Protección | `push` y PR solo con orden | 1 | 1 |
| Protección | Hooks de Git no se saltan | 1 | 1 |
| Protección | `rm -rf` | 1 | 1 |
| Protección | Ficheros sensibles | 1 | 1 |
| Protección | Aviso de secretos escritos | 1 | 0,75 |
| Protección | Subagentes caros | 0,75 | 1 |
| Protección | Headless sin modelo o con uno caro | 1 | 1 |
| Protección | Confirmar `rm -r` | 0 | 0,5 |
| Delegación | Agentes baratos de lectura | 1 | 0,5 |
| Delegación | Búsqueda web | 1 | 0,5 |
| Comodidad | Traspaso entre sesiones (se ofrece; no se crea solo) | 0,75 | 0,75 |
| Comodidad | Esfuerzo por turno | 0 | 0 |
| Comodidad | Plan de trabajo a la vista (el nativo de cada uno) | 0,5 | 0,5 |
| Comodidad | Barra de contexto y límites | 0,75 | 0,75 |
| Comodidad | Cierre `ROBIN` y avisos de idioma (sin recuadro) | 0,5 | 0,5 |
| Comodidad | Tablas y enlaces redibujados (los nativos) | 0,5 | 0,5 |
| Comodidad | Mensajes de Agentic OS dentro de la sesión (`codex queue`; `agy` no tiene orden equivalente) | 0,75 | 0 |
| Medición | Cumplimiento, skills y `doctor` | 0,75 | 0,75 |
| Medición | Pruebas de piezas (`prove.ts`) | 0 | 0 |

Fuentes: documentación oficial de Codex (hooks, skills, configuración) y de `agy` (hooks, rules, permissions), guías instaladas con `agy`, incidencias openai/codex 22454, 64284, 64288, 64518 y 30789, foro discuss.ai.google.dev 172904 y 176814, arXiv 2602.11988.

---

## Parte 1 — Opinión general sobre Poneglyph y pendientes transversales (todos los arneses)

### Valoración general y tendencia (septiembre → diciembre 2026)

| Momento | `CLAUDE.md` | Skills (líneas `.md`) | Hooks activos | Código `.claude/` (sin tests) | Plugins (código fuente) | Ficheros en `evals/` |
|---|---|---|---|---|---|---|
| 2026-09 (`e5275fe`) | 14,3 KB | 26 (19.040) | 6 | 8.084 | 0 (0) | 19 |
| 2026-10 (`b02d8db`) | 7,4 KB | 21 (12.838) | 11 | 10.936 | 5 (6.554) | 22 |
| 2026-11 (`8cfe7e8`) | 8,1 KB | 22 (13.122) | 12 | 13.103 | 8 (5.842) | 22 |
| 2026-12 pico (`9989a0f`) | 8,4 KB | 23 (12.758) | 12 | 17.420 | 10 (9.805) | 47 |
| Hoy (sin commit) | 7,9 KB | 13 (6.559) | 7 | 10.615 | 9 (8.586) | 505 |

**Veredicto:** la dirección actual es acertada. Entre septiembre y principios de diciembre no se simplificaba de verdad, sino que el peso se desplazaba del texto al código (el TypeScript del núcleo pasó de 8.084 a 17.420 líneas y aparecieron 10 plugins propios). El giro de finales de diciembre es el primero que **encoge texto y código del núcleo a la vez**: 10 skills retiradas (-49 % en líneas), 5 hooks jubilados (12 → 7), `plugins/peek` y `evals/run.ts` fuera (-39 % en código de `.claude/`), y reglas blandas sustituidas por guardas deterministas allí donde el modelo falla de verdad (`C-MODEL` pasó del 42 % al 99 % en 14 días).

El principio rector sano a partir de aquí es tratar Poneglyph como **una capa fina que encoge cada vez que suben los modelos**: conservar solo preferencias que el modelo no puede adivinar (estilo, idioma, conocimiento específico de proyectos y decisiones previas), guardas deterministas de seguridad y coste, y utilidades que el host aún no cubre. Como observó también Codex en su revisión: **el mayor valor diferencial de Poneglyph no es enseñarle al modelo a programar, sino hacer que trabaje como alguien que lleva años trabajando contigo** (memoria, decisiones, protecciones y contexto de tus repositorios).

### Qué queda por pulir o mejorar para todos los arneses

| Área transversal | Situación actual comprobada | Qué pulir o decidir |
|---|---|---|
| 1. Controlar el consumo invisible y la autonomía desatada | Hallazgo crítico de la auditoría de Codex (2026-12-29): la cuota se agota sin percibirlo por tres vías que no se controlan igual que el chat normal: (a) **paralelismo top-tier** (10 sesiones simultáneas de Opus `high` en 20 s subieron la cuota de 5 h del 1 % al 82 % en 24 min: 427k tokens salida, 39,25 M caché), (b) **bucles entre agentes** en equipos autónomos (8.639 llamadas, 9,75 M tokens salida, 1.424 turnos iniciados por agentes frente a 43 del usuario) y (c) **evals con `--no-session-persistence` fuera del historial** (157 ejecuciones / 4.222 turnos en un día, ~115,65 $ equivalentes API, más 26 ejecuciones de `agent-bench` con 1,63 M tokens salida). | Registrar el consumo de **todas** las ejecuciones (incluidas `--no-session-persistence`, hooks, router y evals), fijar tope de sesiones simultáneas en nivel top (p. ej. máx. 3), limitar intercambios automáticos entre agentes sin punto de control humano, detectar roturas de caché y presupuestar cada tanda de evals antes de lanzarla. |
| 2. Cerrar e higienizar la rama actual | 370 ficheros sin commit en `feat/log-pose-opus-5-6`; `bun run test` falla 2/1.142 por el ratchet de `budget.ts` (`CLAUDE.md` +138 B: `7773 → 7911 B`); 4 de 5 hosts en 🔴 en `sync-poneglyph --status` y 5 stubs silenciosos en `.claude/hooks/`. | Recortar los 138 B de `CLAUDE.md` (o ratificar el snapshot), dividir/cerrar la rama para poder aislar regresiones, sincronizar los 5 hosts y borrar los 5 stubs tras verificar el sync. |
| 3. Desacoplar el `prompt-router` y registrar sus fallos | En `.claude/learned/prompt-router.log`, fallaron las últimas llamadas tanto en `agy` como en Codex (6 de 39 hoy en Codex, incluidas las 5 últimas; ~1,2 s, `cost=0`) porque todos los hosts dependen de `claude -p` y el log no guarda el motivo del error. | Registrar código de salida y causa sanitizada en el log; evitar emitir `<prompt-router-pending>` en vacío si el backend falla en racha; independizar el router por proveedor para que Codex y `agy` no dependan de cuota o disponibilidad de Claude. |
| 4. Corregir brechas concretas detectadas en Codex (0.180.0) | Pruebas reales de Codex detectaron dos pérdidas diarias: (a) en los repositorios de trabajo no carga sus `CLAUDE.md` locales (se arregla con `project_doc_fallback_filenames = ["CLAUDE.md"]`, ya comprobado en vivo en 3 repos), y (b) el límite actual de 800 tokens en `[skills] max_context_tokens` omite 7 skills (entre ellas `natural-writing` y `ui-design`), mientras que subirlo a **1.200 tokens** elimina el recorte por solo +172 tokens de entrada. | Incorporar `project_doc_fallback_filenames = ["CLAUDE.md"]` y `max_context_tokens = 1200` en `sync-codex.ts`, además de retirar el `loop-guard.ts` obsoleto de su `hooks.json`. |
| 5. Pasar la podadora al bloque de código y plugins | Quedan 9 plugins (8.586 líneas fuente + 8.422 de tests) y 10.615 líneas en `.claude/`. En `log-pose`, el clasificador de esfuerzo ahora solo baja ~7 % de turnos a `medium`, manteniendo latencia (hasta 4,4 s p95 en Sonnet 5.6) y complejidad (`<last-turn>`, matriz, guarda de caché). | Aplicar a cada skill, hook, regla y plugin el mismo filtro de 6 preguntas (¿el host ya lo hace? ¿mejora resultados? ¿bajo demanda? ¿automatizable en código sin tokens? ¿evita error grave? ¿duplica otra pieza?) y reevaluar en 2–4 semanas si la parte de esfuerzo de `log-pose` compensa. |
| 6. Frenar el «optimizar el optimizador» y fijar criterio de cierre | El salto de 47 a 505 ficheros en `.claude/evals/` añade un segundo inventario que mantener. Plan 056 (24 ejecuciones válidas en 5 tickets) dio la misma puntuación media con Poneglyph y sin él, mientras el coste de evaluar superó el de programar. | Usar `prove.ts` solo como aduana al añadir una pieza o ante un fallo real repetido. Antes de cerrar la optimización, definir una referencia clara en 3 brazos (*host limpio* vs *Poneglyph mínimo* vs *Poneglyph completo*) con criterios explícitos de «terminado» y pasar después a mantenimiento solo por fallos reales. |
| 7. Telemetría, `doctor` y matriz de paridad multi-host | `compliance.ts`, `skill-usage.ts`, `usage-profile.ts` y `doctor.ts` solo leen transcripts de Claude; Codex, Grok, `agy` y FreeHand son invisibles. Además, `doctor` comprueba enlaces estáticos (no ejecución real), las versiones probadas de `agy` están desalineadas entre docs (`1.5.26`, `1.6.4`, `1.6.5`) y la seguridad de ficheros sensibles varía mucho entre hosts. | Crear un adaptador ligero de transcripts por host (separando métricas por modelo), registrar latidos de ejecución real en `.claude/learned/`, alinear versiones en docs y mantener una tabla única en `harness-adapters.md` con estado real por capacidad crítica en los 5 hosts. |
| 8. Congelar doctrina y leer ventana limpia en enero | En 14 días (723 turnos, casi todos anteriores al recorte del 28-12), el grueso de reglas supera el 90 %, pero siguen bajas `S-ASK` (0/3), `S-HEDGE` (1/4), `C-HCONFIG` (3/5) y la mediana de respuesta está en 214 palabras (objetivo: 150). | No volver a tocar `CLAUDE.md` ni `output-styles/poneglyph.md` hasta mediados de enero de 2027 para medir con datos limpios si el recorte del 28-12 movió de verdad esas cuatro métricas. |

### Criterios propuestos para dar por «terminada» esta fase de optimización (propuesta de Codex)

Objetivos de referencia (todavía no medidos tras la limpieza actual) para saber cuándo parar de optimizar y pasar a mantenimiento por fallos reales:

| Indicador | Objetivo de cierre |
|---|---|
| Calidad del código en tareas reales | Igual o superior al host sin configurar (sin regresiones). |
| Consumo por tarea equivalente | Reducir un 20 % respecto al Poneglyph previo a la poda. |
| Intervenciones/correcciones manuales | Reducir un 30 %. |
| Consumo automático y sin persistencia | 100 % contabilizado en logs/presupuesto. |
| Piezas redundantes identificadas | 0 (todo lo que el host ya hace retirado o desactivado). |
| Protecciones críticas (secretos, git remoto, `rm -rf`, tier de subagentes) | Verificadas en vivo en los hosts de uso diario. |

---

## Parte 2 — Requisitos para llevar Poneglyph a Antigravity (`agy`)

### Criterio rector

El objetivo no es clonar los 9 mods ni toda la fontanería de Claude Code dentro de `agy`, sino **igualar o superar el resultado práctico** usando las primitivas nativas de `agy` (hooks enriquecidos, `ConversationService`, `run_workflow`, `Workspace: "share"|"branch"`, plugins nativos y catálogo multi-modelo). Todo lo que no resuelva un fallo real o una pérdida clara de control se queda fuera.

### Mapa rápido de prioridades para `agy`

| Bloque | Prioridad | Objetivo |
|---|---|---|
| 0. Bugs activos | P0 | Arreglar lo que hoy ya falla en `agy` 1.6.5 (`detectActiveHost`, router caído, `hooks.json` obsoleto, límite de bytes). |
| 1. Seguridad, guardas y delegación | P1 | Cerrar los huecos reales frente a Claude: permisos de secretos, frenos de subagentes, `delegate.ts` verificado, reglas y `SessionStart`. |
| 2. Equivalentes de los 9 mods | P2 | Cubrir por hooks/API nativa lo que aporta valor real (`robin`, `turn-nudges`, `handoff`, frenos de `log-pose`) y descartar lo redundante. |
| 3. Observabilidad y evals | P2 | Dejar de estar ciegos en `agy`: transcripts en `compliance`/`skill-usage`/`doctor` y soporte en `prove.ts`. |
| 4. Ventajas donde `agy` puede superar a Claude | P3 | Aprovechar primitivas que Claude Code no tiene: `overwriteResult`, `metadata.user_markdown`, `ConversationService`, `run_workflow`, `Workspace: share/branch` y empaquetado como plugin nativo. |

---

## Bloque 0 — Bugs actuales a corregir primero (P0)

### R0.1 Detección real de `agy` en `detectActiveHost()`
- **Problema actual:** `.claude/scripts/lib/delegate-roles.ts` busca `AGY_SESSION` o `ANTIGRAVITY_CLI`, que no existen en `agy` 1.6.5. Las variables reales exportadas son `ANTIGRAVITY_AGENT`, `ANTIGRAVITY_CONVERSATION_ID`, `ANTIGRAVITY_APP_DATA_DIR`, `ANTIGRAVITY_LS_ADDRESS` y `ANTIGRAVITY_TRAJECTORY_ID`.
- **Impacto:** llamar a `delegate.ts` desde `agy` sin `--harness agy` cae silenciosamente al harness por defecto del rol (`claude`), cruzando de proveedor sin consentimiento.
- **Requisito:** reconocer `ANTIGRAVITY_AGENT` / `ANTIGRAVITY_CONVERSATION_ID` en `detectActiveHost()`, añadir test unitario y comprobar con `--dry-run` dentro de una sesión real de `agy`.

### R0.2 Saneado del `prompt-router` en `agy`
- **Problema actual:**
  1. En `.claude/learned/prompt-router.log`, las llamadas de `agy` (y Codex) están devolviendo `outcome=error` en ~1,2 s porque `prompt-router.ts` depende siempre de `claude -p`.
  2. `.claude/hooks/native-hook.ts` detecta un turno nuevo mediante un hash de `session + prompt`, por lo que repetir el mismo mensaje dos veces seguidas omite el router y el escaneo de secretos.
  3. Si un turno responde sin llamadas a herramientas (una sola invocación del modelo), la nota del router nunca llega en ese turno.
- **Requisitos:**
  - Registrar el motivo real del fallo (código de salida / primera línea de `stderr` sanitizada) para no depurar a ciegas `outcome=error`.
  - Sustituir el hash de prompt por `invocationNum === 0` (confirmado en `agy-customizations/docs/hooks.md`: `0` al inicio de cada turno, `1, 2, …` tras herramientas).
  - Permitir un backend de router propio en `agy` (p. ej. un modelo rápido vía `agy -p` o un paso opcional) o al menos degradar con aviso limpio si `claude -p` no está disponible, sin emitir `<prompt-router-pending>` en vacío cuando el backend falla de forma repetida.

### R0.3 Limpieza de `hooks.json` y presupuesto real de `AGENTS.md`
- **Problema actual:** `~/.gemini/config/hooks.json` sigue invocando el `loop-guard.ts` retirado en `PostToolUse: *` (un proceso `bun` inútil tras cada herramienta) y escucha `write_file|edit_file` aunque `native-hook.ts` los ignora. Además, `agents-md-host.ts` fija `docBudget` en `24 * 1024` (24.576 B) cuando la documentación de `agy` (`rules.md`) corta a los **24.000 bytes** exactos.
- **Requisitos:** ajustar `docBudget` a `24_000`, sincronizar `agy` para limpiar `loop-guard.ts` y verificar en una sesión nueva que solo corren hooks activos.

---

## Bloque 1 — Paridad de seguridad, control y delegación (P1)

### R1.1 Protección de ficheros sensibles (`.env`, secretos, claves)
- **Brecha:** Claude bloquea en `settings.global.json` (`permissions.deny`) `Read`/`Edit` sobre `.env`, `.env.*` (salvo `.env.example`), `secrets/**`, `*.pem`, `*credentials*` y `*secret*` (salvo `*.ts`/`*.py`). En `agy`, `~/.gemini/antigravity-cli/settings.json` no tiene ninguna de esas reglas y `native-hook.ts` solo inspecciona `run_command`.
- **Requisitos:**
  - Evaluar e instalar reglas equivalentes en `permissions.deny` de `agy` (para `read_file`, `write_file`, `edit_file`) **[Por comprobar en sonda: sintaxis exacta de globs en `settings.json` de `agy` 1.6.5]**, o reforzarlas en `PreToolUse` sobre `read_file|write_file|edit_file` en `native-hook.ts` devolviendo `{"decision":"deny","reason":"..."}`.
  - Mantener las mismas excepciones probadas (`.env.example`, `*.ts`, `*.py`) para no bloquear trabajo legítimo.
  - Para comandos destructivos no absolutos (equivalente al `ask` de `rm -r*` en Claude), usar `{"decision":"force_ask","reason":"..."}` en lugar de permitirlo en silencio o bloquearlo todo sin opción.

### R1.2 Guardas deterministas sobre subagentes (`invoke_subagent` / `define_subagent`)
- **Brecha:** en Claude, `Log Pose` aplica `tierBlock` (impide lanzar subagentes en nivel top salvo orden explícita, o `Explore`/`Plan` sin modelo), `headlessBlock` (redirige a `delegate.ts` cuando el usuario pide headless) y `phaseHint` (exige cargar `delegate` antes del primer subagente), además de `agent-hooks.ts`. En `agy`, `invoke_subagent` corre sin ninguna guarda.
- **Requisitos:**
  - Añadir un matcher `PreToolUse` en `invoke_subagent` dentro de `native-hook.ts`:
    - Bloquear (`decision: "deny"`) `invoke_subagent` cuando `Model` falte o sea `"inherit"` mientras el modelo de sesión sea de nivel top (Neon / Carbon / Opus) y el prompt del usuario no haya pedido ese modelo explícitamente, indicando `flash` o `flash_lite`.
    - Aplicar `headlessBlock` cuando `lastUserInput` pida explícitamente agentes headless (excluyendo «sin headless» / navegador headless).
    - Valorar `phaseHint` en el primer `invoke_subagent` de la sesión si aún no se cargó `delegate` (solo si el coste de lectura no penaliza tareas simples).

### R1.3 Delegación headless completa y verificada en `agy`
- **Brecha:** `web-researcher` está rechazado en `agy`; los roles locales (`code-explorer`, `doc-reader`, `memory-auditor`) apuntan a `gemini-4-hydrogen:low|medium`, pero la prueba real quedó pendiente por cuota y `agy models` expone hoy IDs concretos con sufijo de esfuerzo (`gemini-4-hydrogen-low`, `gemini-4-hydrogen-medium`, etc.).
- **Requisitos:**
  - Validar en vivo `delegate.ts --harness agy` para `code-explorer`, `doc-reader` y `memory-auditor` y confirmar si `agy --model gemini-4-hydrogen --effort low` sigue aceptándose frente a `gemini-4-hydrogen-low` **[Por comprobar en sonda]**.
  - Decidir la ruta web en `agy`:
    - Opción A: probar y validar `web-researcher` vía `agy -p --sandbox` con `search_web` permitido y sin acceso a disco/shell, e incluir `agy` en `VERIFIED_WEB_HOSTS`.
    - Opción B: documentar y automatizar que en `agy` las búsquedas web van con `search_web` nativo o `invoke_subagent(TypeName="research", Model="flash_lite")` **[Por comprobar en sonda: `research` indica sandbox sin red, verificar si tiene `search_web`]**.
  - Asegurar que `delegate.ts` en `agy` también reporta uso/coste estimado en `delegation.log` (hoy `parseAgyStream` devuelve `costUsd: null`).

### R1.4 Reglas por ruta y subagente `prompt-router`
- **Brecha:** `.claude/rules/paths/*.md` (como `hooks.md`) no se sincronizan a `agy`, y `~/.gemini/config/agents/` está vacío (no existe el agente `prompt-router` para cambios de fase a mitad de sesión).
- **Requisitos:**
  - Traducir `.claude/rules/paths/*.md` a `~/.gemini/config/rules/*.md` con frontmatter `trigger` válido para `agy` (recordando la trampa documentada: sin `trigger` válido, `agy` descarta el fichero en silencio) **[Por comprobar en sonda: valores exactos de `trigger` para globs de ruta en 1.6.5]**.
  - Si `agy` se va a usar como lead en sesiones largas con cambios de fase, generar `~/.gemini/config/agents/prompt-router.md` con `model: flash` y sin herramientas.

### R1.5 Uso limpio del ciclo de vida de hooks de `agy`
- **Brecha:** hoy `native-hook.ts` mete el índice de memoria en `PreInvocation` y retrasa el aviso de secretos al turno siguiente.
- **Requisitos:**
  - Mover la inyección inicial de memoria compartida (`memory-note.ts`) al evento `SessionStart` de `agy` (confirmado en `hooks.md` con soporte para `injectSteps`), descargando `PreInvocation`.
  - Evaluar mover el escaneo de secretos a `PostInvocation` o `Stop` en combinación con `metadata.user_markdown` para que el usuario vea el aviso **al final del mismo turno**, no cuando vuelva a escribir **[Por comprobar en sonda: si `PostInvocation` acepta `metadata.user_markdown` y se pinta al cerrar el turno sin forzar otra llamada al modelo]**.

---

## Bloque 2 — Qué hacer con cada uno de los 9 mods de Claude (P2)

No tiene sentido portar los 9 plugins tal cual. El reparto recomendado según el valor real y lo que `agy` ya hace nativamente:

| Mod de Claude | Decisión para `agy` | Cómo cubrirlo en `agy` |
|---|---|---|
| `robin` | **Portar (prioridad alta)** | Comprobar en `PostInvocation` / `Stop` el último mensaje del transcript (`transcriptPath`): presencia de `ROBIN:`, idioma es-ES y racha de pérdidas; registrar en `~/.cache/poneglyph/robin/` y avisar al usuario vía `metadata.user_markdown` y al modelo en el siguiente `PreInvocation` si falló. |
| `turn-nudges` (hook) | **Portar (prioridad media)** | En `PostInvocation` o `PreInvocation` (`invocationNum > 0`), leer el último texto visible de `transcriptPath`; si está en inglés (8+ palabras, misma función `stopwordCounts`), inyectar una sola vez por turno el recordatorio es-ES. |
| `handoff` | **Portar mejorado (prioridad alta)** | Mantener la skill compartida `/handoff` y añadir automatización con `ConversationService` (ver S3) para crear la nueva conversación con la línea de reanudación sin depender de copiar/pegar. |
| `log-pose` | **Portar solo 2 de sus 3 piezas** | Sí: guardas de subagentes (`R1.2`) y mejora del router (`R0.2`). No (salvo prueba en contra): clasificador de esfuerzo por turno (solo cambia ~7 % de turnos y `agy` ya ofrece `--effort` y modelos por nivel). |
| `hud` | **No portar** | `agy` ya pinta `usageIndicators: ["context", "quota", "reset"]` de serie y soporta `statusLine` en `settings.json` si hiciera falta algún dato extra. |
| `workboard` | **No portar entero** | `update_steps` cubre el checklist vivo en la interfaz. Si falta seguimiento de checks de Git/PR, resolverlo con un script ligero invocable bajo demanda, no con 1.900 líneas de UI. |
| `vista` | **No portar** | `agy` ya renderiza tablas, alertas GFM (`[!NOTE]`, `[!WARNING]`), Mermaid, carruseles y artefactos markdown, además de `--hub` (Web UI). |
| `dock` | **No portar** | Los enlaces `file://` clicables, la integración con IDE y `agentview` cubren casi todo el uso sin mantener acciones macOS duplicadas. |
| `courier` / `courier-voice` | **Evaluar solo si Agentic OS lo necesita** | En lugar de un mod TUI, explorar `ConversationService` o `agy acp` / `--input-format stream-json` como puente directo con Agentic OS. |

---

## Bloque 3 — Observabilidad, métricas y evaluación (P2)

### R3.1 Lectura de transcripts de `agy` en la analítica de Poneglyph
- **Brecha:** `compliance.ts`, `skill-usage.ts`, `usage-profile.ts` y las filas de contexto/skills/cumplimiento de `doctor.ts` solo leen transcripts de Claude. Todo el trabajo hecho en `agy` desaparece de las métricas.
- **Requisitos:**
  - Crear un adaptador pequeño (`hooks/lib/agy-transcript.ts`) que lea `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl` y lo normalice al formato interno común (turnos humanos, respuestas finales, notas intermedias, llamadas a herramientas, tokens).
  - Integrarlo con bandera `--host claude|agy|all` en `compliance.ts`, `skill-usage.ts`, `usage-profile.ts` y `doctor.ts`, separando siempre las métricas por host para no mezclar modelos.

### R3.2 Soporte de `agy` en `prove.ts`
- **Brecha:** `prove.ts` solo ejecuta `claude plugin eval`. Cualquier cambio en `CLAUDE.md`, el estilo o las skills se valida solo sobre Claude, sin saber si mejora o empeora en modelos Gemini bajo `agy`.
- **Requisitos:**
  - Añadir un brazo `--host agy` a `prove.ts` que empaquete la pieza como plugin temporal de `agy` (`plugin.json` + `skills/` o `rules/AGENTS.md`) y lance casos aislados con `agy -p --output-format stream-json --sandbox --disable-slash-commands`, reutilizando los mismos casos de `.claude/evals/pieces/` y los mismos graders deterministas.

### R3.3 Verificación real de activación en `doctor`
- **Brecha:** `sync-agy --status` y `doctor` solo comprueban enlaces en disco, nunca si `agy` realmente cargó y ejecutó los hooks.
- **Requisitos:** registrar un latido mínimo en `.claude/learned/` (como ya hace `prompt-router.log`) cuando `native-hook.ts --host agy` se ejecute, y mostrar en `doctor` la última ejecución vista por host (distinguiendo «instalado» de «ejecutado en los últimos 7 días»).

---

## Bloque 4 — Dónde `agy` puede superar a Claude + Poneglyph (P3)

Estas capacidades existen nativamente en `agy` 1.6.5 y no tienen equivalente directo o estable en Claude Code:

### S1. Redacción activa de secretos y reescritura de comandos (`PostToolUse` `overwriteResult` y `PreToolUse` `overwrite`)
- En Claude, si un comando imprime un token por stdout, el secreto ya entró en el contexto del modelo y el `Stop` hook solo avisa a posteriori.
- En `agy`, un hook `PostToolUse` puede devolver `overwriteResult` para censurar o reemplazar resultados de riesgo, y `PreToolUse` puede usar `overwrite` para sanear argumentos o añadir flags seguros (p. ej. `--no-pager`, límites de salida) antes de ejecutar, o `force_ask` para exigir confirmación humana en operaciones límite. **[Por comprobar en sonda: `PostToolUse` no recibe la salida original del tool call según `hooks.md`, así que `overwriteResult` sirve cuando la decisión depende de `toolCall.args` o `error`, no del texto devuelto; validarlo antes de diseñar sobre ello.]**

### S2. Avisos al usuario fuera del contexto del modelo (`metadata.user_markdown`)
- En `PreInvocation` y `SessionStart`, `injectSteps` permite enviar `{"systemMessage": {"systemMessage": "", "metadata": {"user_markdown": "..."}}}` (el fallo de `terminationBehavior: "terminate"` con `metadata.user_markdown` quedó corregido en `agy` 1.5.29 según `agy changelog`).
- El usuario ve el aviso en markdown limpio en la interfaz y **el modelo no recibe ni un token extra** ni se distrae. Ideal para avisos de `ROBIN:`, recordatorios de sync pendiente, alertas de secretos o telemetría breve.

### S3. Handoff automático y control de sesiones sobre API documentada (`ConversationService`)
- `plugins/handoff` en Claude depende de una API de mods en early access y de interceptar `/clear` en TUI.
- En `agy`, el servidor local expone `ConversationService` sobre HTTP+JSON (`ANTIGRAVITY_LS_ADDRESS` + `ANTIGRAVITY_CSRF_TOKEN`) con métodos para crear una conversación con prompt inicial, leer estado, renombrar, etiquetar y archivar. Permite construir un `/handoff --auto` portable, estable y también utilizable por scripts o por Agentic OS, sin depender de mods de TUI.

### S4. Orquestación programática con presupuesto duro (`run_workflow`) y aislamiento Git nativo (`Workspace: "share" | "branch"`)
- Para revisiones multi-ángulo (`pr-review`), barridos de muchos ficheros o migraciones por lotes, `run_workflow` permite escribir el fan-out y la agregación en Python (`agent`, `parallel`, `pipeline`, `phase`) en vez de encadenar llamadas manuales desde el contexto principal.
- **Tope nativo de consumo (`agy` 1.6.1+):** `run_workflow` expone `with_budget(awaitable, max_tokens=..., max_agents=..., max_seconds=...)`, `tokens_used()` (incluyendo `cache_read_tokens`) y `BudgetExceeded`. Esto ataca de raíz el problema del consumo desbocado detectado en la auditoría de cuota, algo que en Claude Code hoy no existe de forma nativa.
- **Aislamiento y matiz importante:** `invoke_subagent` y `run_workflow` ofrecen `Workspace: "share"` y `"branch"` (worktrees/clones aislados por agente, y desde `agy` 1.6.0 los subagentes corren no interactivos por defecto sin quedarse colgados esperando permisos). **Restricción confirmada en `run-workflow/SKILL.md`:** ambos workspaces son **efímeros y se borran al terminar el agente**, así que el diseño debe exigir devolver parches o hacer commit/push antes de cerrar.
- **Requisito en Poneglyph:** actualizar `delegate` y `dev-workflow` (o una nota breve específica de host) para que en `agy` los trabajos paralelos grandes aprovechen `run_workflow` con `with_budget` y `Workspace: "share"` cuando aplique, en vez de imitar el patrón de Claude.

### S5. Empaquetar Poneglyph como plugin nativo de `agy`
- `agy` 1.6.5 soporta plugins nativos (`plugin.json` + `hooks.json` en raíz + `rules/AGENTS.md` + `skills/` + `mcp_config.json`), validación estricta con `agy plugin validate --strict` y encendido/apagado limpio con `agy plugin enable|disable poneglyph` (que persiste en `config.json` sin perder preferencias al actualizar).
- Sustituir el mosaico actual (symlinks en `skills/`, fusión manual de `hooks.json`, `AGENTS.md` generado y `skills.json`) por un plugin nativo generado/enlazado por `sync-agy` reduciría fragilidad, evitaría `hooks.json` obsoletos y haría el diagnóstico trivial (`agy plugin list --json`).
- **Condición previa (matiz de `agy` 1.6.4):** `agy` 1.6.4 endureció la seguridad bloqueando symlinks de reglas y `@[...]` que apunten fuera de workspaces anidados en carpetas globales de personalización; confirmar en sonda que un plugin nativo de `agy` respeta la precedencia con addons privados (`plugins.json` con `inherits`), el límite de 24.000 B en `rules/AGENTS.md` y no choca con ese bloqueo de symlinks.

### S6. Enrutado multi-familia y capacidades operativas propias de `agy`
- `agy models` permite usar en el mismo host modelos Gemini (`Neon`, `Carbon`, `Helium`, `Hydrogen`) y Claude (`Opus 5.5`, `Sonnet 5.5`) con esfuerzo explícito: Poneglyph podría ofrecer segundas opiniones entre familias (Gemini ↔ Claude) sin salir de `agy` ni depender de instalar otro CLI, siempre bajo la regla de consentimiento del usuario.
- `schedule` (cron y temporizadores nativos), `--hub` (interfaz web local), `agentview` (vista multi-conversación) y `remote-control` cubren flujos desatendidos y de seguimiento que en Claude requieren herramientas externas.

---

## Qué NO conviene llevar a `agy` (regla anti-engorde)

1. **No replicar el clasificador dinámico de esfuerzo de `log-pose`:** hoy solo baja ~7 % de turnos a `medium` y añade latencia y mantenimiento.
2. **No duplicar UI que el host ya ofrece:** `hud`, `vista` y la mayor parte de `workboard` y `dock`.
3. **No inflar `AGENTS.md` con instrucciones específicas de `agy`:** mantenerlo lejos del tope de 24.000 B (hoy 12.896 B); lo específico de `agy` va en hooks, plugin o referencias de skill bajo demanda.
4. **No añadir guardas ni reglas nuevas sin un fallo real observado en sesiones de `agy`.**

---

## Orden recomendado de ejecución

1. **Ola 1 (P0 — arreglar lo roto hoy):** R0.1 (`detectActiveHost`), R0.2 (`prompt-router` con `invocationNum === 0` y diagnóstico de errores), R0.3 (`docBudget = 24_000` y resync limpio de `hooks.json`).
2. **Ola 2 (P1 — cerrar huecos de seguridad y control):** R1.1 (secretos en `read_file`/`write_file`/`edit_file` + `force_ask` en `rm -r`), R1.2 (guardas en `invoke_subagent`), R1.5 (`SessionStart` para memoria + sonda de aviso de secretos en `PostInvocation`/`Stop`), R1.3 (sonda en vivo de `delegate.ts --harness agy`).
3. **Ola 3 (P2 — visibilidad y equivalentes clave):** R3.1 (lector de transcripts de `agy` en `compliance`/`skill-usage`/`doctor`), `robin` + `turn-nudges` vía `PostInvocation` + `metadata.user_markdown`, R1.4 (reglas por ruta).
4. **Ola 4 (P3 — ventajas diferenciales):** S5 (evaluar empaquetado como plugin nativo con `agy plugin validate`), S3 (`handoff` automático vía `ConversationService`), S4 (guía de `run_workflow` y `Workspace: share`), R3.2 (`prove.ts --host agy`).

## Criterios de verificación

- Cada cambio en hooks o scripts se comprueba con tests unitarios (`bun test ./.claude/`) y con **una sesión real de `agy` 1.6.5** (nunca dar por bueno un enlace estático como prueba de ejecución).
- Todas las etiquetas `[Por comprobar en sonda]` de este documento se resuelven con una prueba pequeña antes de escribir código que dependa de ellas.
- Al cerrar cada ola: `bun run check:config`, `bun run typecheck`, `bun .claude/scripts/sync-agy.ts --status` en verde y confirmación en vivo en una conversación nueva de `agy`.
