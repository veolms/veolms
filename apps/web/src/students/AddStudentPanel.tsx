import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import { XIcon as X } from "@phosphor-icons/react/X";
import { useState } from "react";
import {
  studentCreateRequestSchema,
  type StudentCreateResponse,
} from "@veolms/contracts";
import { Button } from "../components/Button";
import { SidePanelHeader, UnsavedPanelGuard } from "../components/SidePanel";
import { useSavedPanel } from "../components/useSavedPanel";
import { useCourses } from "../services/courses";
import { useCreateStudent } from "../services/students";
import { secondaryButtonClassName } from "../team/TeamBits";
import {
  accessEndFromInput,
  CourseAccessFields,
  NO_END_DATE,
  FIELD_CLASS,
} from "./CourseAccessFields";
import { StudentAvatar } from "./StudentAvatar";
import { boxFooterClasses, boxMainClasses, StudentBox } from "./StudentBox";
import { fullDate } from "./studentDates";

const line = "border-(--border)";

type Field = "displayName" | "email" | "phoneNo" | "courseIds" | "form";

/**
 * Staff add a student by name and email (and a number, if they have one),
 * optionally with published courses. The account exists at once; the
 * student signs in later with the email and a code, and is sent a welcome
 * email saying so. Drawn in the Students page's `SidePanel`.
 */
export function AddStudentPanel({
  canGrantCourses,
  onCreated,
}: {
  canGrantCourses: boolean;
  onCreated: (student: StudentCreateResponse) => void;
}) {
  const panel = useSavedPanel();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [phoneNo, setPhoneNo] = useState("");
  const [courseIds, setCourseIds] = useState<string[]>([]);
  const [accessEnd, setAccessEnd] = useState<string | null>(null);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const createStudent = useCreateStudent();
  const [coursesField, setCoursesField] = useState<HTMLElement | null>(null);
  const [choosing, setChoosing] = useState(false);
  const courses = useCourses().data?.courses ?? [];

  const save = () => {
    if (courseIds.length > 0 && accessEnd === "") {
      setErrors({ courseIds: NO_END_DATE });
      return;
    }
    const parsed = studentCreateRequestSchema.safeParse({
      displayName,
      email,
      phoneNo: phoneNo.trim() ? phoneNo : null,
      ...(courseIds.length > 0
        ? { courseIds, validUntil: accessEndFromInput(accessEnd) }
        : {}),
    });
    if (!parsed.success) {
      const fieldErrors: Partial<Record<Field, string>> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        const key: Field =
          field === "displayName" || field === "email" || field === "phoneNo"
            ? field
            : field === "courseIds" || field === "validUntil"
              ? "courseIds"
              : "form";
        fieldErrors[key] ??= issue.message;
      }
      setErrors(fieldErrors);
      return;
    }

    setErrors({});
    createStudent.mutate(parsed.data, {
      onSuccess: (student) => {
        onCreated(student);
        panel.done();
      },
      onError: (error) => {
        const field: Field =
          error.code === "EMAIL_TAKEN"
            ? "email"
            : error.code === "PHONE_TAKEN" ||
                error.code === "INVALID_PHONE_NUMBER"
              ? "phoneNo"
              : error.code === "COURSE_NOT_GRANTABLE" ||
                  error.code === "INVALID_VALID_UNTIL"
                ? "courseIds"
                : "form";
        setErrors({
          [field]:
            error.message || "Could not add the student. Please try again.",
        });
      },
    });
  };

  const fieldError = (field: Field) =>
    errors[field] ? (
      <p
        id={`add-student-${field}-error`}
        role="alert"
        className="m-0 mt-1.5 text-xs text-(--danger)"
      >
        {errors[field]}
      </p>
    ) : null;

  const fieldProps = (field: Field) => ({
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": errors[field]
      ? `add-student-${field}-error`
      : undefined,
    className: FIELD_CLASS,
  });

  const name = displayName.trim();

  return (
    <>
      <UnsavedPanelGuard
        unsaved={
          Boolean(displayName.trim() || email.trim() || phoneNo.trim()) ||
          courseIds.length > 0 ||
          accessEnd !== null
        }
        allows={panel.allows}
        description="The student is not added yet. If you leave, what you filled in is lost."
      />
      <SidePanelHeader title="Add student" />
      <form
        noValidate
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">
          {/* The student as the list will show them, while you type. */}
          <div className="mb-5 flex items-center gap-3">
            {name ? (
              <StudentAvatar name={name} src={null} size={52} />
            ) : (
              <span
                aria-hidden="true"
                className="grid size-13 shrink-0 place-items-center rounded-full bg-(--surface-strong) text-(--muted)"
              >
                <UserPlus size={22} />
              </span>
            )}
            <div className="min-w-0">
              <p className="m-0 truncate text-lg/6 font-bold text-(--text)">
                {name || "New student"}
              </p>
              <p className="m-0 truncate text-[0.8125rem]/5 text-(--muted)">
                {email.trim() || "No email yet"}
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-4">
            <label className="flex flex-col">
              <span className="mb-1.5 text-xs font-semibold text-(--text-secondary)">
                Name
              </span>
              <input
                type="text"
                name="displayName"
                autoComplete="off"
                autoFocus
                required
                maxLength={100}
                placeholder="Ada Lovelace"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                {...fieldProps("displayName")}
              />
              {fieldError("displayName")}
            </label>

            <label className="flex flex-col">
              <span className="mb-1.5 text-xs font-semibold text-(--text-secondary)">
                Email
              </span>
              <input
                type="email"
                name="email"
                autoComplete="off"
                spellCheck={false}
                required
                placeholder="ada@example.com"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                {...fieldProps("email")}
              />
              <span className="mt-1.5 text-xs text-(--muted)">
                They get a welcome email and sign in with a one-time code. No
                password.
              </span>
              {fieldError("email")}
            </label>

            <label className="flex flex-col">
              <span className="mb-1.5 text-xs font-semibold text-(--text-secondary)">
                Phone number{" "}
                <span className="font-normal text-(--muted)">(optional)</span>
              </span>
              <input
                type="tel"
                name="phoneNo"
                autoComplete="off"
                inputMode="tel"
                placeholder="+91 98765 43210"
                value={phoneNo}
                onChange={(event) => setPhoneNo(event.target.value)}
                {...fieldProps("phoneNo")}
              />
              {fieldError("phoneNo")}
            </label>
          </div>

          {canGrantCourses ? (
            <div className="mt-4 flex flex-col">
              <span
                id="add-student-courses-label"
                className="mb-1.5 text-xs font-semibold text-(--text-secondary)"
              >
                Courses
              </span>
              <button
                ref={setCoursesField}
                type="button"
                onClick={() => setChoosing(true)}
                aria-haspopup="dialog"
                aria-labelledby="add-student-courses-label add-student-courses-value"
                className={`${FIELD_CLASS} flex cursor-pointer items-center justify-between gap-2`}
              >
                <span
                  id="add-student-courses-value"
                  className={courseIds.length > 0 ? "" : "text-(--muted)"}
                >
                  {courseIds.length > 0
                    ? `${courseIds.length} course${courseIds.length === 1 ? "" : "s"}`
                    : "Choose courses"}
                </span>
                <CaretDown size={16} aria-hidden="true" />
              </button>
              {courseIds.length > 0 ? (
                <ul className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0">
                  {courseIds.map((id) => {
                    const title =
                      courses.find((course) => course.id === id)?.title ??
                      "Course";
                    return (
                      <li
                        key={id}
                        className="flex max-w-full items-center gap-1 rounded-lg bg-(--surface-strong) py-1 pr-1 pl-2.5 text-xs font-semibold text-(--text)"
                      >
                        <span className="min-w-0 truncate">{title}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setCourseIds((ids) =>
                              ids.filter((other) => other !== id),
                            )
                          }
                          aria-label={`Remove ${title}`}
                          className="relative grid size-6 shrink-0 cursor-pointer place-items-center rounded-md border-0 bg-transparent text-(--muted) after:absolute after:-inset-2 hover:text-(--text)"
                        >
                          <X size={12} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              <span className="mt-1.5 text-xs text-(--muted)">
                {courseIds.length === 0
                  ? "You can also add them later."
                  : accessEnd === null
                    ? "Lifetime access."
                    : accessEnd
                      ? `Access until ${fullDate(accessEnd)}.`
                      : "No last day chosen yet."}
              </span>
              {fieldError("courseIds")}
              {choosing ? (
                <StudentBox
                  title="Courses"
                  anchor={coursesField}
                  onClose={() => setChoosing(false)}
                >
                  <div className="flex flex-col gap-3 px-4 py-3">
                    <CourseAccessFields
                      selectedIds={courseIds}
                      onSelectedIdsChange={setCourseIds}
                      accessEnd={accessEnd}
                      onAccessEndChange={(value) => {
                        setAccessEnd(value);
                        setErrors(({ courseIds: _, ...others }) => others);
                      }}
                      dateError={
                        errors.courseIds === NO_END_DATE
                          ? NO_END_DATE
                          : undefined
                      }
                    />
                  </div>
                  <div className={boxFooterClasses}>
                    <button
                      type="button"
                      className={boxMainClasses}
                      onClick={() => setChoosing(false)}
                    >
                      Done
                    </button>
                  </div>
                </StudentBox>
              ) : null}
            </div>
          ) : null}

          {errors.form ? (
            <p role="alert" className="mt-4 text-sm text-(--danger)">
              {errors.form}
            </p>
          ) : null}
        </div>

        <div
          className={`flex shrink-0 items-center justify-end gap-3 border-t p-4 ${line}`}
        >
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
              disabled={createStudent.isPending}
            >
              {createStudent.isPending ? "Adding…" : "Add student"}
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}
