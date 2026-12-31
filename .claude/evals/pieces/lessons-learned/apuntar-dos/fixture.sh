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
git add -A
git commit -qm "base"
