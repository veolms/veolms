import { useEffect } from "react";
import { useEditorDrafts, useKeptValue } from "../../editing/drafts";
import type { IncludeDraftItem } from "./editorLocalTypes";

interface IncludeWords {
  title: string;
  detail: string;
}

const PREFIX = "include:";

/** A highlight line's kept-work path. */
export const includePath = (id: string) => `${PREFIX}${id}`;

function KeptInclude({
  item,
  saved,
  onText,
  onDetail,
}: {
  item: IncludeDraftItem;
  saved: IncludeWords | undefined;
  onText: (id: string, text: string) => void;
  onDetail: (id: string, detail: string) => void;
}) {
  useKeptValue<IncludeWords>({
    path: includePath(item.id),
    label: `Highlight '${saved?.title || item.text}'`,
    value: { title: item.text, detail: item.detail ?? "" },
    server: saved,
    // Shown in the line's fields; leaving a field saves it as before.
    apply: (words) => {
      onText(item.id, words.title);
      onDetail(item.id, words.detail);
    },
  });
  return null;
}

/**
 * The Extras highlight lines being typed, kept on this computer until
 * their save (on leaving a field) lands. Kept work of a line that is gone
 * goes to the notice's "was deleted" line.
 */
export function KeptIncludes({
  items,
  saved,
  hydrated,
  onText,
  onDetail,
}: {
  items: readonly IncludeDraftItem[];
  saved: readonly { id: string; text: string; detail?: string | null }[];
  hydrated: boolean;
  onText: (id: string, text: string) => void;
  onDetail: (id: string, detail: string) => void;
}) {
  const drafts = useEditorDrafts();
  const pending = drafts?.pending;
  const setAside = drafts?.setAside;
  const ready = drafts?.ready ?? false;
  useEffect(() => {
    if (!hydrated || !ready || !pending || !setAside) return;
    const ids = new Set(items.map((item) => item.id));
    setAside(
      [...pending.values()].filter(
        (record) =>
          record.path.startsWith(PREFIX) &&
          !ids.has(record.path.slice(PREFIX.length)),
      ),
    );
  }, [hydrated, items, pending, ready, setAside]);

  return items
    .filter((item) => !item.isPendingCreation)
    .map((item) => {
      const server = saved.find((line) => line.id === item.id);
      return (
        <KeptInclude
          key={item.id}
          item={item}
          saved={
            hydrated && server
              ? { title: server.text, detail: server.detail ?? "" }
              : undefined
          }
          onText={onText}
          onDetail={onDetail}
        />
      );
    });
}
