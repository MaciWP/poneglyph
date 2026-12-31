import type { BoxProps, ElementConstructor, MarkdownProps, TextProps } from "claude-code";

// Theme keys only, so every colour follows the person's light or dark theme.
export const T = { accent: "suggestion", label: "inactive", rule: "subtle" } as const;

export type Ui = {
  Box: ElementConstructor<BoxProps>;
  Text: ElementConstructor<TextProps>;
  Markdown: ElementConstructor<MarkdownProps>;
};
