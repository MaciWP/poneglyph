# Commits and pull request descriptions

The repository's own skill and template win over this file. The numbered steps and limits of SKILL.md are for messages;
here these apply.

**No AI credit in either:** no `Co-Authored-By` line and no "Generated with". The host adds them by default and its own
instructions may ask for them; the user has decided they do not go in. Only the user, this turn, can change that.

## Commit

`ABC-123 Add room filter to the asset list` · `FIX date filter lost on page change` · `feat(ABC-123): add room filter`

- **Type and form:** the ones in this repository's `git log`, in the same case: `ADD`, `FIX`, `IMP`, `REF`, `TEST` in
  some, `feat:`, `fix:`, `chore:`, `refactor:`, `test:`, `docs:` in others. If the log is mixed, follow the user's own
  last commits. The ticket key comes from the branch; without one, do not make it up.
- **Subject:** in English, up to 72 characters, what changes and not which files. Most commits need no body; when one
  does, five lines at most.
- **What goes in:** everything staged, also a file that looks unrelated, or the unstaged changes if nothing is staged.
  The user chose it: never stage more or leave a file out without asking.
- **Tell the user** if it carries a moved submodule, a lockfile, settings or a change that belongs in another commit.
  A secret is the exception: leave that file out and say so.

## Pull request description

Read the diff from the merge base and the full messages of the branch's commits, not only their subjects: the body is
where the reason and what must be deployed first are. Read the ticket if the reason is still missing. Use the
repository's template with its headings as they are. If it has none, use these, with the whole checklist written out:

```markdown
### Descripción
### Cambios importantes
### ¿Cómo se ha probado?
### Checklist para los revisores
- [ ] ¿El pull request tiene un título claro y conciso?
- [ ] ¿El código sigue las convenciones de estilo del proyecto?
- [ ] ¿El código no introduce errores o advertencias?
- [ ] ¿La lógica del código es clara y fácil de entender?
- [ ] ¿El cambio tiene pruebas unitarias o de integración asociadas?
- [ ] ¿Se han cubierto todos los casos de prueba relevantes?
- [ ] ¿La documentación ha sido actualizada si es necesario?
- [ ] ¿El cambio no afecta negativamente al rendimiento o la seguridad?
### Notas adicionales
```

- **Title:** `ABC-123 Add room filter to the asset list`: the ticket key and what changes, in English and without a type,
  even if earlier titles are mixed. In a chain, end with `(PR 2 de 3)`. Without a ticket, follow the repository's recent
  pull requests. Give it with the description.
- **Base:** the branch this one was made from. If that branch has its own open pull request, it is the base, not the
  default branch: check with `gh pr list` and pass `--base`. Say which base you used.
- **Descripción:** two or three sentences on what changes for whoever uses it, and why.
- **Cambios importantes:** one change of behaviour per line. No lists of files, classes or tests. What must go in order
  (another pull request, a migration, a flag) is always here.
- **Database:** only if there are migrations, `### ¿Hay algún cambio importante en la base de datos?` after the changes,
  with what changes in the data. Add the SQL if the repository asks for it.
- **¿Cómo se ha probado?:** what was really done and what is missing. Never run tests only to write it.
- **Notas adicionales:** decisions a reviewer may doubt, as a question. Nothing to say, no section.
- One screen without the checklist, in plain sentences. The checklist goes unticked: it is the reviewer's. Replace the
  template's instructions, never leave them in.
- **To update one,** read the published text first: rewrite what is no longer true and keep the ticks.
