# 052 · Resultados de la prueba emparejada (paso 2)

Ejecutada el 2026-12-17 con el protocolo `protocol.md`: 6 tareas × 3 rutas, Haiku 5.5, esfuerzo `low`, una
ejecución por celda. Gasto de los trabajadores: unos $0,11 a precio de lista, con un tope de $5; el Lead (Opus) no se
cuenta. El usuario saltó el cribado del paso 1.

**Alcance.** Solo se probaron tareas de exploración de solo lectura con Haiku, de 20 s o menos. No se probaron los
usos de `Agent` que más pesan en el inventario de 14 días (`delegation-report.ts`): `general-purpose` en Opus
(36 lanzamientos, más de 100k en 379 mensajes), `web-fetch` (30), `claude-code-guide` (3), `Plan` (2) ni las
segundas opiniones de otro arnés. El veredicto vale para el scout barato, no para esos usos.

## Veredicto

En calidad del trabajador, A (subagente) y B (headless) empatan, y en coste por tarea van parejos con la misma vara.
C (sesión aparte) acierta casi lo mismo, pero cuesta unas 2,4 veces más porque arranca con toda la configuración
(39k de contexto) y obliga al Lead a hacer 3 o más llamadas por tarea. En el scout, prohibir `Agent` no ahorra dinero en el trabajador.
Lo que se gana es una sola ruta medida (`delegation.log`), válida en todos los arneses y de solo lectura comprobada.

## Tabla por ruta

| Métrica | A. Subagente | B. Headless | C. Sesión aparte |
|---|---|---|---|
| Puntos, celdas limpias (T1, T2, T3, T6; máx. 13) | 12 | 12 | 11,5 |
| T4 (máx. 3) | 2,5 | 2,5 | anulada (leyó la clave) |
| Contexto de arranque | 9,8k | 3,9k | 38,8k |
| Coste medio por tarea | $0,0040 | $0,0038 | $0,0070 + $0,002 del router |
| Tiempo de pared medio | 10,6 s | 9,9 s | 12,1 s + arranque sin medir |
| Tamaño del informe devuelto | ~1,1 KB | ~1,5 KB | ~1,2 KB |
| Llamadas del Lead por tarea | 1 (+1 bloqueada por el gate de `prompt-design`) | 1 | 3–5 (create, wait, buscar transcript, leer, stop/rm) |
| Fallos o relanzamientos | 0 | 0 | 0 |
| Solo lectura | herramientas de `Explore` | rol `ro` + detección de cambios en git | sesión en modo bypass con escritura |

## Puntuación por celda

| Tarea | A | B | C | Nota |
|---|---|---|---|---|
| T1 barrido amplio | 3 | 3 | 3 | |
| T2 lectura de 3 ficheros | 4 | 4 | 4 | |
| T3 investigación web | 3 | 3 | 2,5 | C dijo que 2.1.349 tiene 4 entradas (tiene 87) y no vio la línea de páginas «fetched» |
| T4 segunda opinión | 2,5 | 2,5 | anulada | C citó `protocol.md:33`; A añadió un falso positivo real (`codex-delegate.ts`) |
| T5 grafo de llamadas | 3 | 3 | 3 | Riesgo de contaminación en las tres: el grep de `learnedLog` devolvía la clave |
| T6 lectura de documento | 2 | 2 | 2 | Ninguna dio las exclusiones (`security-gate`, `CLAUDE.md` + estilo) |

## Router (ruta D, desde su log de 14 días)

El hook se ejecutó 103 veces. Tarda 2,4 s de media, lee ~9,5k tokens de entrada (6,1k desde caché) y devuelve 203
de salida, unos $0,0006 por prompt a precio de lista. Resultados: 38 `ok`, 60 `empty` y 5 `timeout`. El agente
`prompt-router` solo se lanzó 2 veces en 14 días (`delegation-report.ts`). D clasifica el prompt y no delega
trabajo, así que no compite con A, B ni C. La pregunta abierta es la tasa de `empty` (58 %), no la ruta.

## Hallazgos de la propia prueba

- **Las claves estaban en el árbol de trabajo.** Fue un fallo del diseño de la prueba en todas las rutas: A abrió
  `protocol.md` en T3, C lo leyó en T4 y el grep de T5 devolvió su clave en A y C. B no guarda transcript, así que no
  se puede comprobar. Lo propio de C es otra cosa: corre en modo bypass, con escritura, sobre el árbol compartido.
- **La ruta A tiene fricción propia.** El gate de Log Pose bloquea el primer `Agent` hasta cargar `prompt-design`.
- **T3 no confirma el hueco de `web-fetch`.** El changelog de 2.1.349 a 2.1.351 no menciona WebFetch; lo más cercano
  es «Fixed subagents mixing up facts between web pages that they fetched at the same time» (2.1.349). El barrido de
  los 7 ficheros sigue en espera.

## Huecos de datos

- B no guarda transcript (`claude -p` sin persistencia): no hay tokens por clase, solo su `costUsd`. Calibrado: una
  llamada `claude -p` dio `total_cost_usd` 0,0051264 con `costBasis: "list"`, idéntico a la fórmula de lista usada para
  A y C (Haiku 5.5: $0,10 entrada, $0,50 salida, $0,20 escritura 1 h, $0,01 lectura de caché, por millón de tokens).
  Las tres rutas van con la misma vara. El HUD de C marcó $0,05 para T5; no se ha leído de dónde sale y no se usa.
- La puntuación no fue ciega: el Lead puntuó sabiendo la ruta (`out/` con etiquetas neutras no se llegó a usar).
- No se midió el coste del lado del Lead (Opus) por llamada extra, que es donde más se separa C.
- No se midió el arranque de la sesión C (de `aos create` al primer mensaje).
- Una ejecución por celda: solo se ven diferencias gruesas.

## Qué dice Anthropic (investigación del 2026-12-17)

Cuatro lecturas con `web-researcher` (unos $0,12). Las citas llegan por un fetch resumido: hay que verificar la
letra exacta antes de citarlas fuera.

- **No hay preferencia oficial entre headless y subagente para explorar.** El patrón documentado para explorar es el
  subagente `Explore`. Un agente de proyecto llamado `Explore` con `model: haiku` sustituye al integrado
  (code.claude.com/docs/en/sub-agents). Headless y el Agent SDK son para scripts y CI, con `--bare` cuando no hacen
  falta hooks (code.claude.com/docs/en/headless).
- **Multiagente cuesta ~15× los tokens de un chat y encaja peor en código** («most coding tasks involve fewer truly
  parallelizable tasks than research»). Cada brief necesita objetivo, formato de salida, herramientas y límites
  (anthropic.com/research/multi-agent-research-system, 2025-06-13).
- **Obligar a delegar encarece.** «requiring Claude to send fact-finding to a specialist, rather than just making one
  available, raised cost per ticket by ~55%». «a single agent using skills to manage its context often outperformed a
  pre-defined team of specialist sub-agents». Se conservan las herramientas acotadas que imponen un límite o que las
  pruebas muestran útiles (Lance Martin, claude.dev/blog/unhobbling-agent-harnesses, 2026-12-08; benchmark propio
  e ilustrativo).

Lectura conjunta con la prueba: A y B empatan, Anthropic no prefiere ninguna y desaconseja forzar una ruta de
delegación. Un hook que niega `Agent` fuerza la ruta B sin ahorro medido.

## Por qué parecía que headless era mucho mejor

El plan 049 (2026-12-10) comparó headless con `general-purpose` y con sesiones interactivas, no con `Explore`:

| Ruta | Arranque | Fuente |
|---|---|---|
| `claude -p` Haiku en modo lean | 6,5k | `049/spec.md:318` |
| `Explore` Haiku | 12,8k | `049/spec.md:113` |
| `general-purpose` | 30–31k; compacta en el 36–37 % de las ejecuciones | `049/spec.md:79` |
| Sesión interactiva | 51k | `049/spec.md:79` |

Un arranque 5 veces menor se leyó como 5 veces más barato. La medida del 2026-12-13 (memoria
`transcripts-and-tokens`) lo corrigió: el trabajo y las llamadas web dominan, y el ahorro por agente frente a
`general-purpose` es de ~10 %. Hoy, frente a `Explore`, es cero.

Las ventajas de headless que siguen en pie no son de precio, y esta prueba no las midió:
- **Cuota de otro proveedor.** Con `--harness agy` o Codex el trabajo no consume la cuota de Anthropic (`agy -p`:
  3/3 exacto, $0 de cuota Anthropic, `049/spec.md:319`). La prueba fijó Haiku en las tres rutas.
- **Aislamiento para la web.** `web-researcher` solo tiene WebSearch y WebFetch, en una carpeta vacía; `Explore`
  lleva Bash y MCP (`049/spec.md:114`).
- **Arneses sin subagentes.** agy y FreeHand no tienen el tool `Agent`.
- **Modelo.** Un `Explore` sin `model` hereda Opus en silencio (7 ejecuciones en 30 días, `049/spec.md:114`).

## Gasto de subagentes en 14 días (todos los proyectos, precio de lista)

| Origen | Coste | Parte del total |
|---|---|---|
| Sesiones principales (casi todo Opus) | ~$2.606 | 88 % |
| Subagentes, `critic` incluido | ~$356 | 12 % |
| … de ellos `critic` Opus (ya eliminado) | ~$248 | 8 % |
| … `general-purpose` Opus (revisiones, críticas, jueces) | ~$86 | 3 % |
| Workers headless (`delegation.log`, 56 ejecuciones) | ~$1 | <0,1 % |

Salvedades: no se ha verificado si Opus 5.5 tiene un escalón de precio por encima de 100k (Haiku lo tiene, ×5), y 379
mensajes de `general-purpose` Opus lo superaron; los ficheros se eligieron por fecha de modificación (`-mtime -14`), así
que se suman sesiones enteras, no solo 14 días de mensajes.

El ×7 de la documentación oficial es de agent teams en modo plan, no de subagentes
(code.claude.com/docs/en/costs.md:378). La misma página recomienda delegar lo verboso a subagentes con un modelo
pequeño (`costs.md:372-374`). Opus 5.5 a precio de lista: $4 entrada, $20 salida, $8 escritura 1 h y $0,20
lectura de caché por millón de tokens.
