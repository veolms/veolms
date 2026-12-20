// Back from a page opened from the drawer brings the drawer back, as in
// LinkedIn. The link replaces the drawer's own history step (no Back first,
// so the page under the drawer never flashes). The page under it is named
// by its path and its place in the history (React Router's `idx`; the
// drawer's step is one further): the first entry after a full page load
// carries no router `key`.
const STORAGE_KEY = "veolms:notifications-reopen";

interface EntryState {
  idx?: unknown;
  __veolmsOverlayHistoryEntry?: unknown;
}
interface Mark {
  path: string;
  idx: number | null;
}

const entryState = () => window.history.state as EntryState | null;
const entryIdx = (state: EntryState | null) =>
  typeof state?.idx === "number" ? state.idx : null;

const readMark = (): Mark | null => {
  try {
    const mark = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
    return mark && typeof mark.path === "string" ? (mark as Mark) : null;
  } catch {
    return null;
  }
};
const writeMark = (mark: Mark) =>
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(mark));

// Only Back brings it back: a mark left by an earlier visit is ignored when
// the app loads afresh.
let backSinceLoad = false;
if (typeof window !== "undefined")
  window.addEventListener("popstate", () => {
    backSinceLoad = true;
    // Back onto a layer's leftover step at the marked place (say, the page
    // was reloaded with the drawer open): the app steps Back over it at once,
    // so the page the drawer was over is one further back.
    const state = entryState();
    const mark = readMark();
    const idx = entryIdx(state);
    if (
      state?.__veolmsOverlayHistoryEntry !== undefined &&
      mark?.path === window.location.pathname &&
      idx !== null &&
      mark.idx === idx
    )
      writeMark({ path: mark.path, idx: idx - 1 });
  });

/** Call on the drawer's step, just before replacing it with a link. */
export function markReopenNotificationsOnBack() {
  const idx = entryIdx(entryState());
  writeMark({
    path: window.location.pathname,
    idx: idx === null ? null : idx - 1,
  });
}

/** True once when Back has reached the page the drawer was over. */
export function takeReopenNotificationsOnBack(): boolean {
  if (!backSinceLoad) return false;
  const state = entryState();
  if (state?.__veolmsOverlayHistoryEntry !== undefined) return false;
  const mark = readMark();
  if (mark?.path !== window.location.pathname) return false;
  if (mark.idx !== entryIdx(state)) return false;
  sessionStorage.removeItem(STORAGE_KEY);
  return true;
}
