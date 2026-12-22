import { useState } from "react";
import { Button } from "../components/Button";
import { SidePanelHeader, UnsavedPanelGuard } from "../components/SidePanel";
import { useSavedPanel } from "../components/useSavedPanel";
import { useGrantCourseAccess } from "../services/access";
import { secondaryButtonClassName } from "../team/TeamBits";
import { accessEndFromInput, CourseAccessFields } from "./CourseAccessFields";

const line = "border-(--border)";

/**
 * Staff open published courses for one student, lifetime or until a date.
 * Courses the student already holds, or lost and can get back with
 * Restore, are not offered. Drawn in the student's `SidePanel`, in place of
 * their details.
 */
export function GrantCoursePanel({
  userId,
  studentName,
  heldCourseIds,
  onBack,
  onGranted,
}: {
  userId: string;
  studentName: string;
  heldCourseIds: readonly string[];
  /** Goes back to the student. */
  onBack: () => void;
  onGranted: (count: number) => void;
}) {
  const panel = useSavedPanel(onBack);
  const [courseIds, setCourseIds] = useState<string[]>([]);
  const [accessEnd, setAccessEnd] = useState("");
  const [error, setError] = useState<string | null>(null);
  const grant = useGrantCourseAccess();

  const save = () => {
    if (courseIds.length === 0) {
      setError("Pick at least one course.");
      return;
    }
    setError(null);
    grant.mutate(
      { userId, courseIds, validUntil: accessEndFromInput(accessEnd) },
      {
        onSuccess: () => {
          onGranted(courseIds.length);
          panel.done();
        },
        onError: (cause) =>
          setError(cause.message || "Could not give access. Please try again."),
      },
    );
  };

  return (
    <>
      <UnsavedPanelGuard
        unsaved={courseIds.length > 0}
        allows={panel.allows}
        description="No course is granted yet. If you leave, what you picked is lost."
      />
      <SidePanelHeader title="Grant course access" />
      <form
        noValidate
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain p-5">
          <p className="m-0 text-xs text-(--muted)">
            Open published courses for {studentName}. No payment is taken.
          </p>
          <CourseAccessFields
            selectedIds={courseIds}
            onSelectedIdsChange={setCourseIds}
            excludedIds={heldCourseIds}
            accessEnd={accessEnd}
            onAccessEndChange={setAccessEnd}
            error={error ?? undefined}
          />
        </div>

        <div
          className={`flex shrink-0 items-center justify-between gap-3 border-t p-4 ${line}`}
        >
          <p className="min-w-0 truncate text-xs text-(--muted)">
            {courseIds.length > 0
              ? `${courseIds.length} course${courseIds.length === 1 ? "" : "s"} · ${accessEnd ? `until ${accessEnd}` : "lifetime"}`
              : "Choose courses to open"}
          </p>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              className={secondaryButtonClassName}
              onClick={panel.cancel}
            >
              Cancel
            </button>
            <Button
              type="submit"
              elevation="flat"
              motion="static"
              disabled={grant.isPending || courseIds.length === 0}
            >
              {grant.isPending ? "Granting…" : "Grant access"}
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}
