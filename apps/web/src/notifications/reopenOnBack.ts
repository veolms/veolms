// Back from a page opened from the drawer brings the drawer back, as in
// LinkedIn: the page the drawer was over remembers it in its history entry.
const KEY = "__veolmsNotificationsDrawer";

/** Marks the current history entry: coming back to it reopens the drawer. */
export function markReopenNotificationsOnBack() {
  const state = window.history.state as object | null;
  window.history.replaceState({ ...state, [KEY]: true }, "");
}

/** True once if the current entry was marked; the mark is then removed. */
export function takeReopenNotificationsOnBack(): boolean {
  const state = window.history.state as Record<string, unknown> | null;
  if (!state?.[KEY]) return false;
  const { [KEY]: _mark, ...rest } = state;
  window.history.replaceState(rest, "");
  return true;
}
