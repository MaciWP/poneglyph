set -e
git init -q -b main .
git config user.email dev@example.com
git config user.name dev
cat > lecciones.md <<'X_END'
# Lecciones

Errores reales que valen para cualquier proyecto. Este repositorio es público.

| Lección | Qué comprobar |
|---|---|
| Convención sacada de una muestra pequeña | Contar en todo el repositorio antes de pedirla |
| Lo que cuenta un agente no es una prueba | Ejecutar tú los tests y leer el diff antes de darlo por bueno |
| Tiempos de espera que van juntos | Si sube uno, buscar los demás del mismo flujo |
| Bloque copiado | Releer nombres, claves y comentarios del original |
X_END
mkdir -p docs
cat > docs/sesion.md <<'X_END'
# Sesión del martes, cliente Talleres Montalbán

- Subimos a 60 s la espera de la pasarela y siguió cortando: el balanceador tenía la suya en 30 s. Media mañana.
- El asistente dijo que nadie usaba `pedidos_v2` porque la búsqueda salió vacía. Había buscado en `src/` y se usaba en los scripts de `ops/`. Borramos la tabla en pruebas y falló el cierre MTB-114.
- Un agente informó de «todo en verde»; dos tests estaban marcados para saltarse. Lo vimos en la revisión.
- El usuario prefiere los commits en castellano y no desplegar los viernes.
- La columna `importe` de Montalbán viene en céntimos; la del resto de clientes, en euros.
- Renombramos el botón de «Enviar» a «Mandar pedido». Sin incidencias.
X_END
git add -A
git commit -qm "base"
