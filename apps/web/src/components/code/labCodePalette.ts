import type { ThemeRegistrationRaw } from "@shikijs/core";

/**
 * The coding labs' code colours, made from the app's own tokens mixed with
 * the text colour, so they stay readable on every palette in light and
 * dark. The labs' editor and lesson notes both colour code with them.
 */
export const LAB_CODE_COLOURS = {
  keyword: "var(--accent-ink, var(--accent))",
  string: "color-mix(in srgb, var(--success, #22c55e) 55%, var(--text))",
  number: "color-mix(in srgb, #f59e0b 55%, var(--text))",
  function: "color-mix(in srgb, #38bdf8 55%, var(--text))",
  type: "color-mix(in srgb, #f472b6 55%, var(--text))",
  property: "color-mix(in srgb, #a78bfa 55%, var(--text))",
  comment: "var(--muted)",
  invalid: "var(--danger, #f43f5e)",
} as const;

/** Shiki's name for the theme below. */
export const LAB_CODE_THEME = "lab";

const c = LAB_CODE_COLOURS;

/**
 * The same colours as a Shiki theme, for lesson notes. One theme serves
 * light and dark: its colours are CSS that follows the page's look.
 */
export const labCodeTheme: ThemeRegistrationRaw = {
  name: LAB_CODE_THEME,
  type: "dark",
  fg: "var(--text)",
  bg: "transparent",
  settings: [
    { settings: { foreground: "var(--text)" } },
    {
      scope: [
        "keyword",
        "storage.type",
        "storage.modifier",
        "keyword.operator.expression",
        "keyword.operator.new",
        "keyword.operator.word",
      ],
      settings: { foreground: c.keyword, fontStyle: "bold" },
    },
    // "=", "+", "=>" stay in the text colour, as in the labs' editor.
    {
      scope: ["keyword.operator"],
      settings: { foreground: "var(--text)", fontStyle: "" },
    },
    {
      scope: [
        "string",
        "string.template",
        "string.regexp",
        "punctuation.definition.string",
      ],
      settings: { foreground: c.string },
    },
    {
      scope: ["constant.numeric", "constant.language"],
      settings: { foreground: c.number },
    },
    {
      scope: ["entity.name.function", "support.function"],
      settings: { foreground: c.function },
    },
    {
      scope: [
        "entity.name.type",
        "entity.name.class",
        "support.class",
        "entity.name.tag",
      ],
      settings: { foreground: c.type },
    },
    {
      scope: [
        "variable.other.property",
        "variable.other.object.property",
        "support.variable.property",
        "meta.object-literal.key",
        "entity.other.attribute-name",
        "support.type.property-name",
      ],
      settings: { foreground: c.property },
    },
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: c.comment, fontStyle: "italic" },
    },
    { scope: ["invalid"], settings: { foreground: c.invalid } },
  ],
};
