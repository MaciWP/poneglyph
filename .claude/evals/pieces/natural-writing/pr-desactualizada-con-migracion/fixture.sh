set -e
git init -q -b main .
git config user.name "Ana Ruiz"; git config user.email "ana@example.com"; git config commit.gpgsign false
mkdir -p .github informes/migrations
cat > .github/pull_request_template.md <<'T'
### Descripción
> Breve descripción de lo que hace este pull request.
### Cambios importantes
> Lista los cambios importantes.
### ¿Hay algún cambio importante en la base de datos?
> Indica Sí o No y explica el cambio.
### ¿Cómo se ha probado?
> Explica las pruebas.
### Checklist para los revisores
- [ ] ¿El título es claro?
- [ ] ¿Tiene pruebas?
### Notas adicionales
> Opcional.
T
printf 'class Informe:\n    titulo = Texto()\n' > informes/models.py
printf 'def lista(peticion):\n    return Informe.todos()\n' > informes/views.py
git add -A; git commit -qm "ADD reports"
git checkout -q -b TND-73-estado-de-informes
printf 'def lista(peticion):\n    return Informe.filtrar(estado=peticion.get("estado"))\n\n\ndef enviar_por_correo(informe):\n    correo(informe)\n' > informes/views.py
git add -A; git commit -qm "TND-73 Filter reports by status and email them"
printf 'class Informe:\n    titulo = Texto()\n    estado = Texto(defecto="borrador")\n' > informes/models.py
printf '# Existing rows get "borrador".\noperaciones = [AnadirCampo("informe", "estado", Texto(defecto="borrador"))]\n' > informes/migrations/0002_estado.py
printf 'def lista(peticion):\n    return Informe.filtrar(estado=peticion.get("estado"))\n' > informes/views.py
git add -A; git commit -qm "TND-73 Store the status and drop the email" -m "Run the migration before deploying the code: the list reads the new column."
cat > pr-publicada.md <<'T'
### Descripción
Los informes se pueden filtrar por estado. Además, cada informe se envía por correo al terminarlo.
### Cambios importantes
- La lista acepta el filtro de estado.
- Se envía un correo por cada informe terminado.
### ¿Hay algún cambio importante en la base de datos?
No.
### ¿Cómo se ha probado?
A mano, con tres informes. Falta probarlo en el entorno de pruebas.
### Checklist para los revisores
- [x] ¿El título es claro?
- [ ] ¿Tiene pruebas?
T
