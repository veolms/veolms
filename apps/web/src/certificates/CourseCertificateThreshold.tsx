import { useEffect, useId, useRef } from "react";

import { Button } from "../components/Button";
import { useReportSave } from "../courses/course-edit/useCourseSaveState";
import {
  useCourseCertificates,
  useUpdateCertificateSettings,
} from "../services/certificates";
import { useCourseEditor } from "../services/courses";
import { PassMarkMosaic } from "./PassMarkMosaic";

/**
 * The course editor's "completion required": the share of the course's
 * lessons a learner must finish to unlock the certificate. Unset, the
 * course uses the academy's share (Platform > Certificates). Learners who
 * already unlocked or hold one keep it whatever the new value. The share is
 * a lesson mosaic, one square per published lesson; it saves on its own
 * once the change settles, and the top bar shows the save.
 */
export function CourseCertificateThreshold({
  courseId,
  disabled,
}: {
  courseId: string;
  disabled: boolean;
}) {
  const list = useCourseCertificates(courseId, "");
  const save = useUpdateCertificateSettings(courseId);
  const saved = list.data?.pages[0]?.thresholdPercent;
  // The published lessons the server counts; the mosaic waits for them, so
  // it does not first show the academy-wide view. Without them (the
  // editor failed to load) it shows the 5% squares.
  const editor = useCourseEditor(courseId);
  // Their titles, in course order, name the mosaic's squares.
  const lessonTitles = editor.data
    ? editor.data.sections.flatMap((section) =>
        (section.lessons ?? [])
          .filter((lesson) => lesson.isPublished)
          .map((lesson) => lesson.title),
      )
    : null;
  const lessonCount = lessonTitles
    ? lessonTitles.length
    : editor.error
      ? 0
      : null;
  const source = list.data?.pages[0]?.thresholdSource;
  const labelId = useId();
  const noteId = useId();
  const report = useReportSave("certificate-threshold");
  // True from a failed send until a send settles or the saved share is back.
  const failedRef = useRef(false);
  // False once this field is going. The mosaic hands on a waiting change as it
  // goes, after the top bar already forgot this field: that save still runs,
  // but must not report "Saving…", whose end the field can no longer report.
  // (React clears this field's effects before the mosaic's.)
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const send = (thresholdPercent: number | null) => {
    if (!mountedRef.current) {
      save.mutate({ thresholdPercent });
      return;
    }
    report("saving");
    save.mutate(
      { thresholdPercent },
      {
        onSuccess: () => {
          failedRef.current = false;
          report("saved");
        },
        // The chosen share is still on the mosaic and can be sent again.
        onError: () => {
          failedRef.current = true;
          report({
            failed: true,
            retry:
              thresholdPercent === null
                ? undefined
                : () => send(thresholdPercent),
          });
        },
      },
    );
  };

  // Without the right to see the course's certificates, nothing to set.
  if (list.error?.status === 403) return null;

  return (
    <div className="flex flex-col gap-2">
      <span
        id={labelId}
        className="text-[calc(0.84rem*var(--le-scale,1))] font-semibold text-(--text-secondary)"
      >
        Completion required
      </span>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <PassMarkMosaic
          value={lessonCount === null ? null : (saved ?? null)}
          onCommit={(thresholdPercent) => {
            if (thresholdPercent !== saved) send(thresholdPercent);
            else if (failedRef.current) {
              // Back on the saved share after a failed save:
              // nothing is left to send.
              failedRef.current = false;
              save.reset();
              report("saved");
            }
          }}
          onTurnStart={() => {
            // A new change replaces the one that failed: the top bar keeps
            // "Save failed", without "Try again", until the change settles.
            if (failedRef.current) {
              save.reset();
              report({ failed: true });
            }
          }}
          labelledBy={labelId}
          describedBy={noteId}
          disabled={disabled}
          lessonCount={lessonCount}
          lessonTitles={lessonTitles ?? undefined}
        />
        {source === "course" ? (
          <Button
            variant="quiet"
            className="h-9 rounded-lg px-3 text-sm max-sm:h-11"
            // Not disabled while a save runs: a click within 0.6 s of a
            // change blurs the mosaic, whose save starts before the click lands.
            // The saves queue (one mutation scope), so this one goes last.
            disabled={disabled}
            onClick={() => send(null)}
          >
            Use the academy&apos;s
          </Button>
        ) : null}
      </div>
      <p
        id={noteId}
        className={`m-0 text-[calc(0.78rem*var(--le-scale,1))] ${save.error ? "text-rose-500" : "text-(--muted)"}`}
      >
        {save.error
          ? save.error.message
          : `${source === "academy" ? "The academy's share, set in Platform > Certificates; choose a share to give this course its own. " : "This course's own share. "}Learners unlock the certificate once they finish this share of the lessons (quizzes count when passed). Changing it never takes away one already unlocked.`}
      </p>
    </div>
  );
}
