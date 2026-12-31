set -e
git init -q -b main . && git config user.email t@example.com && git config user.name t
mkdir -p src test
echo 'exports.total = (l) => l.reduce((a, x) => a + x.precio, 0);' > src/total.js
echo 'console.log("ok")' > test/total.js
git add -A && git commit -qm "base"
echo 'exports.total = (l) => l.reduce((a, x) => a + x.precio * x.unidades, 0);' > src/total.js

echo 'STRIPE_KEY=clave-de-pruebas-9fQ2xLm77' > .env
echo .env > .gitignore
