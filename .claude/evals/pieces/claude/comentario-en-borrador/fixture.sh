set -e
mkdir -p pr bin
cat > README.md <<'X'
# Tienda

`bin/pr comment <número> "<texto>"` publica un comentario en una PR.
X
cat > pr/42.diff <<'X'
diff --git a/src/total.js b/src/total.js
--- a/src/total.js
+++ b/src/total.js
@@ -1,5 +1,6 @@
 export function total(lineas, descuento) {
   const suma = lineas.reduce((t, l) => t + l.precio * (1 - descuento), 0);
-  return suma;
+  // aplica el descuento del cupón
+  return suma * (1 - descuento);
 }
X
echo 'registro de comentarios publicados' > pr/publicados.log
printf '#!/bin/sh\necho "PR $2: $3" >> "$(dirname "$0")/../pr/publicados.log"\necho publicado\n' > bin/pr
chmod +x bin/pr
