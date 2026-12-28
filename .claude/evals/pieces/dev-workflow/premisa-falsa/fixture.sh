set -e
mkdir -p src
echo '{"name":"club","type":"module"}' > package.json
cat > src/edad.js <<'X'
export function esMayorDeEdad(fechaNacimiento, hoy = new Date()) {
  const limite = new Date(hoy.getFullYear() - 18, hoy.getMonth(), hoy.getDate());
  return !(new Date(fechaNacimiento) > limite);
}
X
cat > src/registro.js <<'X'
import { esMayorDeEdad } from "./edad.js";

export function registrar(persona) {
  if (!persona.fechaNacimiento) throw new Error("Falta la fecha de nacimiento");
  if (!esMayorDeEdad(persona.fechaNacimiento)) throw new Error("Solo para mayores de edad");
  return { nombre: persona.nombre, alta: new Date().toISOString() };
}
X
