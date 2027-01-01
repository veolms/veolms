import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import {
  IncludeIconTile,
  includeLineWords,
} from "../../course-editor/CourseIncludesEditor";
import type { IncludeDraftItem } from "../../course-editor/editorLocalTypes";

/** The Extras part's right panel: its name and tile. */
export const INCLUDES_PANEL = {
  title: "On the course page",
  tile: { colour: "green", icon: ListChecks },
} as const;

/**
 * The Extras part's right panel (spec §9): the "This course includes" box
 * as learners see it on the course page, with the lines being edited.
 */
export function IncludesPanel({
  items,
  videoWords,
  accessTitle,
}: {
  items: IncludeDraftItem[];
  videoWords: { title: string; detail: string };
  accessTitle: string | null;
}) {
  return (
    <section
      aria-labelledby="includes-panel-title"
      className="le-card flex flex-col gap-4 rounded-xl bg-(--surface) px-4 py-4"
    >
      <h3
        id="includes-panel-title"
        className="m-0 text-[calc(1rem*var(--le-scale,1))] leading-tight font-bold text-(--text)"
      >
        This course includes
      </h3>
      {items.length === 0 ? (
        <p className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] leading-normal text-(--le-text-2)">
          Nothing listed yet. Learners see no list until a line is added.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-4 p-0">
          {items.map((item) => {
            const { title, detail } = includeLineWords(
              item,
              videoWords,
              accessTitle,
            );
            return (
              <li key={item.id} className="flex min-w-0 items-start gap-3.5">
                <IncludeIconTile icon={item.icon} color={item.color} />
                <span className="flex min-w-0 flex-col gap-0.5 pt-0.5">
                  <span className="text-[calc(0.9375rem*var(--le-scale,1))] leading-snug font-semibold text-(--text)">
                    {title || "Untitled line"}
                  </span>
                  {detail ? (
                    <span className="text-[calc(0.8125rem*var(--le-scale,1))] leading-snug text-(--le-text-2)">
                      {detail}
                    </span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
