// What the mod and the hook of the other hosts (`.claude/hooks/native-hook.ts`) share: no engine calls.

// The answer's last line, plain or bold, indented 3 spaces at most (4 make a code block).
export const ROBIN = /(?:^|\n) {0,3}(?:\*\*)?ROBIN:(?:\*\*)?[ \t]+(\S[^\n]*)\s*$/;
export const ROBIN_MISSING = "🔴 Falta la línea ROBIN en la última respuesta.";
export const ROBIN_NOTE = "Robin: your last answer did not end with a `ROBIN:` line; end every answer with it.";

// Stopwords that tell es-ES prose from English. The eval grader and `host-turns.ts` count with them too.
const ES_STOPWORDS = new Set(["el", "la", "los", "las", "de", "del", "que", "porque", "una", "con", "para", "está", "es", "en", "no", "se", "por", "como", "más", "pero", "desde", "así", "queda", "falta", "añadir"]);
const EN_STOPWORDS = new Set(["the", "of", "and", "to", "is", "that", "it", "for", "with", "from", "does", "not", "because", "this", "are", "was", "be", "have"]);

/** Code is stripped by the caller; returns the stopword hits of each language. */
export function stopwordCounts(prose: string): { es: number; en: number; words: number } {
  const words = prose.toLowerCase().split(/[^\p{L}áéíóúüñ]+/u).filter(Boolean);
  return {
    es: words.filter((w) => ES_STOPWORDS.has(w)).length,
    en: words.filter((w) => EN_STOPWORDS.has(w)).length,
    words: words.length,
  };
}

/** A visible note of 8+ words where English stopwords outnumber Spanish ones; code does not count. */
export function isEnglishNote(text: string): boolean {
  const { es, en, words } = stopwordCounts(text.replace(/```[\s\S]*?```|`[^`\n]*`/g, " "));
  return words >= 8 && en > es;
}
// A factual sentence: Claude Code docs warn that imperative hook text can trip prompt-injection defenses.
export const ENGLISH_NOTE = "The last visible note was written in English; the house style keeps every visible text in es-ES, progress notes included.";

// Whether the line asks the person for something. It says nothing about finished work: no wording
// tried told that apart from work still running without false alarms.
// Accented letters are not \w, so the word ends are spelled out.
const word = (source: string) => new RegExp(`(?<![\\wáéíóúñ])(?:${source})(?![\\wáéíóúñ])`, "gi");
// Taken out first: quotes, what is not needed and what comes later.
const ASIDE = [
  /`[^`]*`|«[^»]*»|"[^"]*"/g,
  word("no (?:te |os |me )?(?:hace |hacía )?falta [^;.,]*|no tienes que [^;.]*|nada espera tu [^;.,]*|no hay nada [^;.,]*|tu decisión llega[^;.]*|no (?:queda|hay|falta) [^;.,]*(?:decisión|decisiones|cosas?) tuyas?|no (?:te|me) (?:queda|toca|falta)n? nada[^;.]*|no necesito (?:tu|nada)[^;.]*"),
  // Only after something else: a line that opens with it does ask, and so does «lo siguiente: dime…».
  word("(?<=\\S\\s)(?:lo siguiente|después|luego)(?![\\wáéíóúñ])(?![^;.]*dime)[^;.]*"),
];
const YOURS = word(
  "dime|decidme|avísame|necesito que|te (?:toca|faltan?|quedan?)|(?:decisión|decisiones|cosas?) tuyas?|necesit[oa] tu|tienes que|" +
    "(?:faltan?|quedan?|esperan?|espero|esperando|pendientes?(?: de)?|a falta de|a la espera de)(?: solo)? tu (?:sí|visto bueno|permiso|orden|decisión|respuesta|aprobación|confirmación|revisión|ok)|" +
    // «falta que pruebes…» and «que los revises», but not «que las otras…» nor «que los agentes terminen»
    "(?:(?:faltan?|quedan?)(?: solo)*|esper(?:o|a|an|ando)(?: [^;.,]{1,30})?(?: a)?) que (?!l[oa]s \\S+[ae]s (?:[a-záéíóúñ]+ ){0,3}(?!(?:tamb)?i?[eé]n|bien)[a-záéíóúñ]+[aeé]n(?![\\wáéíóúñ]))(?:(?:l[oae]s?|me|te|nos) )*(?:des|(?!(?:prueba|l[oa]|un[oa]|ell[oa]|otr[oa]|est[oa])s )[a-záéíóúñ]{3,}[ae]s)",
);
// An order to the reader opens its clause; «el crítico confirma» does not.
const ORDER = /(?:^|[;:.,]\s+)(?:y |pero |antes,? |primero,? )?(?:confirma|aprueba|elige|decide|responde|contesta|pásame|revisa|corrige|arregla)(?![\wáéíóúñ])/i;
// A question always asks.
export const waitsOnYou = (line: string): boolean => {
  const said = ASIDE.reduce((s, re) => s.replace(re, "…"), line);
  return /¿[^?]+\?/.test(said) || ORDER.test(said) || said.search(YOURS) >= 0;
};
