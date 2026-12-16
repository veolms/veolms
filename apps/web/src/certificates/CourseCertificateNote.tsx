import { CERTIFICATE_COURSE_NOTE_MAX_LENGTH } from "@veolms/contracts/certificate";
import { useId, useRef, useState } from "react";

import { useReportSave } from "../courses/course-edit/useCourseSaveState";
import { useKeptValue } from "../editing/drafts";
import {
  useCourseCertificates,
  useUpdateCertificateSettings,
} from "../services/certificates";
import { certificateInputClass } from "./certificateUi";

/**
 * The course editor's "Line under the course title": what the certificate
 * prints under the course's name ("270+ hours of comprehensive backend
 * engineering coursework."). Left empty, the certificate writes one from
 * the course's length, shown as the placeholder. The line saves on leaving
 * the field; the top bar shows the save.
 */
export function CourseCertificateNote({
  courseId,
  disabled,
}: {
  courseId: string;
  disabled: boolean;
}) {
  const list = useCourseCertificates(courseId, "");
  const save = useUpdateCertificateSettings(courseId);
  const page = list.data?.pages[0];
  const saved = page?.courseNote ?? null;
  const automatic = page?.autoCourseNote ?? null;
  // What the person typed, or null to show the saved line.
  const [draft, setDraft] = useState<string | null>(null);
  const inputId = useId();
  const noteId = useId();
  const report = useReportSave("certificate-note");
  // True from a failed send until a send settles or the saved line is back.
  const failedRef = useRef(false);

  const send = (courseNote: string | null) => {
    report("saving");
    save.mutate(
      { courseNote },
      {
        onSuccess: () => {
          failedRef.current = false;
          setDraft(null);
          report("saved");
        },
        // The typed line is still in the field and can be sent again.
        onError: () => {
          failedRef.current = true;
          report({ failed: true, retry: () => send(courseNote) });
        },
      },
    );
  };

  const loading = page === undefined;
  const value = draft ?? saved ?? "";
  // Typed and not yet sent: kept on this computer and offered back.
  useKeptValue<string>({
    path: "certificate.note",
    label: "Certificate line",
    value,
    server: loading ? undefined : (saved ?? ""),
    apply: (next) => setDraft(next === (saved ?? "") ? null : next),
    enabled: list.error?.status !== 403,
  });

  if (list.error?.status === 403) return null;

  const changed = draft !== null && draft.trim() !== (saved ?? "");

  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor={inputId}
        className="text-[calc(0.84rem*var(--le-scale,1))] font-semibold text-(--text-secondary)"
      >
        Line under the course title
      </label>
      <div className="flex items-center gap-2">
        <input
          id={inputId}
          value={value}
          maxLength={CERTIFICATE_COURSE_NOTE_MAX_LENGTH}
          disabled={disabled || loading}
          placeholder={automatic ?? "Written from the course's length"}
          onChange={(event) => {
            setDraft(event.target.value);
            // A new line replaces the one that failed: the top bar keeps
            // "Save failed", without "Try again", until leaving the field
            // sends it.
            if (save.isError) {
              save.reset();
              report({ failed: true });
            }
          }}
          onBlur={() => {
            if (changed && !disabled) send(draft.trim() || null);
            else if (!changed && failedRef.current) {
              // Typed back to the saved line: nothing is left to send.
              failedRef.current = false;
              report("saved");
            }
          }}
          aria-describedby={noteId}
          className={`${certificateInputClass} h-10 min-w-0 flex-1 text-sm ${loading ? "animate-pulse" : ""}`}
        />
      </div>
      <p
        id={noteId}
        className={`m-0 text-[calc(0.78rem*var(--le-scale,1))] ${save.error ? "text-rose-500" : "text-(--muted)"}`}
      >
        {save.error
          ? save.error.message
          : saved
            ? "Printed under the course title on every certificate for this course. Clear it to use the line written from the course's length."
            : "Printed under the course title on the certificate. Left empty, the certificate uses the line shown in the box, written from the course's length."}
      </p>
    </div>
  );
}
