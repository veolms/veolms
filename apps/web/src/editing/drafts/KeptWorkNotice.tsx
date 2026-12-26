import { ClockCounterClockwiseIcon as ClockCounterClockwise } from "@phosphor-icons/react/ClockCounterClockwise";
import { WarningIcon as Warning } from "@phosphor-icons/react/Warning";
import { Link } from "react-router";
import { Button } from "../../components/Button";
import { useEditorDrafts } from "./EditorDraftsProvider";
import { keptTime } from "./keptTime";
import type { KeptRecord } from "./types";
import { askFirst } from "../../shell/askFirst";

const askThrowAway = (throwAway: () => void) =>
  askFirst(
    {
      title: "Discard your unsaved changes?",
      description: "They can't be brought back.",
      confirmLabel: "Discard",
    },
    throwAway,
  );

const BAR =
  "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5 text-sm text-(--text)";
const CALM = `${BAR} border-(--border) bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]`;
const WARN = `${BAR} border-(--warning)/30 bg-(--warning)/10`;

function FieldList({ labels }: { labels: readonly string[] }) {
  if (labels.length === 0) return null;
  return (
    <details className="basis-full text-(--text-2) sm:basis-auto">
      <summary className="cursor-pointer underline-offset-2 hover:underline">
        What changed
      </summary>
      <ul className="m-0 mt-1 list-disc pl-5">
        {[...new Set(labels)].map((label) => (
          <li key={label}>{label}</li>
        ))}
      </ul>
    </details>
  );
}

export interface KeptLessonLink {
  /** "Lesson 3 'Streams'" */
  name: string;
  href: string;
}

export interface KeptWorkNoticeProps {
  /**
   * Course page: names a lesson and links to its Edit lesson page, or null
   * when the lesson no longer exists.
   */
  lessonLink?: (lessonId: string) => KeptLessonLink | null;
  /**
   * What the page is, in the notice's words ("quiz"). Defaults to the kind
   * of page: "lesson" or "course".
   */
  thing?: string;
}

/**
 * What the page says about work kept on this computer: changes put back
 * from before (Keep / Discard), changes someone saved over since (Use mine
 * / Keep theirs), the same page open in another tab, and, on the course
 * page, lessons whose own page holds kept work.
 */
export function KeptWorkNotice({
  lessonLink,
  thing: named,
}: KeptWorkNoticeProps) {
  const drafts = useEditorDrafts();
  if (!drafts?.ready) return null;
  const thing = named ?? (drafts.page === "lesson" ? "lesson" : "course");
  const time = drafts.offeredAt ? keptTime(drafts.offeredAt) : null;

  const offeredLabels = [...drafts.restored, ...drafts.pending.keys()].map(
    (slot) => drafts.labels.get(slot) ?? "",
  );
  const showRestored =
    drafts.answer === "open" && offeredLabels.length > 0 && time;
  const clashes = [...drafts.clashes.values()];
  const clashTime = clashes.length
    ? keptTime(Math.max(...clashes.map((record) => record.updatedAt)))
    : null;

  const byLesson = new Map<string, KeptRecord[]>();
  for (const record of drafts.elsewhere) {
    byLesson.set(record.lessonId, [
      ...(byLesson.get(record.lessonId) ?? []),
      record,
    ]);
  }

  return (
    <>
      {drafts.unavailable ? (
        <div role="status" className={WARN}>
          <Warning
            size={18}
            weight="bold"
            className="shrink-0 text-(--warning)"
            aria-hidden="true"
          />
          <p className="m-0 min-w-0 flex-1">
            {`This browser cannot keep unsaved changes to this ${thing}, so save them before you leave.`}
          </p>
        </div>
      ) : null}
      {drafts.otherTab ? (
        <div role="status" className={CALM}>
          <p className="m-0 min-w-0 flex-1">
            {`This ${thing} is also open in another tab.`}
          </p>
        </div>
      ) : null}
      {showRestored ? (
        <div role="status" className={CALM}>
          <ClockCounterClockwise
            size={18}
            weight="bold"
            className="shrink-0 text-(--accent-ink,var(--accent))"
            aria-hidden="true"
          />
          <p className="m-0 min-w-0 flex-1">
            {`Restored your unsaved changes from ${time}.`}
          </p>
          <FieldList labels={offeredLabels} />
          <Button className="h-8 px-3" onClick={drafts.keep}>
            Keep
          </Button>
          <Button
            className="h-8 px-3"
            variant="quiet"
            elevation="flat"
            onClick={() => askThrowAway(drafts.discard)}
          >
            Discard
          </Button>
        </div>
      ) : null}
      {clashes.length > 0 ? (
        <div role="status" className={WARN}>
          <Warning
            size={18}
            weight="bold"
            className="shrink-0 text-(--warning)"
            aria-hidden="true"
          />
          <p className="m-0 min-w-0 flex-1">
            {`Someone saved this ${thing} after your unsaved changes from ${clashTime}.`}
          </p>
          <FieldList labels={clashes.map((record) => record.label)} />
          <Button className="h-8 px-3" onClick={drafts.useMine}>
            Use mine
          </Button>
          <Button
            className="h-8 px-3"
            variant="quiet"
            elevation="flat"
            onClick={() => askThrowAway(() => drafts.keepTheirs(clashes))}
          >
            Keep theirs
          </Button>
        </div>
      ) : null}
      {[...byLesson].map(([lessonId, records]) => {
        const link = lessonLink?.(lessonId) ?? null;
        return (
          <div key={lessonId} role="status" className={CALM}>
            {link ? (
              <>
                <p className="m-0 min-w-0 flex-1">
                  {`${link.name} also has unsaved changes on its own page.`}
                </p>
                <Link
                  to={link.href}
                  className="inline-flex h-8 items-center rounded-lg px-3 font-semibold text-(--accent-ink,var(--accent)) hover:underline"
                >
                  Open
                </Link>
              </>
            ) : (
              <>
                <p className="m-0 min-w-0 flex-1">
                  {records.length > 1
                    ? `${records.map((record) => record.label).join(", ")} were deleted, so your unsaved changes to them can't be restored.`
                    : `${records[0]?.label ?? "A lesson"} was deleted, so your unsaved changes to it can't be restored.`}
                </p>
                <Button
                  className="h-8 px-3"
                  variant="quiet"
                  elevation="flat"
                  onClick={() =>
                    askThrowAway(() => drafts.forget(records, true))
                  }
                >
                  Discard
                </Button>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}
