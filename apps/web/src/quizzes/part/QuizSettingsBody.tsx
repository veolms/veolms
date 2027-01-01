import type { ReactNode } from "react";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";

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
 * "Quiz settings", the part look's panel: the Required switch card first
 * (no heading; a lesson's quiz only), then headed blocks in order: Where it
 * stands (when the column is open), Who sees it and How it runs, then the
 * actions. Each block is left out when null.
 */
export function QuizSettingsBody({
  required,
  whereItStands,
  visibility,
  freePreview,
  rules,
  rulesStatus,
  actions,
}: {
  /** The Required switch card: the first block under the title. */
  required?: ReactNode;
  /** Status, Preview and Publish changes while the right column is open. */
  whereItStands?: ReactNode;
  /** The "Quiz visibility" select. */
  visibility: ReactNode;
  freePreview: ReactNode;
  /** The delivery rules of a quiz on the lesson. */
  rules: ReactNode;
  /** How the last save of the rules went. */
  rulesStatus?: ReactNode;
  /** Detach and Delete. */
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col pb-4">
      {required ? <div className="px-4.5 pb-3.5">{required}</div> : null}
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
      {actions ? (
        <Section>
          <div className="flex flex-wrap gap-2">{actions}</div>
        </Section>
      ) : null}
    </div>
  );
}
