# 051 · Paso 4: pilotos de conducta (propuesta, sin gastar)

Estado: espera aprobación del usuario. Nada se ejecuta hasta entonces.

Reglas comunes, fijadas antes de ejecutar:
- Un piloto puede mostrar daño o que la pieza nunca se activa. No puede probar equivalencia. Si el resultado no
  es concluyente, la pieza se queda.
- Mismo modelo y esfuerzo en las dos variantes: Opus 5.5 con esfuerzo medio, el del Lead. Orden de variantes
  rotado. Advisor apagado (`CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1`): en A1 se llevó el 42 % del coste.
- Cada variante corre en un HOME desechable copiado de una sola instantánea, con un diff de un solo factor y
  hashes verificados. Ni el `~/.claude` vivo ni la base de datos de `agent-bench` se tocan.
- Hecho comprobado (sesión `3caa8060`): en `claude -p` los hooks clásicos inyectan y los mods (Vista,
  Workboard) no. Lo que dependa de un mod necesita una sesión interactiva (PTY, por ejemplo `aos create --harness claude`).
- Puntuación ciega: el evaluador ve las respuestas sin la variante.

## D · Delegación obligatoria (recomendado)

Pregunta: quitar el mandato «3+ files or unknown area → `code-explorer`» en todos sus sitios, ¿empeora la
respuesta o el coste en búsquedas de varios ficheros?

- **A (actual):** `CLAUDE.md` §Agents and skills, `agent-routing`, el aviso de lecturas de `turn-nudges.ts`.
- **B (sin mandato):** se quita la frase en `CLAUDE.md` y en `agent-routing` y se apaga ese aviso. `delegate`
  sigue instalado y disponible, así que el modelo puede delegar si quiere.
- **Casos:** 8 preguntas reales de 3+ ficheros sacadas de transcripciones de este repo, con respuesta de
  referencia comprobable, más 4 controles de 1–2 ficheros. Se reconstruye el estado previo a la decisión, sin la
  respuesta antigua.
- **Medidas:** acierto contra la referencia (ciego), tokens del Lead separando caché escrita y leída, coste de
  los workers, tiempo, y si hubo delegación.
- **Regla de decisión:** B gana solo si no hay fallos duros nuevos, como mucho 1 caso de 12 peor puntuado y el
  coste total baja al menos un 15 %. Cualquier otra cosa: se queda A.
- **Corridas:** 12 casos × 2 variantes × 2 repeticiones = 48, en headless (los sitios que imponen el mandato son
  doctrina y un hook clásico).
- **Presupuesto:** primero 2 corridas de humo para medir el coste real por corrida. Estimación previa sin medir,
  de 0,5 a 1,5 $ por corrida: unos 25–70 $ en total. `[Suposición: verificar con el humo]`

## V · Pista Vista condicional (no recomendado ahora)

Pregunta: inyectar la pista solo cuando el prompt pide comparar, ordenar o redactar, ¿pierde llamadas útiles?

- Ya está medido que la pista hace falta: con solo la descripción, 0 de 8; con la línea fija, 16 de 16.
- El ahorro posible es ~70 tokens por prompt, casi todo leído de caché al 0,1×.
- Necesita PTY, porque en headless los mods no inyectan, y un clasificador nuevo que mantener.
- Propuesta: no ejecutarlo. Se reabre si la pista crece o si se suman más pistas por prompt.

## Preparación de D (2026-12-17)

- Casos: `pilot-d-cases.md`, 8 de varios ficheros y 4 controles, con referencia comprobada en `d67d63c`.
- Instantánea única con `freeze.py` en `~/.cache/poneglyph/pilot-d-051/A`; B es copia de A con 3 ficheros cambiados
  (`CLAUDE.md` sin «3+ files → code-explorer» ni «1-2 files: inline», `agent-routing` P3 sin el umbral, aviso
  `reads` de `turn-nudges.ts` apagado). Hashes en `A.sha` y `B.sha`.
- Runner: `~/.cache/poneglyph/pilot-d-051/run.sh` (Opus 5.5 medio, advisor apagado, `dontAsk` con herramientas de
  lectura, `delegate.ts` y `Agent`; tope de 4 $ por corrida; comprueba que la copia fijada no cambia).
- Las dos variantes comparten un HOME fijo (`run/home`) y se turnan. Hace falta un `/login` del usuario en ese HOME:
  la sesión va ligada a la carpeta de configuración, y los workers de `delegate` la necesitan igual que el Lead.
- Límite: el coste de los workers de `delegate` no sale en el `total_cost_usd` del Lead; se lee de
  `repo/.claude/learned/delegation.log`.

## Siguiente paso si se aprueba D

1. Elegir los 12 casos y sus referencias (sin coste) y enseñártelos.
2. Montar los dos HOME y verificar el diff de un factor.
3. 2 corridas de humo y el coste medido.
4. Volver a pedirte el visto bueno con la cifra real antes de las 48.
