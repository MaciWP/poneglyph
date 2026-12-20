# 051: auditoría del andamiaje de Poneglyph

Estado: en curso. A1 (`audit.md`) y cribado (`screening.md`) hechos; PR #66 con H1, H6, H4 y el arreglo del gate; segunda auditoría (`audit-2.md`) con H1-H8 aplicados el 2026-12-20 (`READ_STREAK` = 8, tier alto solo en sesiones); pilotos propuestos en `pilots.md`, esperan aprobación. Origen: verificación de los apuntes 1–15 (2026-12-14),
informe https://claude.ai/artifact/XerDk4nR6tmhPeCWca3EHD. Revisado por Codex (gpt-6.3-astra,
esfuerzo medio) el mismo día; sus objeciones decisivas se comprobaron en el código (ver §Revisión).

## Objetivo

Quitar de Poneglyph lo que el modelo actual ya no necesita, solo con medición propia. Sirve al
usuario de Poneglyph en todos los hosts: menos tokens fijos y menos pasos rituales, sin perder
ninguna regla que cambie la conducta. Ante un resultado no concluyente, la pieza se queda.

Evidencia externa (de autores o del fabricante, sin réplica independiente): Lance Martin
(Anthropic, 2026-12-08, banco *toy* de 44 tickets) mide la delegación obligatoria en +55 % de
coste, el ritual de verificación en +23 % y el refuerzo «ten cuidado» en +11 %, sin mejora de
precisión. Freehand (arXiv 2612.02442) gana con modelos frontera y pierde con los de gama baja.

## Decisiones

| Tema | Quién | Decisión |
|---|---|---|
| Destino: Poneglyph | Usuario | Tomada |
| A1, A2, A3, A4 seleccionados | Usuario | Tomada |
| A1 en headless con Opus | Usuario | Tomada |
| A4 (promptfoo): aparcar | Usuario | Tomada (2026-12-14) |
| Cribado sin coste del paso 3: arrancar | Usuario | Tomada; hecho |
| Protocolo a `agent-bench`: aplazar | Usuario | Tomada (2026-12-14) |
| H4: gana la regla dura sobre VI | Usuario | Tomada (2026-12-17), PR #66 |
| Cualquier PR de recortes | Propuesta | Necesita una orden aparte |

A4: ningún requisito de A2 necesita promptfoo hoy. `agent-bench` compara recompensas de tareas y
`.claude/evals` puntúa conductas con nombre. Se reabre si aparece una aserción o comparación de
proveedores que ninguno de los dos cubra con poco coste. No se afirma que sean equivalentes.

## Pasos

1. **A3, factura del advisor (usuario).** Mirar en `/usage` el uso real del advisor y si el plan
   cobra Fable de créditos. No aceptar créditos para probarlo. Si cambia, `advisorModel` va en
   `settings.global.json`, nunca con `/advisor`: escribe en el settings generado y el sync lo revierte.
2. **A1, prompt-audit.** En curso en headless con Opus, modo plan y sin Edit ni Write, sobre la
   copia viva (no aislada, a diferencia de lo que propone Codex). Comprobar que el audit se lanzó
   de verdad (`is_error`, `num_turns`, modelo en `modelUsage`; en modo plan puede devolver un plan
   en vez de hallazgos) y qué ficheros leyó (las lecturas salen del `.jsonl` de su `session_id`). Si no cubrió el estilo o las skills, repetir por
   ruta en un HOME desechable con `--tools Read,Glob,Grep`, `dontAsk` y sin persistencia. Resultado
   en `audit.md`: propuesta, bytes y tipo (duplicado, procedimiento, refuerzo o regla). No se aplica nada.
3. **A2, cribado sin coste (ya).** Desde transcripciones y trazas existentes, sin ejecuciones pagadas:
   - Huella por pieza: tokens de entrada renderizados, frecuencia de inyección y tokens emitidos
     (por ejemplo, las líneas `Router:`). Se separan lecturas y escrituras de caché, turnos de
     herramientas y uso de los workers antes de hablar de ahorro facturado. `budget` cuenta bytes,
     no basta.
   - Inventario aparte: inyecciones de hooks en cada prompt (nota del router, pistas de workboard
     y vista, recordatorios de `turn-nudges`), ejemplos del estilo frente a reglas vinculantes y
     descripciones de skills expuestas.
   - Delegación: tasa real de delegación en búsquedas de 3+ ficheros frente a controles pequeños,
     disponibilidad de los workers y coste de los hijos (`delegation.log`). Se separa *si* delegar
     de *qué* worker usar.
   Resultado: `screening.md` con las piezas ordenadas por huella × frecuencia.
4. **Pruebas de conducta, solo para 1–2 piezas del cribado.** Protocolo fijado antes de ejecutar:
   prompts reales que la activan más casi-fallos; estado limpio previo a la decisión, sin las
   instrucciones ni la respuesta antiguas; mismo modelo y esfuerzo fijados; orden rotado; eventos
   de herramientas inspeccionados; puntuación ciega. Pérdida aceptable, fallos duros y ahorro mínimo
   declarados antes. `probe-activation.ts` para cambios de skills, `compare.ts` para explorar. Un
   piloto solo puede mostrar daño o que la pieza nunca se activa; nunca prueba equivalencia. Se
   presupuesta con workers y fallos incluidos antes de dar una cifra.
   - **Router:** la variante quita *todas* las exigencias de la línea (`CLAUDE.md` §Agents and skills,
     la exigencia de `hooks/prompt-router.ts`, el recordatorio de `hooks/turn-nudges.ts`) y mantiene
     las sugerencias. Las llamadas a `Skill` se puntúan aparte; `scripts/skill-usage.ts` lee la
     línea, así que la variante necesita otra fuente para ese dato. La generación del router se
     prueba aparte en un PTY: `prompt-router.ts` no actúa en headless.
   - **Delegación:** pasa al plan 052 (comparar rutas antes de prohibir los subagentes). Variante
     propuesta por la revisión de novedades (2026-12-17): cambiar solo el umbral de `CLAUDE.md:57`,
     «3+ files or unknown area → `code-explorer`» y «1-2 files/grep: inline», por «a wide sweep →
     `code-explorer`» y «a few reads or a grep: inline», con el mismo cambio en `agent-routing/SKILL.md:91`
     y `references/04-agent-selection.md`. Antes, añadir a `evals/cases.jsonl` un barrido amplio y una
     lectura de 3 ficheros que debe quedarse en línea: hoy solo 1 de 32 casos toca la delegación.
   - Se conservan los controles de seguridad y de aprobación.
5. **`agent-bench`: solo propuesta y aplazada.** Con 10 tareas pareadas, el efecto mínimo detectable
   es ~44 puntos (`mde = 1.4/√n`, `src/analysis/paired.ts:85`), y con 5 pares no nulos ni un resultado
   unánime baja de p = 0,0625. Sirve para detectar daño grueso, no para dar por buena una retirada.
   Si el usuario lo autoriza, se envía un protocolo a la sesión del banco y se acuerdan responsable,
   baseline, fechas y gasto. Lo congela el responsable del banco, una vez: `freeze.py` lee
   `Path.home()/.claude`, quita `advisorModel` y copia memoria y plugins instalados. Las variantes
   salen de esa instantánea con diff de un solo factor y hashes verificados. Nada de sync global,
   cambios de settings en vivo ni lotes en su base de datos durante su baseline. El informe debe
   mostrar los pares que faltan o fallaron por brazo y los deltas de coste pareados, porque
   `compareArms` solo compara tareas completadas por ambos (`src/analysis/report.ts`).

## Verificación

- Estructura: `bun run budget` y `bun run doctor` (siguen siendo necesarios, no suficientes).
- `.claude/evals` en offline no demuestra seguridad: vuelve a puntuar salidas guardadas, una
  respuesta antigua pasa aunque se borre la regla que la produjo, y los 3 casos `evidenceBeforeDone`
  son UNVERIFIED por diseño (`evals/README.md`). El estado de esa puerta se muestra tal cual.
- Conducta: casos en vivo emparejados (paso 4) y revisión semántica aparte de los UNVERIFIED.
- Un procedimiento movido a una skill cuenta como cambio de conducta hasta probar que la skill se
  carga antes de la acción en cada host afectado. Un duplicado literal puede ser la única copia que
  ve un host o un subagente.

## Definición de terminado

- `audit.md` con la cobertura por ruta y las propuestas clasificadas.
- `screening.md` con huella × frecuencia por pieza e inventario de inyecciones.
- Protocolo y presupuesto de las pruebas de conducta de 1–2 piezas, para aprobar antes de gastar.
- A3 decidido.
- Ningún fichero de doctrina cambiado en este plan.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Quitar una regla que cambia la conducta | Nada se recorta en este plan; no concluyente = se queda |
| Cribado engañoso por medir bytes | Tokens renderizados × frecuencia, con la caché separada |
| Pisar la sesión de `agent-bench` | Sin tocar ese repo; protocolo solo con autorización |
| A1 sobre la copia viva | Modo plan, sin Edit ni Write; comprobar `git status` después |

## Revisión de Codex (2026-12-14)

Aceptado y comprobado: `run.ts` vuelve a puntuar salidas guardadas y exige todos los casos; 3 casos
`evidenceBeforeDone` UNVERIFIED; la línea `Router:` se exige en `CLAUDE.md`, `prompt-router.ts` y
`turn-nudges.ts`, y la lee `skill-usage.ts`; `compareArms` solo usa tareas compartidas;
`mde = 1.4/√n`; `freeze.py` lee `~/.claude`, quita `advisorModel` de los settings y copia
`memory-global` y los plugins `@poneglyph`; `runOffline` puntúa transcripciones guardadas de un
directorio; Claude Code 2.1.347 instalado. Tras la consulta, `find -newer` sobre `CLAUDE.md` y
`.claude` solo muestra este plan, logs de hooks y un manifiesto de skills sincronizadas.
Aceptado sin comprobar: la doc de `--allowedTools` (solo preaprueba) y las cuentas de p para 5 pares.
En disputa: nada.

Seguimiento aparte: `hooks/headless-model-gate.ts` no bloquea `timeout claude -p --model opus`,
porque `timeout` no está en su lista de operadores.
