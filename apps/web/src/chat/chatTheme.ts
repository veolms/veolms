/**
 * Chat's own surface colours, mixed from the active palette so every theme
 * (16 palettes, light and dark) keeps WhatsApp's order of surfaces:
 * conversation ≤ panel < hover < selected, a raised colour for incoming
 * bubbles, inputs and chips, and an accent-tinted outgoing bubble.
 *
 * Some palettes have a transparent `--border`, so lines are mixed from the
 * text colour instead. Put this on the chat page and on anything it portals
 * (dialogs, the media viewer).
 */
export const CHAT_THEME = [
  "[--chat-panel:var(--main-surface)]",
  "[--chat-bg:var(--canvas)]",
  "[--chat-in:var(--surface)]",
  "[--chat-input:var(--surface)]",
  "[--chat-out:color-mix(in_srgb,var(--accent)_26%,var(--surface))]",
  "[--chat-hover:color-mix(in_srgb,var(--text)_5%,var(--chat-panel))]",
  "[--chat-selected:color-mix(in_srgb,var(--text)_10%,var(--chat-panel))]",
  "[--chat-line:color-mix(in_srgb,var(--text)_9%,transparent)]",
  "[--chat-line-strong:color-mix(in_srgb,var(--text)_20%,transparent)]",
  "[--chat-read:#53bdeb]",
  "[--chat-mention:var(--accent-ink)]",
  // Time, "Edited", links and mentions on your own bubble: lifted toward the
  // text colour, since the bubble is tinted with the accent.
  "[--chat-out-muted:color-mix(in_srgb,var(--text)_45%,var(--muted))]",
  "[--chat-out-link:color-mix(in_srgb,var(--text)_25%,var(--accent-ink))]",
  "[--chat-out-mention:color-mix(in_srgb,var(--text)_25%,var(--chat-mention))]",
  // By day the panel is white and inputs a step darker, as in WhatsApp.
  "[:root[data-theme=light]_&]:[--chat-panel:var(--surface)]",
  "[:root[data-theme=light]_&]:[--chat-input:var(--surface-strong)]",
  "[:root[data-theme=light]_&]:[--chat-out:color-mix(in_srgb,var(--accent)_15%,var(--surface))]",
  "[:root[data-theme=light]_&]:[--chat-read:#0f9fe6]",
  "[:root[data-theme=light]_&]:[--chat-out-muted:color-mix(in_srgb,var(--text)_10%,var(--muted))]",
  "[:root[data-theme=light]_&]:[--chat-out-link:var(--accent-ink)]",
  "[:root[data-theme=light]_&]:[--chat-out-mention:var(--chat-mention)]",
  // Veo Onyx (codex) has a neutral accent (white in dark mode, near-black in
  // light mode), so @mentions use blue here while all other themes keep their
  // own accents. In dark mode, lift its outgoing bubble a subtle grayish-dark
  // step (10% accent -> #313133) above the #1b1b1d incoming bubble so text,
  // timestamps, and blue ticks keep high contrast without looking washed out.
  "[:root[data-palette=codex]_&]:[--chat-mention:#6cb4ff]",
  "[:root[data-theme=light][data-palette=codex]_&]:[--chat-mention:#1d4ed8]",
  "[:root[data-theme=dark][data-palette=codex]_&]:[--chat-out:color-mix(in_srgb,var(--accent)_10%,var(--surface))]",
].join(" ");

/**
 * WhatsApp Web's date pill (measured 2 Dec 2026, dark): 12px semibold in
 * sentence case, 4px by 12px, 6px corners, text at 60%, on a colour half
 * way between the chat and an incoming bubble (white by day), with a
 * hairline shadow. The same pill stands between days and floats at the top.
 */
export const DAY_PILL =
  "rounded-md bg-[color-mix(in_srgb,var(--chat-in)_50%,var(--chat-bg))] px-3 py-1 text-[0.75rem] leading-4 font-semibold text-[color-mix(in_srgb,var(--text)_60%,transparent)] shadow-[0_0_1px_1px_rgb(0_0_0/0.06),0_1px_0_rgb(0_0_0/0.05)] [:root[data-theme=light]_&]:bg-(--chat-in)";
