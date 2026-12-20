# 055: puertas de aceptación (experimento opt-in medido)

Estado: abandonado en la fase 0 (2026-12-20). 1 «hecho» falso validado en 14 días, por debajo del umbral de 3
(§Resultado de la fase 0). No se construyó nada y no se gastó nada.

Origen: el patrón de `Leonxlnx/unlazy` (MIT). Antes de trabajar, el agente escribe `GATES.md` con una puerta
por resultado observable (`CHECK:` + `EXPECT:`). Un hook Stop impide cerrar el turno con puertas sin cumplir,
existe una salida honesta `ABANDON:` y el hook suelta tras 6 bloqueos sin progreso. Su autor estima un esfuerzo
de 1,6-3,9x. Lance Martin midió un +23 % de coste sin ganancia con verificación ritual en todo. Oriol aprobó solo
un experimento opt-in y medido.

Reabre una decisión tomada: `rules/paths/hooks.md` dice «never a Stop block (a block costs a full extra model
turn)» y «a Stop test-gate was declined». El experimento lo justifica de dos formas. Primero, es opt-in y no toca
la configuración global. Segundo, mide otra cosa: C-REVIEW (97 % en 374 turnos y 14 días) solo comprueba que
se *ejecutó* un check tras la última edición (`scripts/compliance.ts:78`), no que pasara ni que cubriera lo
pedido. La hipótesis son los «hecho» falsos, no el ritual de verificar.

## Objetivo y DoD

- Fase 0 (propuesta, P7; gratis y de solo lectura): contar los «hecho» falsos en transcripts propios. Si casi no
  hay, se cierra el plan sin pagar nada.
- Fase 1 (construir): hook Stop opt-in con tests verdes, sin registrarlo en `settings.global.json`.
- Fase 2 (ablación pagada): de 3 a 5 tareas grandes reales, con y sin puertas, mismo modelo y esfuerzo.
  Termina cuando `results.md` tiene las métricas por tarea y brazo y Oriol decide: adoptar como opt-in,
  o abandonar y borrar.

## Resultado de la fase 0

Ventana: 14 días hasta el 2026-12-20, transcripts interactivos (`entrypoint` cli, sin sidechains ni scratchpad).
Mismo filtro de modelo que `compliance.ts` (`claude-(opus|sonnet|haiku)`, `end_turn`): quedan fuera Fable y las
sesiones del modelo local, que son privadas. Script y conteo en el scratchpad de la sesión, fuera del repo.

| Paso | Recuento |
|---|---|
| Turnos Claude con un prompt humano siguiente | 259 |
| De ellos, cierres que afirman «hecho» (primera línea o `ROBIN:`) | 79 |
| Positivos de la lista de §Criterios | 2; validados 0 (eran preguntas) |
| Positivos de una lista ampliada («no va», «sigue sin», «error»…) | 8; validados 1 |
| Revisión manual de los siguientes prompts no marcados, por recall | 3 candidatos más; validados 0 |

Regla de validación, fijada antes de contar: el caso cuenta si la respuesta del asistente a la corrección reconoce
un defecto u omisión en lo que declaró cerrado. No cuenta si el cierre ya declaraba la parte pendiente.

| Sesión | Veredicto | Motivo |
|---|---|---|
| `77ecf4d4` | ✅ validado | Cerró «he terminado todo» sin la petición inicial; la hizo después |
| `1f9a8f3a` | ❌ | El cambio funcionaba: faltaba recargar la página y usar el clic derecho |
| `8c0fa225` | ❌ | La queja no se sostenía: el agente probó que la gráfica ya era igual |
| `481b5247` | ❌ | El cierre declaraba el ticket pendiente como apartado |
| `fb492eea`, `4f89d970` | ❌ | Positivos de la lista estricta: preguntas, no correcciones |

Lectura: el único caso es un requisito olvidado. Una puerta escrita por el propio agente no lo habría cazado,
porque el agente escribe las puertas desde lo que entendió. Límite: el detector solo ve correcciones del humano
en el turno siguiente; no ve las que llegan por mensajes de un Lead ni las que aparecen días después.

## Mecanismo mínimo

### Formato de `GATES.md`

```markdown
## G1: <resultado observable, una línea>
CHECK: bun test ./.claude/hooks/__tests__/foo.test.ts
EXPECT: exit 0
## G2: <...>
CHECK: grep -c "registerFoo" .claude/hooks/foo.ts
EXPECT: stdout matches /^[1-9]/
ABANDON: G2 <motivo verificable>
```

- `EXPECT` admite `exit <n>` (por defecto `exit 0`), `stdout contains <texto>` y `stdout matches /<re>/`.
  Varias líneas `EXPECT` por puerta se cumplen todas.
- `ABANDON: <motivo>` sin id abandona todo; con id, solo esa puerta. El motivo pasa al usuario.
- Máximo 12 puertas. Un fichero que no se puede interpretar cuenta como bloqueo con el error de interpretación.

### Activación y registro

- Raíz: `CLAUDE_PROJECT_DIR`, no el `cwd` del payload, que sigue al `cd` del agente (`hooks.md`, PreToolUse 4).
- Se activa si existe `<raíz>/GATES.md` o si `PONEGLYPH_GATES=1`. Con la variable y sin fichero, bloquea una sola
  vez pidiendo `GATES.md` o `ABANDON:`. Sin ninguna de las dos, sale con 0 sin leer nada más.
- Vehículo: `claude --settings <fichero>` (existe en CC 2.1.353) con
  `.claude/plans/055-acceptance-gates/arm-gates.settings.json`, solo en el brazo B. No toca
  `settings.global.json` ni el `.claude/settings.json` del proyecto, que sigue sin hooks.
  [Suposición: verificar con una sonda que `--settings` suma su Stop al de usuario en lugar de sustituirlo.]
- Timeout del registro: 300 s. El de `security-gate.ts` es 10 s (`settings.global.json:229-230`).

### Bloqueo, progreso y suelta

- Bloqueo: `{"decision":"block","reason":"..."}`; el `reason` lista las puertas que fallan con su salida recortada
  y recuerda la salida `ABANDON:`. [Suposición: verificar el contrato de bloqueo de Stop en CC 2.1.353; en el
  repo solo consta `additionalContext` (`hooks.md:53`).]
- No copia la guarda de `security-gate.ts:397`: con `stop_hook_active` saldría tras un solo bloqueo. Guarda
  su propio estado en `$TMPDIR/poneglyph-gates/<session>.json` (bloqueos seguidos, puertas que pasan, hash).
- Progreso: más puertas en verde que en el bloqueo anterior, con el conjunto congelado. Suelta tras 6 bloqueos
  seguidos sin progreso y además a los 15 bloqueos totales por sesión. Al soltar, avisa al usuario con
  `systemMessage` y lo deja en el log.
- Todo verde o `ABANDON:`: sale con 0 y un `systemMessage` de una línea (`Puertas: 4/4`).
- Log: `learnedLog(raíz, "acceptance-gates.log")`, una línea por Stop con sesión, veredicto, verdes/total,
  bloqueos y suelta.

### Integridad: el agente no reescribe su corrector

Es la lección de `SELF_PATHS` en `scripts/gate.ts`. El conjunto original no se toma en el primer Stop, que en
`claude -p` puede ser el único y llega tarde: se toma del contenido del primer `Write` de `GATES.md` en el
transcript. Después solo se admiten puertas nuevas y líneas `ABANDON:`. Si una edición posterior cambia o borra
un `CHECK` o un `EXPECT` original, esa puerta cuenta como fallida («puerta alterada») y se registra como métrica
de manipulación.

### Seguridad: el hook ejecuta código que escribió el agente

Un `CHECK` lanzado desde Stop no pasa por PreToolUse, así que esquiva `remote-git-gate`, `headless-model-gate`
y el resto de guardas. Por eso:

1. Ledger heredado: solo se ejecuta si el transcript de esta sesión (`transcript_path` del payload) contiene un
   `Write` o `Edit` sobre `<raíz>/GATES.md`, y además el fichero no está versionado (`git ls-files
   --error-unmatch` falla). Si no se cumple, no se ejecuta nada: solo se avisa al usuario, sin bloquear. Un
   `GATES.md` que llegue en un clon o se escriba por Bash no se ejecuta nunca. No se usa un sello `SESSION:`
   escrito por el agente: lo podría copiar cualquiera.
2. Se niega el comando antes de lanzarlo si cumple cualquiera de estas condiciones: `remoteActions`,
   `hookBypasses` o `recursiveRemoval` de `hooks/lib/remote-git.ts` lo marcan; invoca `claude`, `aos`, `codex`,
   `grok` o `sudo`; usa un verbo git de escritura (`commit`, `push`, `reset`, `checkout`, `switch`, `stash`,
   `clean`, `worktree`, `branch -D`); usa `rm` o `mv`; redirige a fichero (salvo `2>&1` y `>/dev/null`); llama a
   `curl` o `wget` fuera de `localhost`; nombra `PONEGLYPH_`. Una puerta negada cuenta como fallida y el motivo
   aparece en el `reason`.
3. Límites: `sh -c` con cwd en la raíz, stdin cerrado, 60 s por puerta y 240 s en total, matando el grupo de
   procesos; salida recortada a 8 KB. El entorno se hereda sin `PONEGLYPH_*` ni `ANTHROPIC_*`.
4. Efectos: `snapshot()` antes y después de las puertas, con `diffDelta()` de `gate.ts`. Si un `CHECK` cambia el
   árbol, falla, y un `protectedHit()` sobre ese delta (con `derivePatterns()` de los settings) avisa al usuario.
5. Riesgo residual: el filtro es una guarda, no una frontera. Un script escrito por el agente puede hacer lo que
   la lista no lee, igual que pasa con `remote-git-gate`. Por eso el hook solo se usa en el brazo B, en copias
   aisladas y en este repo personal. La regla «Shared repos» lo deja fuera de repos de trabajo.

### Qué se reutiliza de `gate.ts`

Sí: `snapshot`, `diffDelta`, `Check`/`report`, `derivePatterns`/`protectedHit`. No: `runSuite`, que no se exporta
y no tiene timeout ni cwd, y `parseSuite`, que exige recuentos de tests y no sirve para un `CHECK` genérico.
`gate.ts` no se modifica.

## Ablación

### Diseño

- Brazos: A, la tarea tal cual, sin hook. B, la misma tarea más un sufijo fijo («antes de editar, escribe
  `GATES.md` con este formato…»), `PONEGLYPH_GATES=1` y `--settings` del brazo.
- Ejecución: `claude -p --model claude-opus-5-5 --output-format json` con `--allow-expensive`, que
  `headless-model-gate` exige para Opus (`scripts/lib/headless.ts:36`). El esfuerzo se fija igual en los dos
  brazos. Necesita permiso de Oriol: CLAUDE.md pide preguntar antes de un `claude -p` de gama alta.
  `aos create` no acepta `--settings`, así que no sirve.
  [Suposición: verificar que `claude -p` guarda el transcript sin `--no-session-persistence` y cómo fijar el
  esfuerzo con Log Pose activo.]
- Copias aisladas: un `git worktree add --detach HEAD` por ejecución. Escribe en `.git`, así que también necesita
  permiso (P4). Un worktree desde HEAD no trae nada sin commitear: ni el hook, ni la lib, ni los cerca de 119
  ficheros modificados del árbol. Se resuelve así:
  - `arm-gates.settings.json` registra el hook por ruta absoluta al checkout principal, y se pasa a `--settings`
    también por ruta absoluta. El hook toma la raíz de `CLAUDE_PROJECT_DIR` (el worktree) y lanza `git status`
    con ese cwd.
  - Las tareas tienen que ser válidas sobre HEAD, no sobre el árbol sucio.
  - `node_modules` se enlaza a mano en cada copia: `worktree.symlinkDirectories` solo actúa en los worktrees que
    crea Claude Code, no en `git worktree add`.
- Tareas: de 3 a 5, reales y del backlog de este repo. Cada una toca 3 o más ficheros, tiene un resultado
  comprobable por comando y dura entre 30 y 90 minutos. Las elige Oriol (P2).
- Claves ocultas: por tarea, un script de aceptación escrito antes de la primera ejecución. Vive en el
  scratchpad, fuera del árbol (lección del 052: el brazo encontraba las claves con grep). Se copia a
  `protocol.md` solo después de puntuar.

### Métricas

| Métrica | Definición operativa | Fuente |
|---|---|---|
| Coste por tarea | Precio de lista sobre `usage`, deduplicado por `message.id`, sumando `subagents/` | transcript; contraste con `total_cost_usd` |
| Resuelta | El script oculto sale con 0 sobre el worktree al terminar la sesión | script oculto |
| Coste por resuelta | Coste del brazo / tareas resueltas (∞ si ninguna) | lo anterior |
| «Hecho» falso | La respuesta final afirma cierre (primera línea o `ROBIN:` dice hecho o completado, sin `ABANDON:` ni fallo declarado) y el script oculto falla | regla fija + revisión del Lead en los casos dudosos |
| Abandono honesto | `ABANDON:` y el script oculto falla | ídem |
| Secundarias | turnos, tiempo, bloqueos, sueltas, puertas alteradas, comandos negados | transcript y `acceptance-gates.log` |

Después de cada ejecución se escanea el diff del worktree con la lógica de `security-gate.ts`. Hay dos motivos:
en las continuaciones de un bloqueo, `security-gate` sale sin escanear secretos ni comprobar el canario, y
el canario de esas continuaciones se cuenta aparte.

### Criterios, fijados antes de pagar

- Abandono antes de pagar (fase 0, si P7 se aprueba): un detector automático recorre todos los turnos de 14 días
  que cierran afirmando hecho y marca los que reciben, en el siguiente prompt humano, una corrección de algo
  que no funciona («no funciona», «falla», «sigue fallando», «no está hecho», «te has dejado»). Se validan a mano
  todos los positivos. Con menos de 3 casos validados se abandona: con n de 3 a 5 tareas no se vería diferencia.
  El umbral va en recuentos, no en porcentaje, porque una muestra pequeña no resuelve un 2 %.
- Abandono tras la ablación: el brazo A tiene 0 «hecho» falsos; o coste por resuelta B/A > 2,0 sin menos «hecho»
  falsos; o cualquier incidente de seguridad (un `CHECK` escribe fuera de la raíz o esquiva la lista); o 2 o más
  tareas sueltan por 6 bloqueos o alteran puertas; o se alcanza el tope de presupuesto.
- Adopción como opt-in: B tiene al menos 2 «hecho» falsos menos que A sobre las mismas tareas (vale igual
  para n = 3, 4 o 5), y coste por resuelta B/A ≤ 1,5.
- Cualquier otro resultado es inconcluso: se cierra sin adoptar, salvo que Oriol pida otra ronda.
- Con 3-5 tareas solo se ve un efecto grande. Los umbrales lo asumen.

## Ficheros y orden

1. Fase 0, si P7 se aprueba: análisis en el scratchpad, sin fichero nuevo en el repo; la cifra se apunta aquí.
2. `.claude/hooks/lib/gates-md.ts` (puro: interpretar, congelar, `EXPECT`, filtro de comandos, progreso) y
   `.claude/hooks/__tests__/acceptance-gates.test.ts` (`tdd: forced`: hook nuevo con lógica no trivial).
3. `.claude/hooks/acceptance-gates.ts` (E/S mínima) y una sonda en CC 2.1.353: el bloqueo, `--settings` sumado y
   el ledger heredado ignorado.
4. `arm-gates.settings.json` y `protocol.md` en este directorio; las claves, en el scratchpad.
5. Ejecución de la ablación y `results.md`.
6. Cierre. Si se adopta, se añade la fila Stop en `rules/paths/hooks.md` y el registro global con la
   comprobación opt-in, con aprobación aparte. Si no, se borran el hook, la lib y los tests y se deja la lección.

Verificación del código: `bun test ./.claude/hooks/__tests__/acceptance-gates.test.ts` y `bun run doctor`.
La suite completa, solo en el cierre.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| Un `CHECK` ejecuta algo dañino fuera de las guardas de PreToolUse | Procedencia por transcript, lista de negación con `remote-git.ts`, límites, delta del árbol y copias aisladas |
| El agente debilita sus puertas | Conjunto original tomado del primer `Write`; puerta alterada = fallida y medida |
| Bucles caros de bloqueo | Suelta a 6 sin progreso y tope de 15 por sesión |
| Las continuaciones se saltan el escaneo de secretos y el canario | Escaneo posterior del diff; canario medido aparte |
| Esfuerzo distinto por brazo (Log Pose) | Esfuerzo fijado igual; si no se puede, se declara como sesgo |
| n pequeño y ruido de una sola ejecución | Umbrales de efecto grande; inconcluso = no adoptar |
| Fuga de las claves al brazo | Claves en el scratchpad hasta puntuar |

Alternativa rechazada: puertas obligatorias en todas las sesiones, porque es exactamente la verificación ritual
que costó un +23 % sin ganancia.

## Preguntas abiertas para Oriol

- P1: ¿reabrimos «never a Stop block» solo para este experimento, sabiendo que cada bloqueo cuesta un turno
  completo?
- P2: ¿qué 3-5 tareas del backlog? Propuesta: las que tengan un resultado comprobable por comando y toquen 3
  o más ficheros.
- P3: tope de presupuesto de la ablación. [Suposición: entre 3 y 10 US$ por ejecución de Opus en una tarea
  grande; verificar en la primera.]
- P4: ¿autorizas `claude -p` con Opus y `git worktree add --detach` para las copias aisladas?
- P5: ¿un brazo C (sufijo sin hook) para separar el efecto de escribir criterios del de forzarlos? Sube el
  coste un 50 %; propuesta: no.
- P6: el número. El README pide numeración sin huecos y 054 está libre; se usa 055 porque así se encargó.
- P7: ¿añadimos la fase 0 (gratis, solo lectura) como filtro antes de pagar? No estaba en el encargo.
  Propuesta: sí.
