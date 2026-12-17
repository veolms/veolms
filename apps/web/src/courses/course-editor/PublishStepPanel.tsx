import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import type { CourseValidationResponse } from "@veolms/contracts";
import type { CourseEditorStepId } from "../courseEditorRouting";
import { CourseEditSection } from "../course-edit/CourseEditSection";
import type { CoursePartFactData } from "../course-edit/CoursePartFacts";
import { PublishChecklist } from "../course-edit/publish/PublishChecklist";
import { PublishStateCard } from "../course-edit/publish/PublishStateCard";

export interface PublishStepPanelProps {
  isPublished: boolean;
  /** The server's check; undefined until it is fetched. */
  serverValidation: CourseValidationResponse | undefined;
  /** When the check was last read (ms), 0 before the first. */
  validationCheckedAt?: number;
  /** What the checklist's passing rows say (`partFact`). */
  factData: CoursePartFactData;
  /** What is in progress ("publish", "unpublish", "validate", …). */
  actionLoading: string | null;
  isValidating: boolean;
  /** Opens the "notify learners?" question, then publishes. */
  onPublish: () => void;
  /** Opens the "unpublish?" question. */
  onUnpublish: () => void;
  /** Saves what is pending and checks the course again. */
  onCheckAgain: () => void;
  /** Opens a part from its checklist row. */
  onOpenPart: (part: CourseEditorStepId) => void;
  /** Takes the author to the section or lesson a Curriculum problem names. */
  onGoToIssue?: (target: { sectionId?: string; lessonId?: string }) => void;
  /** Why the last publish was refused, if it was. */
  publishValidationError: string | null;
}

/**
 * The Publish part (spec §9): the state card with the one button that
 * changes it, the "Pre-publish checklist", and beside them the one fact
 * people miss about a published course.
 */
export function PublishStepPanel({
  isPublished,
  serverValidation,
  validationCheckedAt,
  factData,
  actionLoading,
  isValidating,
  onPublish,
  onUnpublish,
  onCheckAgain,
  onOpenPart,
  onGoToIssue,
  publishValidationError,
}: PublishStepPanelProps) {
  return (
    <div className="@container w-full min-w-0">
      <div className="grid items-start gap-4 @3xl:grid-cols-[minmax(0,1fr)_minmax(15rem,20rem)]">
        <div className="flex min-w-0 flex-col gap-4">
          <PublishStateCard
            isPublished={isPublished}
            validation={serverValidation}
            isValidating={isValidating}
            actionLoading={actionLoading}
            onPublish={onPublish}
            onUnpublish={onUnpublish}
            publishValidationError={publishValidationError}
          />
          <PublishChecklist
            validation={serverValidation}
            checkedAt={validationCheckedAt}
            isValidating={isValidating}
            checking={actionLoading === "validate" || isValidating}
            busy={actionLoading !== null && actionLoading !== "validate"}
            factData={factData}
            onCheckAgain={onCheckAgain}
            onOpenPart={onOpenPart}
            onGoToIssue={onGoToIssue}
          />
        </div>
        <CourseEditSection
          colour="slate"
          icon={Info}
          title="When you publish"
          purpose="What learners see from then on"
        >
          <p className="m-0 text-[calc(0.875rem*var(--le-scale,1))] leading-normal text-(--text)">
            After publishing, every saved change is live for learners.
          </p>
        </CourseEditSection>
      </div>
    </div>
  );
}
