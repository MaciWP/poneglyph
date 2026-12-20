# 051 · A2: cribado sin coste (paso 3)

Ventana: 14 días hasta 2026-12-14. Fuentes: transcripciones locales (`~/.claude/projects/*/*.jsonl`,
516 sesiones principales con actividad) y los medidores del repo. Sin ejecuciones pagadas.

Comandos: `bun run budget --bodies`, `bun run usage --days 14`, `bun run delegation --days 14`,
`bun run skill-usage --days 14`, `bun run compliance --days 14`, y un script de un solo uso que cuenta los
`hook_additional_context` y las líneas `Router:` (scratchpad de la sesión, no versionado).

Límites de la medida:
- Son caracteres, no tokens. Una estimación de ~4 caracteres por token vale para inglés y falla con código y español.
- Todo lo inyectado se escribe una vez en caché y después se relee en cada llamada al 0,1×. Aquí no se calcula
  el ahorro facturado: hace falta separar escrituras y lecturas de caché por sesión.
- `skill-usage` y `compliance` miden turnos interactivos; este cribado incluye también sesiones headless.

## Huella por pieza

| Pieza | Origen | Veces en 14 d | Caracteres por vez | Total |
|---|---|---|---|---|
| `CLAUDE.md` + estilo | siempre cargado | 1 por sesión (516) | 15.745 B | ~8,1 M |
| Pista Vista | mod `vista`, cada prompt | 5.568 | 276 | 1,54 M |
| Pista Workboard | mod `workboard`, cada prompt | 5.504 | 187 | 1,03 M |
| `rules/paths/hooks.md` | regla por ruta (`.claude/hooks/**`) | 21 | 22.608 B en disco | ~0,47 M |
| Nota del router | `prompt-router.ts` | 516 | 585 | 0,30 M |
| Aviso de `security-gate` | Stop | 273 | 373 | 0,10 M |
| Líneas `Router:` (salida) | doctrina | 245 | 134 | 33 K |
| Recordatorios de `turn-nudges` | router 125, lecturas 58, inglés 90 | 273 | 115–247 | 45 K |
| Idioma en SessionStart | hook | 251 | 115 | 29 K |

Para comparar: el suelo del primer turno es de 26.082 tokens de mediana y el contexto por mensaje de 139 K de mediana.

## Uso real de lo que se inyecta

| Pieza | Señal de uso | Lectura |
|---|---|---|
| Pista Vista | 121 llamadas a `mcp__vista__show` frente a 5.568 pistas | Se paga en cada prompt y se usa en ~2 % de ellos |
| Pista Workboard | `mcp__workboard__progress` se llama a menudo | En uso; ver si basta con la descripción de la herramienta |
| Nota del router | 290 notas en turnos interactivos; 133 sí, 139 no, 18 sin respuesta; seguida el 44 % | Funciona a medias; ver paso 4 |
| Delegación (`CLAUDE.md:57`) | `C-READS` 14 % (7/50): una racha de 6+ lecturas casi nunca delega; `code-explorer` 10 ejecuciones, `Explore` Haiku 152 | La regla apenas se cumple, así que no genera el +55 % de coste que mide Lance Martin |
| Modelo en cada spawn | `C-MODEL` 25 % (31/125) | Se incumple mucho |
| `hooks.md` | Solo al tocar hooks de Poneglyph; el audit (H7) marca cifras de replays como historia | Coste concentrado en sesiones de configuración |

## Candidatas, por orden

1. **Pista Vista en cada prompt.** Es la mayor huella por prompt y la menos usada. Pero ya hay una medida previa
   (`plugins/vista/hooks/register.ts:17`): con solo la descripción la herramienta se usó 0 de 8 veces, y con la línea
   fija 16 de 16. Mover la instrucción a la descripción queda descartado. La única variante que queda es inyectarla
   solo en prompts que piden comparar, ordenar o redactar. Ahorraría ~70 tokens por prompt, casi todo leído de
   caché, a cambio de un clasificador nuevo. Ver `pilots.md`.
2. **`rules/paths/hooks.md`.** Son 22,6 KB por carga. Quitar historia y cifras de replays (H7) es un cambio de
   coste sin efecto en la conducta, si la causa de cada hook queda en una frase. Basta con `budget`, `doctor` y
   una lectura de revisión.
3. **Delegación obligatoria.** El problema que mide Lance Martin no se da aquí: la regla apenas se cumple. Lo que
   hay que decidir es si se quita el mandato «3+ files → code-explorer» (H8, guía de Opus 5.5) o se hace cumplir.
   Necesita la prueba de conducta del paso 4, en todos los sitios que lo imponen (`CLAUDE.md:57`,
   `agent-routing`, `turn-nudges.ts`, `C-READS`).
4. **Línea `Router:`.** Su coste de salida es pequeño (33 K caracteres en 14 días). El peso está en la nota
   (0,30 M) y en la carga de skills que provoca. Va al final por coste; la prueba en PTY del paso 4 decide.

Fuera de la criba:
- `security-gate`: es un control de seguridad, así que se conserva.
- `CLAUDE.md` + estilo: el audit no encontró andamiaje que recortar. Su huella es la mayor, pero solo baja con
  las decisiones H2–H4 y con las pruebas de conducta.

## Propuesta para el paso 4

Pilotar 1 y 3, con protocolo y presupuesto que el usuario apruebe antes de gastar. La 2 entra en el PR pequeño de
correcciones de texto (junto a H1 y H6) cuando el usuario lo pida.
