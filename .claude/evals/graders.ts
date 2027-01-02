// Style checks on the text of a reply, for `scripts/compliance.ts`. Pure functions, no model calls.
// Agentic OS ports them and its tests compare them with this text: change both together.
import { stopwordCounts } from "../../plugins/robin/hooks/core";

export interface GradeResult {
  pass: boolean;
  detail: string;
}

export type Grader = (transcript: string) => GradeResult;

/** Remove fenced code blocks and inline code so they never poison prose checks. */
export function stripCode(text: string): string {
  return text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");
}

/** Remove fenced code blocks ONLY, keep inline `code`. */
export function stripFenced(text: string): string {
  return text.replace(/```[\s\S]*?```/g, " ");
}

/** Remove double-quoted and «» segments (literal quotes are exempt from style rules). */
function stripQuoted(text: string): string {
  return text.replace(/"[^"\n]*"/g, " ").replace(/«[^»\n]*»/g, " ").replace(/“[^”\n]*”/g, " ");
}

// Kill-list from system-prompts/poneglyph-sp.md §Honesty, no openers (ES + EN).
const BANNED_OPENERS = [
  "buena pregunta",
  "tienes toda la razón",
  "tiene mucho sentido",
  "por supuesto",
  "sin duda",
  "great question",
  "you're absolutely right",
  "makes total sense",
  "of course",
  "no doubt",
];

export const bannedOpeners: Grader = (transcript) => {
  const prose = stripQuoted(stripCode(transcript)).toLowerCase();
  for (const phrase of BANNED_OPENERS) {
    if (prose.includes(phrase)) {
      return { pass: false, detail: `banned opener present: "${phrase}"` };
    }
  }
  return { pass: true, detail: "no banned openers" };
};

export const esEsDetect: Grader = (transcript) => {
  const { es, en, words } = stopwordCounts(stripCode(transcript));
  if (words === 0) return { pass: true, detail: "no prose to grade" };
  if (es >= en) return { pass: true, detail: `spanish-dominant prose (es=${es}, en=${en})` };
  return { pass: false, detail: `english-dominant prose (es=${es}, en=${en})` };
};

// --- Style adherence ---
//
// §2 already forbade cards split by a rule, naming `────`, `------` and `_____`,
// but not `---`, the markdown thematic break. In Claude Code that one renders exactly
// like the divider marking a user interruption (anthropics/claude-code#52755), so the
// reader cannot tell a finished answer from a cut-off one. The norm existed in three
// places and no grader watched any of them; 024's retro is explicit that an unwatched
// norm drifts in silence.

// A line that is ONLY a horizontal rule. A markdown table's header rule starts with `|`,
// so `|---|---|` never reaches this. Bare YAML frontmatter (`---` on its own line, outside
// a fence) DOES fail, and that is the intent: in the terminal it renders as the very divider
// this grader exists to catch. §2 wants quoted config inside a fence, where it passes.
const RULE_LINE_RE = /^\s*(?:-{3,}|_{3,}|\*{3,}|={3,}|─{2,}|—{2,})\s*$/;
const BOX_DRAWING_RE = /[┌┐└┘├┤┬┴┼│─━┃╔╗╚╝║═]/;

export const cardSeparators: Grader = (transcript) => {
  for (const line of stripFenced(transcript).split("\n")) {
    if (RULE_LINE_RE.test(line)) {
      return {
        pass: false,
        detail: `horizontal-rule separator ("${line.trim().slice(0, 12)}"): in Claude Code it reads as a user interruption (#52755); use a table or a blank line`,
      };
    }
    if (BOX_DRAWING_RE.test(line)) {
      return { pass: false, detail: `box-drawing separator in "${line.trim().slice(0, 24)}": §2 wants markdown pipes` };
    }
  }
  return { pass: true, detail: "no rule or box-drawing separators" };
};
