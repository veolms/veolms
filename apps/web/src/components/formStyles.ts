/**
 * The single-line text and number control used across admin forms. Kept in
 * one place so Settings, Platform and Coupons do not each carry their own
 * copy of the same look.
 */
const inputLook =
  "h-9 sm:h-10 rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] px-2.5 sm:px-3.5 text-xs sm:text-sm text-(--text) outline-none transition-all placeholder:text-(--muted) focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20";
export const inputClass = `${inputLook} bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))]`;

/**
 * A text box of the staff's list pages (Coupons, Tasks, Quizzes, Live): the
 * colour of their search bar in every theme. In light ones that is a touch
 * darker than a white panel, as the search bar itself is.
 */
export const fieldFill =
  "bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]";
/** The same for a `ThemedDateTimePicker`, which reads its colours from these. */
export const dateFieldFill =
  "[--le-field:color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))] [--le-field-line:color-mix(in_srgb,var(--text)_12%,transparent)]";
export const lightInputClass = `${inputLook} ${fieldFill}`;
