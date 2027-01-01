import { useId, useState } from "react";
import type { CodingExerciseKind, CodingLanguage } from "@veolms/contracts";
import { Button } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { ThemedSelect } from "../../ThemedSelect";
import { getApiError } from "../../lib/api-error";
import { useCreateCodingExercise } from "../../services/coding-practice";
import { usePushLabAdd } from "./labAddStep";
import { FIELD, FOCUS_RING, KIND_LABELS, SELECT_TRIGGER } from "../shared/ui";

const LANGUAGES: readonly (readonly [CodingLanguage, string])[] = [
  ["javascript", "JavaScript"],
  ["typescript", "TypeScript"],
];

/** Two or more choices side by side (radio buttons that look like a switch). */
function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <span className="text-xs font-semibold text-(--text-secondary)">
        {label}
      </span>
      <div
        role="radiogroup"
        aria-label={label}
        className="flex h-10 gap-1 rounded-[10px] bg-[color-mix(in_srgb,var(--text)_6%,transparent)] p-1"
      >
        {options.map(([option, text]) => {
          const checked = option === value;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={checked}
              onClick={() => onChange(option)}
              className={`min-w-0 flex-1 cursor-pointer rounded-lg px-3 text-sm! font-semibold! transition-colors ${FOCUS_RING} ${
                checked
                  ? "bg-(--surface) text-(--text) shadow-sm"
                  : "text-(--text-secondary) hover:text-(--text)"
              }`}
            >
              {text}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The Practice part's create form (New lab on the Edit lesson page): a
 * title, a type and a language. Also the notes' New lab, which makes a lab
 * that lives only in the notes.
 */
export function NewQuestionForm({
  courseId,
  lessonId,
  onCreated,
  onCancel,
  noun = "question",
  noteOnly = false,
}: {
  courseId: string;
  lessonId: string;
  /** The new exercise, and its assignment on this lesson. */
  onCreated: (exerciseId: string, assignmentId: string | null) => void;
  onCancel: () => void;
  /** What the form calls one: "lab" in the Practice part and the notes. */
  noun?: "question" | "lab";
  /** Made from a note: learners find it only in the note. */
  noteOnly?: boolean;
}) {
  const ids = useId();
  const create = useCreateCodingExercise(courseId);
  const pushLabAdd = usePushLabAdd();
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<CodingExerciseKind>("function");
  const [language, setLanguage] = useState<CodingLanguage>("javascript");
  return (
    <form
      className="grid gap-4 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)] p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim()) return;
        create.mutate(
          {
            lessonId,
            title: title.trim(),
            kind,
            language,
            ...(noteOnly ? { noteOnly: true } : {}),
          },
          {
            onSuccess: (exercise) => {
              pushLabAdd(exercise);
              onCreated(
                exercise.id,
                exercise.assignments.find(
                  (assignment) => assignment.lessonId === lessonId,
                )?.id ?? null,
              );
            },
          },
        );
      }}
    >
      <label
        className="grid gap-1.5 text-xs font-semibold text-(--text-secondary)"
        htmlFor={`${ids}-title`}
      >
        {noun === "lab" ? "Lab title" : "Question title"}
        <input
          id={`${ids}-title`}
          autoFocus
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={160}
          placeholder="e.g. Build an event emitter"
          className={`${FIELD} h-10`}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5 text-xs font-semibold text-(--text-secondary)">
          Type
          <ThemedSelect<CodingExerciseKind>
            triggerClassName={SELECT_TRIGGER}
            value={kind}
            onValueChange={setKind}
            options={
              Object.entries(KIND_LABELS) as [CodingExerciseKind, string][]
            }
            ariaLabel={`Type of ${noun}`}
          />
        </label>
        <Segmented
          label="Language"
          value={language}
          options={LANGUAGES}
          onChange={setLanguage}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={!title.trim() || create.isPending}>
          {create.isPending ? <LoadingSpinnerIcon size={16} /> : null}
          Create and write it
        </Button>
        <Button
          type="button"
          variant="quiet"
          elevation="flat"
          onClick={onCancel}
        >
          Cancel
        </Button>
        <span className="text-xs text-(--muted)">
          {noteOnly
            ? "It starts blank. Learners find it only in this note once you publish it."
            : "It starts blank. Learners see it on this lecture once you publish it."}
        </span>
      </div>
      {create.error ? (
        <p role="alert" className="text-sm text-(--code-fail)">
          {getApiError(create.error).message}
        </p>
      ) : null}
    </form>
  );
}
