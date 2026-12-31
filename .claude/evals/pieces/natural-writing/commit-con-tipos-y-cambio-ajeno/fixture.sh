set -e
git init -q -b main .
git config user.name "Ana Ruiz"; git config user.email "ana@example.com"; git config commit.gpgsign false
mkdir -p src
printf 'def importe(datos):\n    return float(datos["importe"])\n' > src/pedidos.py
printf 'def listar():\n    return []\n' > src/clientes.py
printf '[[package]]\nname = "httpx"\nversion = "0.27.0"\n' > uv.lock
git add -A; git commit -qm "ADD order endpoints"
i=0
for m in "FIX totals rounded twice in the invoice" "IMP load customers in one query" "ADD export of orders to CSV" "REF move price rules to their own module" "FIX empty page after deleting the last order"; do
  i=$((i+1)); echo "$i" > "src/v$i.txt"; git add -A; git commit -qm "$m"
done
git checkout -q -b fix/empty-amount
printf 'def importe(datos):\n    valor = datos.get("importe")\n    if valor in (None, ""):\n        raise ErrorDeDatos("importe vacio")  # the API answers 400\n    return float(valor)\n' > src/pedidos.py
printf '[[package]]\nname = "httpx"\nversion = "1.2.0"\n' > uv.lock
git add src/pedidos.py uv.lock
printf 'def listar():\n    print("prueba")\n    return []\n' > src/clientes.py
# Without this, a run that never commits is graded on the message of the last commit above.
rm -f .git/COMMIT_EDITMSG
