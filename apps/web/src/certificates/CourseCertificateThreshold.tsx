import { CERTIFICATE_MIN_THRESHOLD_PERCENT } from "@veolms/contracts/certificate";
import { useId, useState } from "react";

import { Button } from "../components/Button";
import { useReportSave } from "../courses/course-edit/useCourseSaveState";
import {
  useCourseCertificates,
  useUpdateCertificateSettings,
} from "../services/certificates";

/**
 * The course editor's "completion required": the share of the course's
 * lessons a learner must finish to unlock the certificate. Unset, the
 * course uses the academy's share (Platform > Certificates). Learners who
 * already unlocked or hold one keep it whatever the new value. A typed
 * share saves on leaving the field; the top bar shows the save.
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
  const source = list.data?.pages[0]?.thresholdSource;
  // What the person typed, or null to show the saved value.
  const [draft, setDraft] = useState<string | null>(null);
  const inputId = useId();
  const noteId = useId();
  const report = useReportSave("certificate-threshold");

  const send = (thresholdPercent: number | null) => {
    report("saving");
    save.mutate(
      { thresholdPercent },
      {
        onSuccess: () => {
          setDraft(null);
          report("saved");
        },
        // A typed share is still in the field and can be sent again.
        onError: () =>
          report({
            failed: true,
            retry:
              thresholdPercent === null
                ? undefined
                : () => send(thresholdPercent),
          }),
      },
    );
  };

  // Without the right to see the course's certificates, nothing to set.
  if (list.error?.status === 403) return null;
  const value = draft ?? (saved === undefined ? "" : String(saved));
  const loading = saved === undefined;

  const number = Number(value);
  const valid =
    loading ||
    (value.trim() !== "" &&
      Number.isInteger(number) &&
      number >= CERTIFICATE_MIN_THRESHOLD_PERCENT &&
      number <= 100);
  const changed = !loading && draft !== null && number !== saved;

  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor={inputId}
        className="text-[0.84rem] font-semibold text-(--text-secondary)"
      >
        Completion required
      </label>
      <div className="flex items-center gap-2">
        <input
          id={inputId}
          type="number"
          inputMode="numeric"
          min={CERTIFICATE_MIN_THRESHOLD_PERCENT}
          max={100}
          step={1}
          value={value}
          disabled={disabled || saved === undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            // A new value replaces the one that failed.
            if (save.isError) {
              save.reset();
              report("saved");
            }
          }}
          onBlur={() => {
            if (changed && valid && !disabled) send(number);
          }}
          aria-invalid={!valid}
          aria-describedby={noteId}
          className={`h-10 w-20 rounded-lg border max-sm:h-11 border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] px-3 text-center text-[0.9rem] font-semibold text-(--text) outline-none focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20 aria-invalid:border-rose-500 ${loading ? "animate-pulse" : ""}`}
        />
        <span className="text-[0.86rem] font-bold text-(--text)">
          % of lessons
        </span>
        {!changed && source === "course" ? (
          <Button
            variant="quiet"
            className="ml-auto h-9 rounded-lg px-3 text-sm"
            disabled={save.isPending || disabled}
            onClick={() => send(null)}
          >
            Use the academy&apos;s
          </Button>
        ) : null}
      </div>
      <p
        id={noteId}
        className={`m-0 text-[0.78rem] ${!valid || save.error ? "text-rose-500" : "text-(--muted)"}`}
      >
        {!valid
          ? `Enter a whole number from ${CERTIFICATE_MIN_THRESHOLD_PERCENT} to 100.`
          : save.error
            ? save.error.message
            : `${source === "academy" ? "The academy's share, set in Platform > Certificates; enter a number to give this course its own. " : "This course's own share. "}Learners unlock the certificate once they finish this share of the lessons (quizzes count when passed). Changing it never takes away one already unlocked.`}
      </p>
    </div>
  );
}
