import { useState } from "react";
import { useGrantCourseAccess } from "../services/access";
import {
  accessEndFromInput,
  CourseAccessFields,
  NO_END_DATE,
} from "./CourseAccessFields";
import {
  boxFooterClasses,
  boxMainClasses,
  boxQuietClasses,
  StudentBox,
} from "./StudentBox";

/**
 * Staff open published courses for one student, lifetime or until a date.
 * Courses the student already holds, or lost and can get back with
 * Restore, are not offered. A box over the student's side panel.
 */
export function GrantCoursePanel({
  userId,
  studentName,
  heldCourseIds,
  anchor,
  onClose,
  onGranted,
}: {
  userId: string;
  studentName: string;
  heldCourseIds: readonly string[];
  /** The button the box opens at. */
  anchor: Element | null;
  onClose: () => void;
  onGranted: (count: number) => void;
}) {
  const [courseIds, setCourseIds] = useState<string[]>([]);
  const [accessEnd, setAccessEnd] = useState<string | null>(null);
  const [dateError, setDateError] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const grant = useGrantCourseAccess();
  // A partly failed grant leaves some courses held: they are no longer picked.
  const picked = courseIds.filter((id) => !heldCourseIds.includes(id));

  const save = () => {
    if (picked.length === 0) {
      setError("Pick at least one course.");
      return;
    }
    setError(null);
    if (accessEnd === "") {
      setDateError(NO_END_DATE);
      return;
    }
    grant.mutate(
      { userId, courseIds: picked, validUntil: accessEndFromInput(accessEnd) },
      {
        onSuccess: () => {
          onGranted(picked.length);
          onClose();
        },
        onError: (cause) =>
          setError(cause.message || "Could not give access. Please try again."),
      },
    );
  };

  return (
    <StudentBox
      title="Grant course access"
      anchor={anchor}
      onClose={onClose}
      unsaved={picked.length > 0 || accessEnd !== null}
      sending={grant.isPending}
    >
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="flex flex-col gap-3 px-4 py-3">
          <p className="m-0 text-xs text-(--muted)">
            Pick courses for {studentName}. No payment is taken.
          </p>
          <CourseAccessFields
            selectedIds={picked}
            onSelectedIdsChange={setCourseIds}
            excludedIds={heldCourseIds}
            accessEnd={accessEnd}
            onAccessEndChange={(value) => {
              setAccessEnd(value);
              setDateError(undefined);
            }}
            error={error ?? undefined}
            dateError={dateError}
          />
        </div>
        <div className={boxFooterClasses}>
          <button type="button" className={boxQuietClasses} onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className={boxMainClasses}
            disabled={grant.isPending || picked.length === 0}
          >
            {grant.isPending ? "Granting…" : "Grant access"}
          </button>
        </div>
      </form>
    </StudentBox>
  );
}
