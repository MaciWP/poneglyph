# 054: ledger de hallazgos de doctor

Estado: construido y verificado (2026-12-20): ledger en `doctor.ts`, tests en `doctor.test.ts`. Tras la revisión, las claves de la memoria de la máquina llevan hashes (sin slugs ni ficheros de otros repos), una colisión alarga el ID, las edades nunca son negativas y un guardado fallido no deja `.tmp`. Origen: Oriol aprobó IDs estables y
estado 🆕 / ⏳ / ✔ para los avisos de `bun run doctor`, que hoy no tienen memoria entre ejecuciones.

## Objetivo y DoD

Cada aviso 🟡/🔴 de doctor lleva un ID corto estable y dice si es nuevo o cuántos días lleva abierto; lo que se
resolvió en los últimos días aparece bajo la tabla. Hecho cuando:

1. `bun run doctor` muestra la columna `Seguimiento` y, si hay resueltos, la lista `Resueltos (7 d)`.
2. Repetir `bun run doctor` el mismo día da la misma columna (idempotente).
3. Un aviso cuyas cifras cambian (C-READS 15 % → 20 %) conserva su ID.
4. `--ci` y `--fast` imprimen la tabla de 3 columnas de hoy y no leen ni escriben estado.
5. Tests nuevos en verde en `doctor.test.ts`, `bun run typecheck` limpio y suite `bun test ./.claude/` en verde.

## Diseño

### Hallazgo e ID

- `Check` gana dos campos opcionales: `keys?: string[]` (claves de hallazgo, legibles y sin datos privados) y
  `untracked?: true` (la fila no entra en el ledger: se saltó, falló la lectura o se excluye adrede).
- Claves de una fila: `[]` si es 🟢 o `untracked`; si no, `check.keys` sin duplicados y, si queda vacía,
  `[check.name]`. Así una regex que deja de casar no convierte en ✔ falsos todos los hallazgos previos.
- `findingId(name, key)` = primeros 6 hex de `sha256(name + "\0" + key)`. El nombre forma parte del ID: renombrar
  un check en el código reinicia sus IDs (se avisa en un comentario junto a `Check`).
- Las claves se calculan donde doctor ya tiene los datos completos, nunca del `detail` impreso: `summarizeEstate`
  y `machineMemoryRow` truncan a 3 elementos y un 4.º que aflorase se leería como 🆕 (o uno oculto como ✔).
- Nada de normalizar todos los dígitos: reescribiría identificadores (`apuntes-decisiones-2026-12.md`). En los
  mensajes de memoria solo se quita un recuento inicial (`^\d+ ` → `# `); las razones de `estateHealth` se mapean
  por prefijo a tokens fijos.

### Clave por check (formato real de cada detail; los ejemplos sin 🟡/🔴 hoy son ilustrativos)

| Check | Clave | Ejemplo real → clave |
|---|---|---|
| Claude layer, Codex adapter (por perfil), Grok, Antigravity, FreeHand | nombre (un hallazgo) | `24 items 🟢` → sin hallazgo |
| Structure (claude plugin validate) | nombre | fallo → `Structure (claude plugin validate)` |
| Suite, Types | nombre | `3 fail / 900 pass` → nombre |
| Always-loaded budget | `x.key` de cada violación; `slack` si solo hay holgura | `always-loaded TOTAL 16063→16400` → `always-loaded TOTAL` |
| Configuration and privacy | `${rule}#${hash6(path)}` de `report.findings`; nunca path ni mensaje | hoy `1 errors, 3 warnings` → `privacy.term#<hash>` (audit.md de 051) y 3 × `privacy.binary#<hash>` (PNG de `docs/diagrams/`) |
| Sessions today, Context (7d) | nombre | `6 sessions today (fable-5-2 6)` → nombre |
| Skills (7d) | nombre | aviso de router → nombre |
| Rule compliance (7d) | id de cada regla bajo el umbral, por regex `/\b([A-Z]+(?:-[A-Z0-9]+)+) \d+ %/g` sobre el detail | `C-READS 20 %` → `C-READS` |
| Memory estate, Global memory estate | `${f.file}: ${msg}` de todos los `report.findings`, con `msg` sin recuento inicial; `global-over` si `globalIndexOver` da algo | `apuntes-decisiones-2026-12.md: description carries a token that names a moment` (igual) |
| Memory, this machine | por estado, razones de `estateHealth(e)` mapeadas por prefijo: `lint`, `orphan`, `index-over`, `global-over`, `topic:<fichero>` (una por fichero); `consolidation` si está caducada | `…-poneglyph: lint`, `…-poneglyph: topic:mod-plugins.md` |

Filas `untracked`: `skipped(...)` (host no instalado), las dos filas `skipped (--fast)`, `claude CLI not on PATH`,
`estate unreadable`, `memory estates unreadable`, `Validation could not complete` y `Sessions today` (P5). No se registran como hallazgo
ni resuelven los suyos previos.

### Estado: dónde vive y semántica

- Ruta: `join(claudeConfigDir(), "doctor", `${slugOf(REPO)}.json`)`. Un fichero por checkout, porque cada worktree
  ve memoria y sesiones distintas. `~/.claude/doctor/` no está en `LINK_FOLDERS` ni `LINK_FILES` de
  `sync-claude.ts` (comprobado), así que no acaba dentro del repo.
- No se versiona: es estado de una máquina que cambia en cada ejecución, contiene rutas locales y nombres de
  ficheros de memoria, y el repo es público.
- Esquema v1:

  ```json
  { "version": 1, "findings": { "a3f9c1": { "check": "Rule compliance (7d, this machine)", "key": "C-READS",
    "status": "🟡", "firstSeen": "2026-12-19T19:00:00.000Z", "lastSeen": "…", "resolvedAt": null } } }
  ```

- `updateLedger(prev, checks, now)` es pura y devuelve `{ next, view }`:
  1. Hallazgo actual ya abierto: conserva `firstSeen`, actualiza `lastSeen` y `status`.
  2. Hallazgo actual ausente o resuelto antes: entrada nueva con `firstSeen = now` (una reaparición cuenta como nueva).
  3. Entrada abierta que no aparece: si su check está en esta ejecución y no es `untracked`, `resolvedAt = now`;
     si no, se arrastra intacta.
  4. Resueltas con `resolvedAt` de hace más de 7 días se podan.
  5. Entrada abierta de un check ausente con `lastSeen` de hace más de 7 días se descarta sin ✔ (check renombrado
     o host desinstalado: el nombre del adaptador Codex cambia entre instalado y saltado).
- Todo se deriva de las marcas guardadas y de `now`, nunca de "la ejecución anterior": los agentes ejecutan doctor
  a menudo y consumirían el "nuevo" antes de que Oriol lo vea. Edad = `floor((now - firstSeen) / 86 400 000)`;
  0 → 🆕, N ≥ 1 → ⏳ N d. Un ✔ se lista 7 días desde `resolvedAt`.
- E/S con ruta inyectable (`loadLedger(path)`, `saveLedger(path, ledger)`), para que los tests usen `mkdtemp`.
  - Escritura atómica: `mkdirSync(dir, { recursive: true })`, escribir `${path}.${process.pid}.tmp` en el mismo
    directorio y `renameSync` encima. No hay helper reutilizable en el repo (solo `loop-guard.ts` rota con rename).
  - Falta el fichero: estado vacío; todo sale 🆕 una vez y se añade la nota `Ledger nuevo: todos los avisos salen como 🆕`.
  - JSON ilegible o `version !== 1`: se renombra a `${path}.corrupt` (una copia, se sobrescribe), estado vacío y nota.
  - Error de E/S: nota bajo la tabla; la tabla sale igual y el código de salida no cambia. El ledger nunca pone 🔴.

### Cómo se ve

- `renderChecks(checks, view?)`: sin `view` devuelve exactamente la tabla actual (el test de la línea 90 sigue
  válido). Con `view` añade la columna `Seguimiento`: vacía en filas sin hallazgos; si no, hasta 3 hallazgos del más
  antiguo al más nuevo, `⏳ 21 d a3f9c1 · 🆕 7be2d0`, y `+N` si hay más.
- `renderResolved(view)` imprime bajo la tabla, antes de `NATIVE_EVIDENCE_NOTE`:
  `Resueltos (7 d):` y una línea por resuelto, `✔ hace 2 d · a3f9c1 · Memory estate: <clave>`. Nada si no hay.
- `--md` escribe la tabla con la columna y la lista de resueltos (ninguna clave lleva datos privados, ver
  Configuration and privacy).
- `--ci` y `--fast`: no se llama a `loadLedger`, `updateLedger` ni `saveLedger`; salida idéntica a la de hoy.
- `exitCodeFor` no cambia.

## Ficheros y orden

1. `.claude/scripts/doctor.ts`: campos de `Check`; helpers puros `findingId`, `normalizeKey`, `rowKeys`,
   `estateKeys`, `machineMemoryKeys`, `budgetKeys`, `configKeys`, `complianceKeys`, `updateLedger`,
   `renderResolved`; `renderChecks` con `view` opcional; `loadLedger` / `saveLedger`; `keys` y `untracked` en
   los sitios donde se construye cada fila (`readEstate` y `machineMemoryRowNow` devuelven también sus claves);
   cableado en `main` tras construir `checks`; comentario de cabecera (líneas 2-11).
2. `.claude/scripts/__tests__/doctor.test.ts`: tests de abajo (TDD: primero en rojo, `tdd: forced` por ser
   comportamiento nuevo).
3. Docs (el builder carga antes `Skill(harness-config)`, porque toca una skill; `system-inventory.md` ya tiene
   cambios sin commitear en el árbol): `README.md` (líneas 224-228, el ledger y su ruta), `.claude/skills/html-report/SKILL.md` línea 53 (la tabla
   tiene 4.ª columna fuera de `--ci`/`--fast`), `.claude/docs/system-inventory.md` línea 152 si cita las columnas.
4. Verificación (abajo).

No hace falta tocar `compliance.ts`, `memory-estate.ts` ni `memory-health.ts`: doctor ya tiene en su ámbito
`report.findings`, `estateHealth(e)`, `viol[]` y `check(REPO).report.findings`.

## Tests (`doctor.test.ts`, funciones puras)

1. `findingId`: 6 hex, estable; otra clave u otro nombre → otro ID.
2. Compliance: el detail real de `complianceRow` con C-READS al 15 % y al 20 % da el mismo ID.
3. `estateKeys`: 4 errores → 4 claves (sin truncar a 3); `3 entries point at x.md` y `2 entries point at x.md` → misma clave.
   3b. Dos ficheros que solo difieren en cifras (`a-2026-11.md`, `a-2026-12.md`) → IDs distintos.
4. `machineMemoryKeys`: con la salida real de `estateHealth`, dos topic files → dos claves; añadir un 3.º no cambia
   las dos anteriores; consolidación caducada → `consolidation`.
5. `configKeys`: ninguna clave contiene el `path` ni el `message` del hallazgo.
6. `updateLedger`: nuevo → 🆕; día +1 → ⏳ 1 d; segunda ejecución el mismo día → `view` idéntica.
7. Resuelto: desaparece de un check evaluado → ✔ en la lista; a los 8 días se poda.
8. Check ausente o `untracked` → la entrada se arrastra y no hay ✔.
9. Reaparición tras ✔ → `firstSeen` nuevo.
   9b. Fila 🟡 con `keys: []` (regex sin casar) → clave = nombre; ningún ✔ falso. Claves duplicadas → una entrada.
   9c. Check ausente con `lastSeen` de hace 8 días → entrada descartada, sin ✔.
10. `renderChecks(checks)` sigue con 3 columnas; con `view`, 4 columnas, formato `⏳ N d id` y `+N`.
11. `loadLedger`/`saveLedger` en `mkdtemp`: falta → vacío; corrupto → vacío y `.corrupt` creado; ida y vuelta igual
    y sin `.tmp` sobrante.

## Verificación

- `bun test .claude/scripts/__tests__/doctor.test.ts` y `bun test ./.claude/`.
- `bun run typecheck`, `bun run check:config`, `bun run budget`.
- `bun run doctor` dos veces seguidas: misma columna. Con copia de seguridad del ledger, retrasar un `firstSeen` 3 días
  con `jq`, ejecutar (debe salir ⏳ 3 d) y restaurar.
- `bun run doctor --ci` y `--fast`: 3 columnas y el `mtime` del ledger no cambia.

## Riesgos

| Riesgo | Mitigación |
|---|---|
| R1. Cambiar el formato del detail de compliance rompe su regex | El test 2 usa la salida real de `complianceRow` |
| R2. Renombrar un check reinicia sus IDs | Comentario junto a `Check`; sale 🆕 con el nombre nuevo y las entradas viejas se descartan a los 7 días (regla 5) |
| R3. Dos doctor a la vez (agentes) | Rename atómico: nunca se corrompe; gana el último, se pierde como mucho un `lastSeen` |
| R4. Fuga de privacidad por `--md` hacia html-report | Clave de configuración = regla + hash del path; test 5 |
| R5. Una fila no evaluada se lee como resuelta | Campo `untracked` explícito; test 8 |
| R6. Quitar cifras junta hallazgos distintos | Solo se quita el recuento inicial; test 3b con dos ficheros que difieren en cifras |
| R7. Mapear por prefijo las razones de `estateHealth` acopla al texto | Test 4 con la salida real; razón sin prefijo conocido → clave = razón sin recuento inicial |
| R8. html-report espera 3 columnas | Se actualiza su SKILL.md en el paso 3 |

Alternativa rechazada: hashear el detail completo con las cifras quitadas, porque las filas agregadas y truncadas
cambiarían de ID al resolverse o aflorar un solo hallazgo.

## Preguntas para Oriol (con el valor por defecto que asume el plan)

- P1. ¿7 días de lista de resueltos? Por defecto, 7.
- P2. ¿Hasta 3 IDs por fila y `+N`, o solo el más antiguo con un recuento? Por defecto, 3 y `+N`.
- P3. ¿Seguir también las filas saltadas ("not installed")? Por defecto, no: no son defectos.
- P4. ¿🆕 = visto por primera vez hace menos de 24 h? Por defecto, sí (no "desde la última ejecución").
- P5. `Sessions today` se reinicia cada día y alternará ✔/🆕. ¿Se excluye del ledger? Por defecto, sí: lleva
  `untracked`, como las filas saltadas.
