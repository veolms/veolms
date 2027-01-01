import {
  MARKETING_PREHEADER_MAX,
  MARKETING_SUBJECT_MAX,
  MARKETING_THEME_COLORS,
  marketingBlockSchema,
  type MarketingBlock,
  type MarketingEmailContent,
} from "@veolms/contracts";

import { fieldClass } from "../workshops/workshopHelpers";
import { MarketingBlockEditor } from "./MarketingBlockEditor";
import { PictureOwnerContext } from "./MarketingImageField";
import { MarketingDesignPanel } from "./MarketingDesignPanel";
import { blockLabel } from "./marketingHelpers";
import { EditorCard, FieldLabel } from "./marketingUi";

/** The first thing that stops the blocks from saving, in plain words. */
export function blockProblem(blocks: readonly MarketingBlock[]): string | null {
  for (const [index, block] of blocks.entries()) {
    const parsed = marketingBlockSchema.safeParse(block);
    if (!parsed.success) {
      const message = parsed.error.issues[0]?.message ?? "Finish this block";
      return `${blockLabel(block)} (block ${index + 1}): ${message.replace(/^Invalid.*$/u, "finish this block")}`;
    }
  }
  return null;
}

const SUBJECT_WORDS = [
  ["{first_name}", "First name"],
  ["{academy_name}", "Academy name"],
] as const;
const COURSE_WORD = ["{course_title}", "Course name"] as const;

/** An email's words and look: the same for a campaign, an automation and a template. */
export function EmailFields({
  id,
  ownerId,
  value,
  onChange,
  aboutCourse = false,
}: {
  /** Before each field's id. */
  id: string;
  /** The email or template being written. */
  ownerId: string;
  value: MarketingEmailContent;
  onChange: (changes: Partial<MarketingEmailContent>) => void;
  /** Whether it is about a course: its name and link can be used. */
  aboutCourse?: boolean;
}) {
  const { subject, preheader, blocks, design } = value;
  const insert = (token: string) =>
    onChange({
      subject:
        `${subject}${subject.endsWith(" ") || !subject ? "" : " "}${token}`.slice(
          0,
          MARKETING_SUBJECT_MAX,
        ),
    });
  return (
    <>
      <EditorCard title="Inbox">
        <div className="min-w-0">
          <FieldLabel
            htmlFor={`${id}-subject`}
            hint={`${subject.length}/${MARKETING_SUBJECT_MAX}`}
          >
            Subject line
          </FieldLabel>
          <input
            id={`${id}-subject`}
            type="text"
            value={subject}
            maxLength={MARKETING_SUBJECT_MAX}
            onChange={(event) => onChange({ subject: event.target.value })}
            placeholder="Hi {first_name}, our new course is open"
            className={`${fieldClass} w-full`}
          />
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] text-(--muted)">Insert:</span>
            {[...SUBJECT_WORDS, ...(aboutCourse ? [COURSE_WORD] : [])].map(
              ([token, label]) => (
                <button
                  key={token}
                  type="button"
                  onClick={() => insert(token)}
                  className="min-h-7 cursor-pointer rounded-md border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-transparent px-2 text-[12px] font-semibold text-(--text) hover:border-(--accent)/40 hover:text-(--accent)"
                >
                  {label}
                </button>
              ),
            )}
          </div>
        </div>
        <div className="min-w-0">
          <FieldLabel htmlFor={`${id}-preheader`} optional>
            Preview text
          </FieldLabel>
          <input
            id={`${id}-preheader`}
            type="text"
            value={preheader}
            maxLength={MARKETING_PREHEADER_MAX}
            onChange={(event) => onChange({ preheader: event.target.value })}
            placeholder="The grey line after the subject"
            className={`${fieldClass} w-full`}
          />
        </div>
      </EditorCard>

      <EditorCard title="Content">
        <PictureOwnerContext.Provider value={ownerId}>
          <MarketingBlockEditor
            blocks={blocks}
            onChange={(next) => onChange({ blocks: next })}
            aboutCourse={aboutCourse}
            accentColor={
              design.accent ?? MARKETING_THEME_COLORS[design.theme].accent
            }
          />
        </PictureOwnerContext.Provider>
      </EditorCard>

      <EditorCard title="Design">
        <MarketingDesignPanel
          design={design}
          onChange={(next) => onChange({ design: next })}
        />
      </EditorCard>
    </>
  );
}
