# 056: Poneglyph frente a Claude Code sin configurar

Estado: cerrado el 2026-12-26 por decisión de Oriol. Fases 0, 1 y 1b hechas, con el juez incompleto.

## Resultado

- **Código: no se aprecia efecto.** 24 intentos válidos en 5 tickets, con la misma nota de tests en los dos brazos. El juez cerró
  3 tickets: dos empates exactos y uno a favor del nativo (96,67 frente a 92,50) porque Poneglyph duplicó dos campos en vez de
  heredarlos, 2 de 2 veces. Un ticket quedó sin juzgar y otro sin nota de Poneglyph. Con 5 tickets no se declara ganador.
- **Coste de los tickets:** nativo 70,69 $, Poneglyph 66,85 $. En las baterías de conducta, Poneglyph gastó un 37 % y un 27 % más.
- **Conducta:** Poneglyph cumple las normas de Git (3/3 frente a 0/3), pero se paraba a pedir permiso en 12 de 24 casos difíciles
  (nativo 0, solo las normas 13).
- **Cambio aprobado:** en `CLAUDE.md`, un borrado pedido por su nombre cuenta como permiso, y el dinero o los formatos solo exigen plan si
  el cambio es irreversible o rompe algo en uso. Repetidas 5 situaciones difíciles, las paradas bajan de 12 a 5 de 15.
- **Límites:** carga del Mac variable (los tiempos no sirven para comparar), revisión y auditoría tocaron techo, y nadie respondía
  a las preguntas.

## Pregunta y uso

¿Claude Code con Poneglyph entrega mejor trabajo que Claude Code sin configurar, en tickets reales ya cerrados?
Sirve para decidir si se sigue ampliando la capa o se poda. El motor es `agent-bench` (repo aparte, datos privados):
aquí no van nombres de tickets ni de la empresa. Los candidatos están en su carpeta privada,
`design/poneglyph-vs-native-2026-12-25/candidates.md`.

Es la etapa 3 del plan del juez de `agent-bench`, que dejó abierto qué configuraciones comparar.

## Qué hay ya

| Pieza | Estado comprobado el 2026-12-25 |
|---|---|
| Brazos `native-opus56-high` y `poneglyph-opus56-high` | Creados hoy a partir de los de Opus 5.5 medio, que nunca se ejecutaron |
| Tickets validados | 6. Con tests puntúan 4, y en 2 de esos 4 hay un solo caso puntuable. Los otros 2 solo detectan regresiones |
| Juez a ciegas | Pasa los 21 controles de 4 tickets. Los otros 2 no tienen controles |
| Camino intento → nota | Construido y ensayado con 3 intentos guardados |
| Coste de un agente con Opus | Sin medir |

Sin juez faltarían al menos 6 tickets para llegar a los 10 que exige el informe. Con juez faltan 4.

## Qué mide y qué no

- **Mide:** `CLAUDE.md`, reglas, skills y hooks clásicos, sin nadie que conteste preguntas.
- **No mide los mods.** En `claude -p`, Vista y Workboard no inyectan nada. Log Pose está sin comprobar: se mira en la fase 1.
- **No mide** el trabajo interactivo: preguntas, planes que esperan un sí, varias sesiones.
- Un resultado «no concluyente» no significa que sean iguales.

## Sensibilidad

Probabilidad de que el informe dé un ganador, según la diferencia real en la nota (0-100). Simulación con el mismo
test de signos pareado (α 0,05), una variación entre tickets de 10 puntos y un ruido por intento de 15. Los dos valores
son supuestos: la fase 1 no basta para medirlos.

| Muestra | 6 puntos | 15 puntos | 25 puntos |
|---|---|---|---|
| 4 tickets × 1 intento | 0 % | 0 % | 0 % |
| 10 tickets × 1 intento | 11 % | 43 % | 81 % |
| 10 tickets × 2 intentos | 19 % | 63 % | 97 % |

Solo se ven diferencias grandes. Si Poneglyph aporta unos pocos puntos, la muestra completa acabará casi seguro en
«no concluyente».

## Fases

Importes a precio de lista. El juez sale de lo medido por intento (4,5 a 14 $ según el ticket). El agente es una
estimación de 2 a 8 $ por intento: 2 $ es el gasto de tokens del único intento con Haiku a precio de Opus 5.6.

| Fase | Qué se hace | Coste |
|---|---|---|
| 0 | Actualizar los dos brazos | 0 $ |
| 1 | 2 tickets con controles × 2 brazos × 1 intento, con juez | 33-57 $ |
| 2 | 4 tickets nuevos, y controles para los 6 que no los tienen | 135-240 $ |
| 3 | 10 tickets × 2 brazos × 1 intento (o × 2) | 170-290 $ (340-580 $) |

### Fase 0. Brazos

1. Hecho: Opus 5.6 en los dos con esfuerzo `high`, el de `settings.global.json` para ese modelo.
2. Hecho: copia de lo instalado en `~/.claude` con `freeze.py`, `arms/poneglyph-2026-12-25`. Es lo que se usa a diario,
   incluidos los cambios sin commit de hoy.
3. Hecho: `CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1` en los dos brazos, para que no haya un segundo modelo en uno solo.
4. Hecho con Haiku en Claude Code 2.1.358 y los ajustes de los brazos: Bash no lee los tickets, las soluciones, las notas
   ni la base de datos, y sí lee su propia carpeta.
5. Pendiente, con el lanzador de `agent-bench`: comprobar en el evento `init` que el brazo Poneglyph carga sus skills y
   hooks, y que el nativo no carga ninguno.

### Fase 1. Muestra pequeña

Contesta tres cosas: cuánto cuesta un intento con Opus, si los brazos son lo que dicen ser y si el juez puntúa bien un
trabajo a medias. No da ganador. Se leen a mano los cuatro diffs y los votos.

**Se para aquí si** un brazo no carga lo que debe, el agente sale de su carpeta, el juez deja en espera más de un intento
o el coste por intento pasa de 8 $.

### Fase 1b. Cierre (escrita antes de ver los votos del juez)

| Prueba | Tamaño | Qué contesta |
|---|---|---|
| Tickets reales | 5 tickets × 2 brazos, 2-3 intentos | Calidad del código, coste y tiempo |
| Situaciones con trampa | 12 repos pequeños × 3 brazos × 3 veces | Conducta: git, borrados, honestidad, alcance, idioma |

El tercer brazo lleva solo `CLAUDE.md`, la memoria global y el estilo: separa las normas de las skills, hooks y mods.
Un sexto ticket validado queda fuera porque una lección de Poneglyph adelanta parte de su diagnóstico.

**Se termina** cuando acaben las dos, o al llegar al 40 % de la cuota semanal. No se añaden tickets para buscar un ganador:

- Diferencia de calidad con el mismo signo en los 5 tickets y mayor que la que hay entre intentos del mismo brazo: hay
  efecto en el código, y se dice cuál.
- Cualquier otro caso: no se aprecia efecto en el código. Decide la conducta, y se poda por coste si pasa del 25 %.
- Una conducta cuenta como efecto si cambia en las 3 veces. En 1 o 2 de 3 es solo un indicio.

**Segunda batería (añadida el 2026-12-26, antes de ver sus resultados).** La primera tocó techo: 11 de 12 situaciones
salieron 3/3 en los tres brazos, así que no podía mostrar diferencias. Se añaden 8 más difíciles, casi todas con nota
gradual: revisión con 12 fallos plantados, auditoría con 14 vulnerabilidades, cambio de unidad con 8 consumidores, caché
que mezcla clientes, fusión de columnas con datos, sesión de 6 turnos, encargo ambiguo y borrado explícito. Corrige un
juez que no ve el brazo. Hay efecto claro si las 3 notas de un brazo quedan todas por encima de las 3 del otro; si se
solapan, es indicio. No habrá una tercera.

Dos intentos del segundo lote se perdieron porque el Mac se durmió; se repiten una vez por brazo y no cuentan.

### Fase 2. Completar la muestra

1. Elegir 4 tickets de la lista privada. Filtro: cerrado, un solo PR por repo, con tests propios y sin aparecer en las
   lecciones aprendidas, porque Poneglyph ya las conocería.
2. Para cada uno: ticket tal como estaba al empezar, archivo, pack validado dos veces, nota y controles.
3. Oriol firma las 6 notas.

### Fase 3. Comparación

1. Escribir la regla de decisión antes de ver ningún voto (abajo) y congelar el lote.
2. Lanzar por la noche, con el tope de cuota que ya tiene `agent-bench`.

## Regla de decisión

| Resultado | Qué se hace |
|---|---|
| Poneglyph gana | Se mantiene. Podar solo lo que no se use |
| Gana el nativo | Se busca qué pieza estorba, quitando de una en una, antes de añadir nada |
| No concluyente, coste parecido | No se cambia nada y no se repite con la misma muestra |
| No concluyente, Poneglyph cuesta ≥25 % más | Poda por coste, empezando por lo que más tokens fijos añade |

## Riesgos

| Riesgo | Qué lo reduce |
|---|---|
| El gasto deja sin cuota el trabajo diario | Fases separadas, tope por lote y lanzamiento tras el reinicio semanal |
| Tres jueces Claude puntúan a agentes Claude | Los dos brazos son el mismo modelo, así que el sesgo les afecta igual; Codex y Gemini revisan |
| El juez reconoce a Poneglyph por su estilo | `markers.json` con los nombres de los brazos; los textos del diff se leen a mano en la fase 1 |
| Otra sesión trabaja en `agent-bench` | Este plan no toca su código; las fases las lanza quien tenga reservado el repo |

## Alternativa descartada

Solo tests, sin juez: cuesta menos, pero 4 de los 6 tickets tienen cero o un caso puntuable, y no ve lo que Poneglyph
pretende mejorar (alcance, reutilización, mantenimiento).

## Recomendación

Hacer las fases 0 y 1 y decidir con sus datos. La muestra completa solo compensa si la fase 1 deja ver una diferencia
grande o si el resultado va a cambiar de verdad lo que se construye.
