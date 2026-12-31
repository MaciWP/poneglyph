import type { EngineInterface, Register, RenderElement } from "claude-code";
import { table } from "./components/table.ts";
import { linkify, pathsIn, takesLinks } from "./links.ts";
import { hasBlocks, parse } from "./markdown.ts";

// Where each path a reply names is, by the path as written; null is one that names no single file.
// A miss the turn's answer names is forgotten as it ends, since the turn may have written the file.
// ponytail: keyed without the folder, so a path first seen before a change of worktree keeps its
// first file; add the folder to the key if sessions start switching checkouts.
const places = new Map<string, string | null>();
const looking = new Set<string>();
let links = false;

// A path as written, from the session's folder or the project's; else the one project file it is
// the end of (`judge.ts`, `es/deck.ts`), as git lists them. Two matches are no answer.
async function locate($: EngineInterface, paths: string[]) {
  const [cwd, root, home] = await Promise.all([$.session.cwd(), $.session.root(), $.env.get("HOME")]);
  const missing: string[] = [];
  await Promise.all(
    paths.map(async (path) => {
      const tries = path.startsWith("/") ? [path] : path.startsWith("~/") ? (home ? [`${home}${path.slice(1)}`] : []) : [`${cwd}/${path}`, `${root}/${path}`];
      for (const full of tries) {
        if (await $.fs.stat(full).then(() => true, () => false)) {
          places.set(path, full);
          return;
        }
      }
      places.set(path, null);
      if (!/^[/~]|(?:^|\/)\.\.?(?:\/|$)|\/$/.test(path)) missing.push(path);
    }),
  );
  if (!missing.length) return;
  const listed = await $.process.run(["git", "ls-files", "-z", "-co", "--exclude-standard", "--", ...missing.map((p) => `:(glob)**/${p}`)], { cwd: root, timeoutMs: 5000 });
  if (listed.exitCode !== 0 || listed.isStdoutTruncated) return;
  const files = [...new Set(listed.stdout.split("\0").filter(Boolean))];
  for (const path of missing) {
    const hits = files.filter((f) => f === path || f.endsWith(`/${path}`));
    if (hits.length === 1) places.set(path, `${root}/${hits[0]}`);
  }
}

// The reply with its paths and URLs as links. Paths not looked up yet stay as they are, and the
// reply is drawn again once they are known.
function linked($: EngineInterface, text: string): string {
  const fresh = pathsIn(text).filter((p) => !places.has(p) && !looking.has(p));
  if (fresh.length) {
    for (const p of fresh) looking.add(p);
    void locate($, fresh)
      // A folder git does not know, or a refused call: those paths stay plain code.
      .catch(() => {})
      .finally(() => {
        for (const p of fresh) {
          looking.delete(p);
          if (!places.has(p)) places.set(p, null);
        }
        if (fresh.some((p) => places.get(p))) $.ui.invalidate("ui.render");
      });
  }
  return linkify(text, (p) => places.get(p));
}

// A reply is rewritten only once its turn ended: while it streams, a half-written table must
// not flicker between two drawings. Replies drawn while idle (a restored transcript, earlier
// ones) are settled and keep vista's drawing through later turns.
let working = false;
const settled = new Set<string>();

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    const r = await next(e);
    if (e.isInteractive && e.surface === "terminal")
      links = takesLinks(await $.env.get("FORCE_HYPERLINK"), await $.env.get("TERM_PROGRAM"), await $.env.get("TERM"));
    // A resumed conversation is drawn before this is known.
    if (links) $.ui.invalidate("ui.render");
    return r;
  });

  on("turn.start", async ($, e, next) => {
    working = true;
    return next(e);
  });

  on("turn.complete", async ($, e, next) => {
    const r = await next(e);
    if (!e.agentId) {
      working = false;
      if (links) for (const p of pathsIn(e.answer)) if (places.get(p) === null) places.delete(p);
      $.ui.invalidate("ui.render");
    }
    return r;
  });

  // Paths and URLs in code spans become links first, so tables get them too. The text around a
  // table goes through next() piece by piece, so Claude Code (and any mod after this one, such as
  // robin) still draws it. The first piece keeps the reply's bullet.
  on("ui.render", { component: "AssistantMessage" }, async ($, e, next) => {
    const p = e.props;
    if (p.isSummary || !e.viewport) return next(e);
    if (!working) settled.add(e.requestId);
    if (!settled.has(e.requestId)) return next(e);
    const reply = links && e.surface === "terminal" ? linked($, p.text) : p.text;
    const blocks = parse(reply);
    if (!hasBlocks(blocks)) return next(reply === p.text ? e : { ...e, props: { ...p, text: reply } });
    const ui = $.ui.resolve(e);
    const { Box, Text } = ui;
    // The terminal draws the reply's ⏺ bullet in a 2-cell gutter; the desktop lays out its own.
    const gutter = e.surface === "terminal";
    const inset = (own: RenderElement) => (gutter ? Box({ paddingLeft: 2, children: own }) : own);
    const parts: RenderElement[] = [];
    for (const [i, b] of blocks.entries()) {
      const first = i === 0 && p.isFirstOfReply;
      if (b.kind === "table") {
        const own = table(ui, b.head.slice(1), b.rows.map((r) => ({ label: r[0] ?? "", values: r.slice(1) })), e.viewport.columns - (gutter ? 2 : 0), b.head[0] ?? "");
        // A reply that opens with a table draws the bullet itself.
        parts.push(gutter && first ? Box({ children: [Box({ width: 2, flexShrink: 0, children: Text({ children: "⏺" }) }), Box({ flexGrow: 1, flexShrink: 1, children: own })] }) : inset(own));
        continue;
      }
      const drawn = (await next({ ...e, props: { ...p, text: b.text, isFirstOfReply: first } })) as RenderElement;
      parts.push(i === 0 ? drawn : inset(drawn));
    }
    return Box({ flexDirection: "column", rowGap: 1, children: parts });
  });
};
