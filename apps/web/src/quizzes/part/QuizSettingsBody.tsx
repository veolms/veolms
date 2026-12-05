import type { ReactNode } from "react";
import { NotepadIcon as Notepad } from "@phosphor-icons/react/Notepad";
import { PartTile } from "../../components/lesson-editor/PartTile";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";

/** Where a quiz is used: on the lesson, or in a Check yourself of its notes. */
export type QuizUsedIn =
  { kind: "lesson" } | { kind: "note"; onOpenNote: () => void };

function Section({
  title,
  aside,
  children,
}: {
  title?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`border-t px-4.5 py-3.5 ${LESSON_EDITOR_HAIRLINE}`}>
      {title ? (
        <div className="mb-2.5 flex items-center gap-2">
          <h3 className="m-0 flex-1 text-[0.8125rem] font-bold text-(--text)">
            {title}
          </h3>
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/**
 * "Quiz settings", the part look's panel: four headed blocks in order:
 * Where it stands (when the column is open), Who sees it, How it runs,
 * and Where it is used. Each block is left out when null.
 */
export function QuizSettingsBody({
  whereItStands,
  visibility,
  freePreview,
  rules,
  rulesStatus,
  usedIn,
  actions,
}: {
  /** Status, Preview and Publish changes while the right column is open. */
  whereItStands?: ReactNode;
  /** The "Quiz visibility" select. */
  visibility: ReactNode;
  freePreview: ReactNode;
  /** The delivery rules of a quiz on the lesson. */
  rules: ReactNode;
  /** How the last save of the rules went. */
  rulesStatus?: ReactNode;
  usedIn?: QuizUsedIn;
  /** Detach and Delete. */
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col pb-4">
      {whereItStands ? (
        <Section title="Where it stands">{whereItStands}</Section>
      ) : null}
      {visibility || freePreview ? (
        <Section title="Who sees it">
          <div className="grid gap-3">
            {visibility}
            {freePreview}
            <p className="m-0 text-xs text-(--muted)">
              Learners see the quiz only while it is published.
            </p>
          </div>
        </Section>
      ) : null}
      {rules ? (
        <Section title="How it runs" aside={rulesStatus}>
          {rules}
        </Section>
      ) : null}
      {usedIn ? (
        <Section title="Where it is used">
          {usedIn.kind === "lesson" ? (
            <div className="grid gap-0.5">
              <strong className="text-[0.84rem] text-(--text)">
                In this lesson
              </strong>
              <span className="text-[0.78rem] text-(--muted)">
                Learners take it from the lesson, and it counts toward their
                marks.
              </span>
            </div>
          ) : (
            <div className="grid gap-2">
              <div className="grid gap-0.5">
                <strong className="text-[0.84rem] text-(--text)">
                  In a note
                </strong>
                <span className="text-[0.78rem] text-(--muted)">
                  Shown inside the note as Check yourself. Up to 5 choice
                  questions.
                </span>
              </div>
              <div className="flex items-center gap-2 text-[0.8125rem] text-(--text-secondary)">
                <PartTile part="notes" size="sm" />
                <span className="flex-1">Notes</span>
                <button
                  type="button"
                  onClick={usedIn.onOpenNote}
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-[0.8125rem] font-semibold text-(--text-secondary) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
                >
                  <Notepad size={14} weight="bold" aria-hidden="true" />
                  Open the note
                </button>
              </div>
            </div>
          )}
        </Section>
      ) : null}
      {actions ? (
        <Section>
          <div className="flex flex-wrap gap-2">{actions}</div>
        </Section>
      ) : null}
    </div>
  );
}
