import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gateVerdict, prTarget, skipsReview } from "../lib/remote-git";
import { SPAWN_TEST_TIMEOUT_MS } from "./spawn-timeout";

setDefaultTimeout(SPAWN_TEST_TIMEOUT_MS);

const root = realpathSync(mkdtempSync(join(tmpdir(), "review-stamp-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;

function setup() {
  const dir = join(root, String(++n));
  const repo = join(dir, "repo");
  const reviews = join(dir, "reviews");
  mkdirSync(repo, { recursive: true });
  const git = (...a: string[]) => {
    const r = spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
  };
  const commit = (text: string, message = text) => { writeFileSync(join(repo, "a.txt"), text); git("add", "."); git("commit", "-qm", message); };
  git("init", "-q", "-b", "feat");
  commit("one");
  const stamp = (verdict: string, head = "HEAD", cwd = repo) =>
    spawnSync("bun", [resolve(import.meta.dir, "../../scripts/review-stamp.ts"), "--verdict", verdict, "--head", head, "--summary", "looked at it"], { cwd, encoding: "utf8", env: { ...process.env, PONEGLYPH_REVIEW_DIR: reviews } });
  const gate = (command: string, prompt = "abre la PR", cwd = repo) => {
    const transcript = join(dir, "t.jsonl");
    writeFileSync(transcript, JSON.stringify({ type: "user", promptId: "p", message: { content: prompt } }));
    return gateVerdict(JSON.stringify({ tool_name: "Bash", tool_input: { command }, transcript_path: transcript, prompt_id: "p", cwd }), { env: {}, reviews });
  };
  return { dir, repo, git, commit, stamp, gate };
}

describe("gh pr create needs a review of that version", () => {
  it("stops without a review and runs with one", async () => {
    const t = setup();
    expect(await t.gate("gh pr create --fill")).toContain("has no review");
    expect(t.stamp("ready").status).toBe(0);
    expect(await t.gate("gh pr create --fill")).toBeNull();
    expect(await t.gate("git push -u origin feat && gh pr create --fill")).toBeNull();
  });

  it("one changed line drops the review; a reworded message keeps it", async () => {
    const t = setup();
    t.stamp("minor");
    t.git("commit", "-q", "--amend", "-m", "better words");
    expect(await t.gate("gh pr create --fill")).toBeNull();
    t.commit("two");
    expect(await t.gate("gh pr create --fill")).toContain("has no review");
  });

  it("a review that says not ready stops it with its reason", async () => {
    const t = setup();
    t.stamp("not-ready");
    expect(await t.gate("gh pr create --fill")).toContain("looked at it");
  });

  it("checks the branch and folder the command names", async () => {
    const t = setup();
    t.stamp("ready");
    t.git("checkout", "-qb", "other");
    t.commit("three");
    expect(await t.gate("gh pr create --head other --fill")).toContain("has no review");
    expect(await t.gate("gh pr create --head me:feat --fill")).toBeNull();
    expect(await t.gate(`cd ${t.repo} && gh pr create -H feat --fill`, "abre la PR", tmpdir())).toBeNull();
    expect(await t.gate("gh pr create --head gone")).toContain("could not tell which version");
    expect(await t.gate("gh pr create --fill", "abre la PR", t.dir)).toContain("could not tell which version");
  });

  it("a review holds in another worktree of the repo", async () => {
    const t = setup();
    t.stamp("ready");
    const tree = join(t.dir, "wt");
    t.git("worktree", "add", "-q", "-b", "copy", tree);
    expect(await t.gate("gh pr create --fill", "abre la PR", tree)).toBeNull();
  });

  it("refuses a command that changes the version before publishing it", async () => {
    const t = setup();
    t.stamp("ready");
    expect(await t.gate("git commit -am x && gh pr create --fill", "haz commit, push y abre la PR")).toContain("changes the version first");
  });

  it("the user's words skip it; without an ask the old denial comes first", async () => {
    const t = setup();
    expect(await t.gate("gh pr create --fill", "abre la PR sin revisión")).toBeNull();
    expect(await t.gate("gh pr create --fill", "abre la PR, pero no la subas sin revisión")).toContain("has no review");
    expect(await t.gate("gh pr create --fill", "arregla el test")).toContain("did not ask for it");
    expect(await t.gate("git push", "haz push")).toBeNull();
  });

  it("the script refuses an unknown verdict, commit or missing summary", () => {
    const t = setup();
    expect(t.stamp("great").status).toBe(1);
    expect(t.stamp("ready", "nope").status).toBe(1);
  });
});

describe("skipsReview", () => {
  const says = (prompt: string) => skipsReview({ prompt, previousAssistantText: "" });
  it.each(["abre la PR sin revisión", "sube la pr sin pasar por pr review", "no pasa nada, ábrela sin revisar", "open the PR without review"])("%s", (p) => expect(says(p)).toBe(true));
  it.each(["abre la PR", "no quiero que se abra ninguna PR sin revisión", "nunca abras una PR sin pasar la review", "¿la abro sin revisión?", "revisa y abre la PR"])("not: %s", (p) => expect(says(p)).toBe(false));
});

it("prTarget follows cd and --head", () => {
  expect(prTarget("cd ../b && gh pr create --head=x", "/w/a")).toEqual({ dir: resolve("/w/b"), ref: "x", moves: false });
  expect(prTarget("gh pr create --fill && git commit -m x", "/w/a")).toEqual({ dir: "/w/a", moves: false });
});
