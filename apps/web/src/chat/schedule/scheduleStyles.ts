/** The blue of a time that is to come. */
export const TIME_BLUE =
  "text-[#60a5fa] [:root[data-theme=light]_&]:text-blue-600";
export const DANGER = "text-rose-400 [:root[data-theme=light]_&]:text-red-600";

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";
const button = `inline-flex h-10.5 cursor-pointer items-center justify-center gap-2 rounded-xl border-0 px-4 text-[0.9rem]! font-semibold! disabled:cursor-default disabled:opacity-60 ${FOCUS_RING}`;
export const PLAIN_BUTTON = `${button} bg-[color-mix(in_srgb,var(--text)_11%,transparent)] text-(--text) hover:bg-[color-mix(in_srgb,var(--text)_17%,transparent)]`;
export const MAIN_BUTTON = `${button} bg-(--accent) text-(--on-accent) hover:bg-(--accent-hover)`;

/** What opens over the chat: the window, the note. */
export const RAISED =
  "border border-solid border-(--chat-line-strong) bg-(--surface) text-(--text)";
export const RISES =
  "transition-[opacity,translate] duration-150 ease-out motion-reduce:transition-none starting:translate-y-1.5 starting:opacity-0";
