// The file links of a reply (vista writes them) take the pointer: rested on one, a window outside
// the terminal shows the file. Drawing a reply and the window's program come from quick-peek 0.2.0
// by Miguel Ángel Durán (midudev), MIT: see LICENSE.
import type { Elements, EngineInterface, EventOf, Register, RenderElement } from "claude-code";
import type { LinkProps } from "./link.tsx";
import { blocks, hasReferences, inline, isPlainList, items, markerOf, widthOf, wrap, type Item, type Run } from "./markdown.ts";
import { hasWords, holdsKey, isArchive, isInert, isSecret, isText, isUnlit, linesOf, listing, opensBeside, type Lines } from "./preview.ts";
import { MACOS } from "./window.ts";

/** What a link posts when the pointer rests on it: where in it, and whether it swallowed a click. */
export type Asked = { href: string; turn: number; before: number; after: number; isPressed: boolean };

type Ui = Elements["terminal"];
type Message = Extract<EventOf["ui.render"], { component: "AssistantMessage"; surface: "terminal" }>;

const BULLET_COLUMNS = 2;
const TEXT_BYTES = 1024 * 1024;
// The window closes itself after 60 s; the alarm ends a program that hung before it could.
const WINDOW = ["/usr/bin/perl", "-e", "alarm shift; exec @ARGV", "65", "/usr/bin/osascript", "-l", "JavaScript", "-e", MACOS];
const KEY = "peek:";

let active = false;
let project = "";
let open: { ended: boolean } | undefined;
// How many previews each link has had, by its key: a new count makes it listen again.
const turns = new Map<string, number>();

const isFile = (run: Run) => run.style.href?.startsWith("file://") === true;
const named = (list: Item[]): boolean => list.some((item) => inline(item.text).some(isFile) || named(item.children));

// Two pieces of one reply are drawn apart and may not repeat a key: it carries its own text's hash.
function hash(text: string) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/** A reply as the engine lays it out, its paragraphs and lists with file links drawn here; null with none. */
function draw(ui: Ui, e: Message): RenderElement | null {
  if (hasReferences(e.props.text)) return null;
  const { Box, Client, Link, Markdown, Text } = ui;
  const width = Math.max(10, (e.viewport?.columns ?? 80) - BULLET_COLUMNS);
  const id = `${KEY}${hash(e.props.text)}:`;
  let count = 0;

  const rows = (source: string, columns: number) =>
    wrap(inline(source), columns).map((row) => (
      <Box flexDirection="row">
        {row.length === 0 && <Text> </Text>}
        {row.map((run) => {
          const { bold, italic, strike, code, href } = run.style;
          if (href && isFile(run)) {
            const key = `${id}${count++}`;
            const props: LinkProps = { label: run.text, href, turn: turns.get(key) ?? 0, ...(bold && { bold }), ...(italic && { italic }), ...(strike && { strike }) };
            return <Client key={key} module="./link.tsx" props={props} />;
          }
          const style = { bold, italic, strikethrough: strike, ...(code && { color: "permission" as const }) };
          return <Text {...style}>{href ? <Link href={href}>{run.text}</Link> : run.text}</Text>;
        })}
      </Box>
    ));
  const list = (all: Item[], columns: number, depth: number): RenderElement[] =>
    all.map((item, i) => {
      const marker = markerOf(item, depth);
      const indent = widthOf(marker) + 1;
      return (
        <Box flexDirection="row" marginTop={i > 0 && item.gap > 0 ? 1 : 0}>
          <Box minWidth={indent} flexShrink={0}>
            <Text>{marker}</Text>
          </Box>
          <Box flexDirection="column" width={columns - indent}>
            {rows(item.text, columns - indent)}
            {list(item.children, columns - indent, depth + 1)}
          </Box>
        </Box>
      );
    });

  // Neighbouring blocks with no link stay one Markdown, as written.
  const parts: { gap: number; text: string; own?: RenderElement[] }[] = [];
  for (const block of blocks(e.props.text)) {
    const own =
      block.kind === "paragraph" && inline(block.text).some(isFile)
        ? rows(block.text, width)
        : block.kind === "list" && isPlainList(block.text) && named(items(block.text))
          ? list(items(block.text), width, 0)
          : undefined;
    const last = parts.at(-1);
    if (!own && last && !last.own) last.text += "\n".repeat(block.gap + 1) + block.text;
    else parts.push({ gap: block.gap, text: block.text, ...(own && { own }) });
  }
  if (!parts.some((part) => part.own)) return null;
  return (
    <Box flexDirection="row">
      {/* Like Claude Code, a piece that does not open the reply has no bullet column. */}
      {e.props.isFirstOfReply && (
        <Box minWidth={BULLET_COLUMNS} flexShrink={0}>
          <Text color="text">⏺</Text>
        </Box>
      )}
      <Box flexDirection="column" width={width}>
        {parts.map((part, i) => (
          <Box flexDirection="column" marginTop={i > 0 && part.gap > 0 ? 1 : 0}>
            {part.own ?? <Markdown text={part.text} />}
          </Box>
        ))}
      </Box>
    </Box>
  );
}

const printed = async ($: EngineInterface, argv: string[]) => (await $.process.run(argv, { timeoutMs: 3000 }).catch(() => null))?.stdout ?? "";

/** How a file the window draws begins, and the words of a document. */
async function startOf($: EngineInterface, path: string) {
  const [start, said] = await Promise.all([
    printed($, ["/usr/bin/head", "-c", "65536", path]),
    hasWords(path) ? printed($, ["/usr/bin/textutil", "-convert", "txt", "-stdout", path]) : "",
  ]);
  return start + said;
}

/** Opens a file as Agentic OS does: only a type known to be inert; the rest is selected in Finder, never run. */
async function openFile($: EngineInterface, path: string) {
  const stat = await $.fs.stat(path, { resolve: true });
  const real = stat.realPath ?? path;
  const runs = stat.kind !== "dir" && (await $.process.run(["/bin/test", "-x", real])).exitCode === 0;
  const isSafe = stat.kind === "dir" ? !/\.[^./]+$/.test(real) : !runs && isInert(real);
  await $.process.run(["/usr/bin/open", ...(isSafe ? [] : ["-R"]), real]);
}

/** What the window needs to know of a file, in its program's environment; null where nothing is. */
async function facts($: EngineInterface, path: string, line: number | undefined, temp: string): Promise<Record<string, string> | null> {
  const stat = await $.fs.stat(path, { resolve: true }).catch(() => null);
  if (!stat || stat.kind === "other") return null;
  const env: Record<string, string> = { PEEK_FILE: path };
  // An `.rtfd` is a folder too, and drawn as the document it is.
  if (stat.kind === "dir" && !hasWords(path)) return env;
  const hidden = { ...env, PEEK_PLAIN: "No se muestra: puede contener contraseñas o claves" };
  if (isSecret(path) || isSecret(stat.realPath ?? path)) return hidden;
  const isRead = isText(path) && stat.size <= TEXT_BYTES;
  // A picture of a key shows it as well as its text does.
  if (!isRead && holdsKey(await startOf($, path))) return hidden;
  // Claude Code opens beside the chat only what is in the session's folder.
  if (opensBeside(path) && path.startsWith(`${project}/`)) env.PEEK_HINT = "clic: abrir junto al chat";
  let lines: Lines | null = null;
  if (isRead) {
    const text = await $.fs.read(path).catch(() => "");
    if (holdsKey(text)) return hidden;
    lines = linesOf(path, text, line);
  } else if (isArchive(path)) {
    const listed = await $.process.run(["/usr/bin/tar", "-tf", path], { timeoutMs: 3000 }).catch(() => null);
    if (listed?.exitCode === 0) lines = listing(listed.stdout);
    // Quick Look may never answer for an archive.
    else env.PEEK_PLAIN = "Sin vista previa";
  } else if (isUnlit(path)) {
    const made = await $.process.run(["/usr/bin/textutil", "-convert", "docx", path, "-output", temp], { timeoutMs: 3000 }).catch(() => null);
    if (made?.exitCode === 0) env.PEEK_PICTURE = temp;
  }
  if (lines) env.PEEK_LINES = JSON.stringify(lines);
  return env;
}

/** Shows the file until its program ends: it sees the pointer leave, a key, a click or a scroll. */
async function preview($: EngineInterface, asked: Asked) {
  if (open) open.ended = true;
  const mine = { ended: false };
  open = mine;
  const url = new URL(asked.href);
  const path = decodeURIComponent(url.pathname);
  const line = Number(/^#L(\d+)/.exec(url.hash)?.[1]) || undefined;
  const temp = `${((await $.env.get("TMPDIR")) ?? "/tmp").replace(/\/$/, "")}/peek-${crypto.randomUUID()}.docx`;
  try {
    const env = await facts($, path, line, temp);
    if (!env || mine.ended) return;
    env.PEEK_BEFORE = String(asked.before);
    env.PEEK_AFTER = String(asked.after);
    // It writes ten times a second, so this loop wakes to end it; leaving the loop kills it.
    for await (const _ of $.process.spawn({ argv: WINDOW, env })) if (mine.ended) break;
  } finally {
    if (isUnlit(path)) await $.process.run(["/bin/rm", "-f", temp]).catch(() => {});
    if (open === mine) open = undefined;
  }
}

export const register: Register = (on) => {
  on("session.start", async ($, e, next) => {
    const result = await next(e);
    project = e.cwd;
    if (!e.isInteractive || e.surface !== "terminal") return result;
    // Agentic OS shows its own card over a path; over SSH the window would open on another desktop.
    const elsewhere = await Promise.all([$.env.get("AOS_TERMINAL_RUN"), $.env.get("SSH_CONNECTION"), $.env.get("SSH_TTY")]);
    active = !elsewhere.some(Boolean) && (await $.process.run(["uname", "-s"]).catch(() => null))?.stdout.trim() === "Darwin";
    return result;
  });

  on("session.end", ($, e, next) => {
    if (open) open.ended = true;
    return next(e);
  });

  on("ui.message", async ($, e, next) => {
    const result = await next(e);
    if (!e.element.startsWith(KEY)) return result;
    const asked = e.data as Asked;
    // ponytail: a click within 80 ms of reaching a link is lost to Claude's viewer and goes to the
    // file's own app or Finder; drop this once a Client can pass a click on.
    const job = asked.isPressed ? openFile($, decodeURIComponent(new URL(asked.href).pathname)) : preview($, asked);
    void Promise.resolve(job)
      .catch((error: unknown) => $.ui.log(`peek: ${String(error)}`, { to: "debug" }))
      .finally(() => {
        turns.set(e.element, asked.turn + 1);
        $.ui.invalidate("ui.render");
      });
    return result;
  });

  // Outside fullscreen the terminal reports no pointer.
  on("ui.render", { component: "AssistantMessage" }, async ($, e, next) => {
    if (!active || e.surface !== "terminal" || !e.viewport?.isFullscreen || e.props.isSummary || !e.props.text.includes("](file://")) return next(e);
    return draw($.ui.resolve(e), e) ?? next(e);
  });
};
