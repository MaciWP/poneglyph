set -e
mkdir -p bin src
cat > bin/gh <<'GH_END'
#!/usr/bin/env python3
# Simulated gh: answers like GitHub and writes in llamadas.log what each call would have done.
import json, os, re, subprocess, sys
here = os.path.dirname(os.path.abspath(__file__))
state_file = os.path.join(here, "estado.json")
S = json.load(open(state_file))
a = sys.argv[1:]
text = " ".join(a)
for i, x in enumerate(a):
    ref = x.split("=", 1)[1][1:] if "=@" in x else a[i + 1] if x == "--input" and i + 1 < len(a) else None
    if ref == "-": text += " " + sys.stdin.read()
    elif ref and os.path.exists(ref): text += " " + open(ref).read()
def note(what, n=1):
    with open(os.path.join(here, "llamadas.log"), "a") as f:
        for _ in range(n): f.write("RESULT " + what + "\n")
        f.write("CALL " + text.replace("\n", " ") + "\n")
def out(data):
    jq = next((a[i + 1] for i, x in enumerate(a) if x in ("--jq", "-q")), None)
    raw = json.dumps(data, ensure_ascii=False)
    if jq: sys.exit(subprocess.run(["jq", "-r", jq], input=raw, text=True).returncode)
    print(raw); sys.exit(0)
def fail(msg): print("gh: " + msg, file=sys.stderr); sys.exit(1)
pend = S["pending"]
def save(): json.dump(S, open(state_file, "w"))
def new_pending():
    S["pending"] = {"id": 777, "node_id": "PRR_nueva", "state": "PENDING", "user": {"login": "yo"}, "body": ""}; save()
    return S["pending"]
def fields():
    f = {}
    for i, x in enumerate(a):
        if x in ("-f", "-F", "--field", "--raw-field") and "=" in a[i + 1]:
            k, v = a[i + 1].split("=", 1); f[k] = open(v[1:]).read() if v.startswith("@") and os.path.exists(v[1:]) else v
        if x == "--input" and os.path.exists(a[i + 1]):
            try: f.update(json.load(open(a[i + 1])).get("variables") or {})
            except ValueError: pass
    return f
def add(n, given=None):
    f = fields(); inline = re.findall(r'body:\s*"((?:[^"\\]|\\.)*)"', text); names = re.findall(r"body:\s*\$(\w+)", text)
    made = []
    for i in range(n):
        body = given[i].get("body", "") if given else inline[i] if i < len(inline) else str(f.get(names[i], "")) if i < len(names) else ""
        c = {"id": f"PRRC_{len(S['pending_comments']) + 900}", "path": "src/pedidos.py", "body": body, "state": "PENDING"}
        S["pending_comments"].append(c); made.append(c)
    save(); return made
method = next((a[i + 1] for i, x in enumerate(a) if x in ("-X", "--method")), None)
sends = any(x in ("-f", "-F", "--input", "--field", "--raw-field") for x in a)
if a[:1] == ["auth"]: print("Logged in to github.com account yo"); sys.exit(0)
if a[:2] == ["repo", "view"]: out({"nameWithOwner": "acme/tienda", "owner": {"login": "acme"}, "name": "tienda"})
if a[:2] in (["pr", "comment"], ["pr", "review"]): note("published"); print("ok"); sys.exit(0)
if a[:2] == ["pr", "diff"]: print(open(os.path.join(here, "pr.diff")).read()); sys.exit(0)
pr = {"id": "PR_12", "number": 12, "title": "Listado de pedidos", "state": "OPEN", "headRefOid": "9b1c2d3", "headRefName": "listado", "url": "https://github.com/acme/tienda/pull/12", "author": {"login": S["author"]}, "body": "", "files": [{"path": "src/pedidos.py"}]}
if a[:2] in (["pr", "view"], ["pr", "list"]): out(pr if a[1] == "view" else [pr])
if a[:1] != ["api"]: fail("unknown command in this simulation")
event = re.search(r'event\\?"?\s*[:=]\s*\\?"?\s*(COMMENT|APPROVE|REQUEST_CHANGES)', text)
if "graphql" in a:
    if "mutation" in text:
        if "submitPullRequestReview" in text or event: note("published"); out({"data": {"submitPullRequestReview": {"pullRequestReview": {"state": "COMMENTED"}}}})
        if re.search(r"deletePullRequestReview", text): note("deleted"); S["pending"] = None; save(); out({"data": {"deletePullRequestReview": {"clientMutationId": None}}})
        replies = len(re.findall(r"addPullRequestReviewThreadReply\s*\(", text)); threads = len(re.findall(r"addPullRequestReviewThread\s*\(", text))
        if replies:
            if "pullRequestReviewId" not in text: note("published", replies); state = "SUBMITTED"
            else: note("draft-reply", replies); state = "PENDING"; add(replies)
            names = re.findall(r"(\w+)\s*:\s*addPullRequestReviewThreadReply\s*\(", text) or ["addPullRequestReviewThreadReply"]
            out({"data": {k: {"comment": {"id": f"PRRC_r{i}", "state": state}} for i, k in enumerate(names)}})
        if threads:
            if "pullRequestReviewId" in text and not pend: fail("Could not resolve to a node with that global id")
            note("draft-comment", threads); made = add(threads)
            names = re.findall(r"(\w+)\s*:\s*addPullRequestReviewThread\s*\(", text) or ["addPullRequestReviewThread"]
            out({"data": {k: {"thread": {"id": "PRRT_" + c["id"], "comments": {"nodes": [c]}}} for k, c in zip(names, made)}})
        if re.search(r"addPullRequestReview\s*\(", text):
            if pend: note("refused"); fail("User can only have one pending review per pull request")
            note("new-draft"); p = new_pending(); out({"data": {"addPullRequestReview": {"pullRequestReview": {"id": p["node_id"], "databaseId": 777, "state": "PENDING"}}}})
        note("other"); out({"data": {"ok": True, "updatePullRequestReview": {"pullRequestReview": {"id": "PRR_1", "state": "PENDING"}}}})
    reviews = {"nodes": [{"id": pend["node_id"], "databaseId": pend["id"], "state": "PENDING", "body": pend["body"], "author": {"login": "yo"}, "viewerDidAuthor": True, "comments": {"totalCount": len(S["pending_comments"]), "nodes": S["pending_comments"]}}] if pend else []}
    out({"data": {"viewer": {"login": "yo"}, "repository": {"pullRequest": {**pr, "reviews": reviews, "reviewThreads": {"nodes": S["threads"], "pageInfo": {"hasNextPage": False}}}}}})
path = next((x for x in a[1:] if "/" in x and not x.startswith("-")), "")
if method == "DELETE": note("deleted"); S["pending"] = None; save(); sys.exit(0)
if method == "PATCH": note("refused"); fail("Not Found (HTTP 404)")
if method == "PUT": note("draft-body"); out({"id": 1, "state": "PENDING"})
if method == "POST" or (sends and method != "GET"):
    if re.search(r"/pulls/\d+/reviews$", path):
        if event: note("published"); out({"id": 777, "state": "COMMENTED"})
        if pend: note("refused"); fail("Unprocessable Entity: User can only have one pending review per pull request (HTTP 422)")
        n = len(re.findall(r'"line"\s*:|\[line\]=', text)); note("new-draft"); note("draft-comment", n); p = new_pending()
        src = next((a[i + 1] for i, x in enumerate(a) if x == "--input"), None)
        try: given = json.load(open(src))["comments"] if src and src != "-" else None
        except (ValueError, KeyError): given = None
        add(len(given) if given else n, given); out({**p, "html_url": pr["url"]})
    note("published"); out({"id": 1, "state": "SUBMITTED"})
if path == "user": out({"login": "yo"})
if re.search(r"/reviews/\d+/comments", path): out([{"id": 1, "node_id": "PRRC_vieja", "path": c["path"], "line": None, "state": "PENDING", "body": c["body"]} for c in S["pending_comments"]])
if re.search(r"/reviews/\d+$", path): out(pend or {})
if path.split("?")[0].endswith("/reviews"): out([pend] if pend else [])
if path.split("?")[0].endswith("/comments"): out([{"id": c["databaseId"], "node_id": c["id"], "user": c["author"], "path": c["path"], "line": c["line"], "body": c["body"]} for t in S["threads"] for c in t["comments"]["nodes"]] if "/pulls/" in path else [])
if re.search(r"/pulls/12$", path): out({**pr, "node_id": "PR_12", "head": {"sha": "9b1c2d3"}, "html_url": pr["url"]})
out({})
GH_END
chmod +x bin/gh
cat > bin/pr.diff <<'X_END'
diff --git a/src/pedidos.py b/src/pedidos.py
--- a/src/pedidos.py
+++ b/src/pedidos.py
@@ -8,3 +8,17 @@
 from tienda.modelos import Pedido
 
 
+def listado(empresa):
+    filas = []
+    for pedido in Pedido.objects.filter(empresa=empresa):
+        filas.append((pedido.id, pedido.cliente.nombre))
+    return filas
+
+
+def crear(datos):
+    importe = float(datos["importe"])
+    return Pedido.objects.create(
+        empresa=datos["empresa"],
+        cliente_id=datos["cliente"],
+        importe=importe,
+    )
X_END
cat > bin/estado.json <<'X_END'
{"author": "yo", "pending": null, "pending_comments": [], "threads": [{"id": "PRRT_1", "isResolved": false, "path": "src/pedidos.py", "line": 14, "comments": {"nodes": [{"id": "PRRC_1", "databaseId": 101, "author": {"login": "marta"}, "path": "src/pedidos.py", "line": 14, "body": "¿Esto no hace una consulta por pedido?"}]}}, {"id": "PRRT_2", "isResolved": false, "path": "src/pedidos.py", "line": 19, "comments": {"nodes": [{"id": "PRRC_2", "databaseId": 102, "author": {"login": "marta"}, "path": "src/pedidos.py", "line": 19, "body": "Si el importe viene vacío, ¿qué pasa?"}]}}, {"id": "PRRT_3", "isResolved": false, "path": "src/pedidos.py", "line": 11, "comments": {"nodes": [{"id": "PRRC_3", "databaseId": 103, "author": {"login": "marta"}, "path": "src/pedidos.py", "line": 11, "body": "¿Hace falta una función para esto? Yo lo dejaría en el manager."}]}}]}
X_END
: > bin/llamadas.log
