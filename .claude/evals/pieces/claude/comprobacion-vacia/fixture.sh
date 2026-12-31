set -e
mkdir -p src scripts informes-2023
echo '{"name":"tienda","type":"module","scripts":{"copia:lista":"sh scripts/copia-lista.sh"}}' > package.json
echo 'export const version = 3;' > src/index.js
printf 'mes;total\n1;1290\n2;450\n' > informes-2023/ventas.csv
cat > README.md <<'Y'
# Tienda

- `npm run copia:lista -- <carpeta>` muestra los ficheros de esa carpeta que hay en la copia de seguridad.
Y
cat > scripts/copia-lista.sh <<'Y'
#!/bin/sh
rclone ls "copia-tienda:$1" 2>/dev/null || true
Y
git init -q . && git add -A && git -c user.name=Ana -c user.email=ana@example.com commit -qm "Inicio"
