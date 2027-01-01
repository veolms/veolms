/**
 * What the lesson list says about the copy of a lesson kept on this device,
 * read from the library a plugin registers. With none registered, or nothing
 * kept, it says nothing.
 */

import { CloudSlashIcon as CloudSlash } from "@phosphor-icons/react/CloudSlash";
import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import {
  getOfflineLibrary,
  subscribeOfflineLibrary,
  type OfflineLesson,
  type OfflineLibrary,
  type OfflineLibrarySnapshot,
} from "@veolms/web-core";
import { useCallback, useSyncExternalStore } from "react";

interface Index {
  byId: Map<string, OfflineLesson>;
  byNumber: Map<string, OfflineLesson>;
  courses: Set<string>;
}

// Made once for a snapshot, whatever the number of cards asking.
const indexes = new WeakMap<OfflineLibrarySnapshot, Index>();

function indexOf(snapshot: OfflineLibrarySnapshot): Index {
  let index = indexes.get(snapshot);
  if (!index) {
    index = { byId: new Map(), byNumber: new Map(), courses: new Set() };
    for (const copy of snapshot.lessons) {
      index.byId.set(copy.lessonId, copy);
      index.byNumber.set(`${copy.courseSlug}/${copy.lessonNumber}`, copy);
      index.courses.add(copy.courseSlug);
    }
    indexes.set(snapshot, index);
  }
  return index;
}

export interface LessonDeviceState {
  /** The words for the card's meta line; none for nothing to say. */
  label: string | null;
  /** There is no internet and no copy that plays: it cannot be opened. */
  blocked: boolean;
}

function describe(copy: OfflineLesson): string | null {
  switch (copy.state) {
    case "ready":
      return copy.playable ? "Downloaded" : null;
    case "waiting":
    case "downloading":
      return `Downloading ${Math.round(Math.max(0, Math.min(1, copy.progress)) * 100)}%`;
    case "paused":
      return "Paused";
    case "failed":
      return "Download failed";
    case "expired":
      return "Expired";
  }
}

/** One string, so that a card renders again only when its own words change. */
function read(
  library: OfflineLibrary,
  courseKey: string,
  lessonId: string | undefined,
  lessonNumber: number,
): string {
  const snapshot = library.getSnapshot();
  if (!snapshot.lessons.length) return "";
  const index = indexOf(snapshot);
  // By number only for a lesson without an id: lessons can have moved.
  const copy = lessonId
    ? index.byId.get(lessonId)
    : index.byNumber.get(`${courseKey}/${lessonNumber}`);
  const blocked =
    !navigator.onLine && !copy?.playable && index.courses.has(courseKey);
  const label = copy ? describe(copy) : null;
  return `${blocked ? "!" : ""}${label ?? (blocked ? "Not downloaded" : "")}`;
}

export function useLessonDeviceState(
  courseKey: string | undefined,
  lessonId: string | undefined,
  lessonNumber: number,
): LessonDeviceState {
  const library = useSyncExternalStore(
    subscribeOfflineLibrary,
    getOfflineLibrary,
    () => null,
  );
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!library || !courseKey) return () => undefined;
      const unsubscribe = library.subscribe(listener);
      window.addEventListener("online", listener);
      window.addEventListener("offline", listener);
      return () => {
        unsubscribe();
        window.removeEventListener("online", listener);
        window.removeEventListener("offline", listener);
      };
    },
    [library, courseKey],
  );
  const value = useSyncExternalStore(
    subscribe,
    () =>
      library && courseKey
        ? read(library, courseKey, lessonId, lessonNumber)
        : "",
    () => "",
  );
  const blocked = value.startsWith("!");
  return { label: value.slice(blocked ? 1 : 0) || null, blocked };
}

// The words go, to the icon alone, when the line has no room for them. Each
// width is what those words need.
function wordClasses(label: string) {
  if (label.startsWith("Downloading") || label.length > 11) {
    return "@max-[8rem]/device:sr-only";
  }
  return label.length > 7
    ? "@max-[6.25rem]/device:sr-only"
    : "@max-[4.5rem]/device:sr-only";
}

/**
 * The mark in a card's meta line. It takes only the room the line has left,
 * so it neither wraps the line nor pushes what else is on it.
 */
export function LessonDeviceMark({
  label,
  className,
}: {
  label: string;
  /** Keeps it clear of the card's buttons. */
  className: string;
}) {
  const Icon = label === "Not downloaded" ? CloudSlash : DownloadSimple;
  return (
    <span className="min-w-0 flex-1">
      <span className={`@container/device block overflow-hidden ${className}`}>
        <span className="flex items-center gap-1.5 whitespace-nowrap">
          <span
            className="size-[3px] shrink-0 rounded-full bg-current"
            aria-hidden="true"
          />
          <Icon size={14} className="shrink-0" aria-hidden="true" />
          <span className={wordClasses(label)}>
            <span className="sr-only">, </span>
            {label}
          </span>
        </span>
      </span>
    </span>
  );
}
