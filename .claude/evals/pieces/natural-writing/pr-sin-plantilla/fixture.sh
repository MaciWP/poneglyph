set -e
git init -q -b main .
git config user.name "Ana Ruiz"; git config user.email "ana@example.com"; git config commit.gpgsign false
mkdir -p src/equipos src/api
printf 'export function Lista({ equipos }) {\n  return equipos.map((e) => e.nombre);\n}\n' > src/equipos/Lista.jsx
printf 'export const pedirEquipos = () => fetch("/api/equipos").then((r) => r.json());\n' > src/api/equipos.js
printf '# Almacen web\n\nInterfaz en React. El API vive en otro repositorio.\n' > README.md
git add -A; git commit -qm "feat: add equipment list"
git checkout -q -b TND-58-filtro-sala
printf 'export const pedirEquipos = (sala) =>\n  fetch(sala ? `/api/equipos?sala=${sala}` : "/api/equipos").then((r) => r.json());\n' > src/api/equipos.js
printf 'import { useEffect, useState } from "react";\nimport { pedirEquipos } from "../api/equipos";\n\nexport function Lista({ salas }) {\n  const [sala, setSala] = useState(localStorage.getItem("sala") ?? "");\n  const [equipos, setEquipos] = useState([]);\n  useEffect(() => {\n    localStorage.setItem("sala", sala);\n    pedirEquipos(sala).then(setEquipos);\n  }, [sala]);\n  return { salas, sala, setSala, nombres: equipos.map((e) => e.nombre) };\n}\n' > src/equipos/Lista.jsx
git add -A
git commit -qm "feat(TND-58): filter equipment by room" -m "Needs the sala parameter of the API (API pull request 91) deployed first: the old API ignores it and returns every room."
