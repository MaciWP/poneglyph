// What the mod and the hook of the other hosts (`.claude/hooks/native-hook.ts`) share: no engine calls.

// The answer's last line, plain or bold, indented 3 spaces at most (4 make a code block).
export const ROBIN = /(?:^|\n) {0,3}(?:\*\*)?ROBIN:(?:\*\*)?[ \t]+(\S[^\n]*)\s*$/;
export const ROBIN_MISSING = "🔴 Falta la línea ROBIN en la última respuesta.";
export const ROBIN_NOTE = "Robin: your last answer did not end with a `ROBIN:` line; end every answer with it.";
