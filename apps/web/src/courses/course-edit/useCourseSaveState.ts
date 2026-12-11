import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

/** One save as a field reports it to the page's save state. */
export type ReportedSave =
  | "saving"
  | "saved"
  | {
      failed: true;
      /** Sends the failed value again; given only while the field holds it. */
      retry?: () => void;
    };

export type ReportSave = (key: string, state: ReportedSave) => void;

/**
 * How a field outside the parts' own save states (the certificate fields,
 * the two quiz switches) tells the top bar it saves. Outside the course
 * editor nothing listens. Plugin sections are not given it (call 18).
 */
export const CourseSaveReporterContext = createContext<ReportSave>(() => {});

/**
 * A field's way to report its saves under one key. When the field goes (the
 * certificate switch turned off), what it reported goes with it.
 */
export function useReportSave(key: string): (state: ReportedSave) => void {
  const reportSave = useContext(CourseSaveReporterContext);
  useEffect(() => () => reportSave(key, "saved"), [reportSave, key]);
  return useCallback(
    (state: ReportedSave) => reportSave(key, state),
    [reportSave, key],
  );
}

/** The saves fields reported, kept by the page. */
export function useCourseSaveReports(): {
  reports: Record<string, ReportedSave>;
  reportSave: ReportSave;
} {
  const [reports, setReports] = useState<Record<string, ReportedSave>>({});
  const reportSave = useCallback<ReportSave>((key, state) => {
    setReports((prev) => {
      if (state === "saved") {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }
      return prev[key] === state ? prev : { ...prev, [key]: state };
    });
  }, []);
  return { reports, reportSave };
}

/** One part's save state, as its footer pill showed it. */
export interface PartSave {
  status: "saving" | "saved" | "failed" | null;
  /**
   * Sends the part's held value again. Given only when the part failed and
   * the page still holds a value the server does not have.
   */
  retry?: () => Promise<void>;
}

export interface CourseSaveStateInput {
  /** False before the course exists: the slot then shows nothing. */
  courseExists: boolean;
  parts: PartSave[];
  /** Fields that report on their own (certificate fields, quiz switches). */
  reports: Record<string, ReportedSave>;
  /** Money changes waiting for their own Save (0, 1 or 2). */
  waiting: number;
  /** A "Save price" or "Save access" failed; its bar says why. */
  waitingSaveFailed: boolean;
}

export type CourseSaveKind = "saving" | "saved" | "failed" | "waiting" | "none";

export interface CourseSaveState {
  kind: CourseSaveKind;
  waiting: number;
  /** "Try again": sends again every failed value the page still holds. */
  retry?: () => void;
}

/**
 * The page's one save state: failed, then waiting, then saving, then saved.
 * A staged money change is never sent from here, only by its own Save.
 */
export function useCourseSaveState({
  courseExists,
  parts,
  reports,
  waiting,
  waitingSaveFailed,
}: CourseSaveStateInput): CourseSaveState {
  const retryingRef = useRef(false);
  if (!courseExists) return { kind: "none", waiting: 0 };

  const reported = Object.values(reports);
  const failedReports = reported.filter(
    (state): state is Extract<ReportedSave, { failed: true }> =>
      typeof state === "object",
  );
  const failed =
    waitingSaveFailed ||
    failedReports.length > 0 ||
    parts.some((part) => part.status === "failed");
  const saving =
    reported.includes("saving") ||
    parts.some((part) => part.status === "saving");

  if (failed) {
    const resends: Array<() => unknown> = [
      ...parts.flatMap((part) =>
        part.status === "failed" && part.retry ? [part.retry] : [],
      ),
      ...failedReports.flatMap((state) => (state.retry ? [state.retry] : [])),
    ];
    const retry =
      resends.length > 0
        ? () => {
            if (retryingRef.current) return;
            retryingRef.current = true;
            void Promise.allSettled(
              resends.map(async (resend) => resend()),
            ).finally(() => {
              retryingRef.current = false;
            });
          }
        : undefined;
    return { kind: "failed", waiting, retry };
  }
  if (waiting > 0) return { kind: "waiting", waiting };
  if (saving) return { kind: "saving", waiting };
  return { kind: "saved", waiting };
}
