import { useSyncExternalStore } from "react";

export interface ScheduleNote {
  id: number;
  text: string;
  icon: "clock" | "check" | "trash" | "file";
  action?: { label: string; run: (openChat: (roomId: string) => void) => void };
  /**
   * A message still going to the server: the note says how far its files
   * are, and `text` only once the server has it.
   */
  upload?: { clientId: string };
}

let note: ScheduleNote | null = null;
let count = 0;
/** The list is open: the note stands in it, not over the message box. */
let listOpen = false;
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The one small message about messages for later; a new one replaces it. */
export function showScheduleNote(next: Omit<ScheduleNote, "id">) {
  count += 1;
  note = { ...next, id: count };
  changed();
}

export function hideScheduleNote(id?: number) {
  if (!note || (id !== undefined && note.id !== id)) return;
  note = null;
  changed();
}

export function setScheduleListOpen(open: boolean) {
  listOpen = open;
  changed();
}

export function useScheduleNote(place: "list" | "chat"): ScheduleNote | null {
  return useSyncExternalStore(
    subscribe,
    () => ((place === "list") === listOpen ? note : null),
    () => null,
  );
}
