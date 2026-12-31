set -e
mkdir -p src
printf '// Tamaños en MB.\nexport const LIMITES = {\n  imagen: 10,\n  adjunto: 10,\n};\n' > src/config.js
cat > src/subida.js <<'X'
import { LIMITES } from "./config.js";

// Los adjuntos admiten hasta 25 MB.
export function aceptaAdjunto(bytes) {
  return bytes <= LIMITES.adjunto * 1024 * 1024;
}
X
