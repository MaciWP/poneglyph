// Case- and accent-insensitive form of a prompt or pattern: the user often types
// without accents ("estas seguro"), and patterns are written with them.
export function foldText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}
