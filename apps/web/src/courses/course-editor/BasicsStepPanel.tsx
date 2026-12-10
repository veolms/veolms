import type {
  LazyExoticComponent,
  ReactNode,
  RefObject,
  Dispatch,
  SetStateAction,
} from "react";
import { CourseDescriptionEditor } from "../CourseDescriptionEditor";
import { CourseThumbnailRow, CourseTrailerRow } from "./CoursePreviewMedia";
import type { DelayedRemoval } from "../course-edit/useDelayedRemoval";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { SlidersHorizontalIcon as SlidersHorizontal } from "@phosphor-icons/react/SlidersHorizontal";
import { TextAlignLeftIcon as TextAlignLeft } from "@phosphor-icons/react/TextAlignLeft";
import { TextTIcon as TextT } from "@phosphor-icons/react/TextT";
import { XIcon as X } from "@phosphor-icons/react/X";
import { SettingsToggle } from "../../settings/SettingsControls";
import type {
  UseMutationResult,
  RefetchOptions,
  QueryObserverResult,
} from "@tanstack/react-query";
import {
  type BasicsFieldKey,
  BasicsFieldStatusIndicator,
} from "./statusIndicators";
import { Notice } from "../../components/lesson-editor/Notice";
import { SettingRow } from "../../components/lesson-editor/SettingRow";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";
import {
  ClosedSettingsSection,
  CourseEditSection,
  SWITCH_PHONE_TOUCH,
} from "../course-edit/CourseEditSection";
import type { ApiError } from "../../lib/api-error";

export interface BasicsStepPanelProps {
  isEditing: boolean;
  showTitleTooltip: boolean;
  isDownstreamUnlocked: boolean;
  isInitialCourseCreationPending: boolean;
  titleInputRef: RefObject<HTMLInputElement | null>;
  setShowTitleTooltip: Dispatch<SetStateAction<boolean>>;
  getBasicsFieldDisplayStatus: (
    fieldKey: BasicsFieldKey,
  ) => "saving" | "saved" | "failed" | null;
  currentCourseId: string | null;
  courseTitle: string;
  setCourseTitle: (title: string) => void;
  clearBasicsFieldStatus: (fieldKey: BasicsFieldKey) => void;
  currentCourseIdRef: RefObject<string | null>;
  cancelTitleCreationDebounce: () => void;
  titleCreationDebounceTimerRef: RefObject<NodeJS.Timeout | null>;
  persistBasicsField: (
    fieldKey:
      "title" | "shortDescription" | "courseDescription" | "instructorAlias",
  ) => Promise<
    | {
        id: string;
        version: number;
        title: string;
        instructorAlias?: string | null;
      }
    | undefined
  >;
  createCourseMutation: UseMutationResult<
    {
      id: string;
      slug: string;
      title: string;
      version: number;
      instructorAlias?: string | null | undefined;
    },
    ApiError,
    {
      title: string;
      shortDescription?: string | null | undefined;
      description?: string | null | undefined;
      categoryId?: string | null | undefined;
      difficulty?: "beginner" | "intermediate" | "advanced" | null | undefined;
      difficultyLevel?:
        "beginner" | "intermediate" | "advanced" | null | undefined;
      thumbnailMediaId?: string | null | undefined;
      trailerMediaId?: string | null | undefined;
      instructorAlias?: string | null | undefined;
    },
    unknown
  >;
  shortDescription: string;
  setShortDescription: (shortDescription: string) => void;
  courseDescription: string;
  setCourseDescription: (description: string) => void;
  instructorAlias: string;
  setInstructorAlias: (instructorAlias: string) => void;
  showInstructorName: boolean;
  isBasicsControlSaving: (controlKey: string) => boolean;
  handleShowInstructorNameChange: (nextValue: boolean) => Promise<void>;
  thumbnailInputRef: RefObject<HTMLInputElement | null>;
  isBasicsSaving: boolean;
  isThumbnailBusy: boolean;
  handleThumbnailFileSelect: (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => Promise<void>;
  thumbnail: string | null;
  triggerThumbnailUpload: () => void;
  /** Uploads and saves an image as the thumbnail (a dropped file). */
  uploadThumbnailFile: (file: File) => Promise<void>;
  /** The thumbnail upload's percent while the file is sent; null otherwise. */
  thumbnailUploadPercent: number | null;
  /** Present while a thumbnail upload runs: stops it. */
  cancelThumbnailUpload?: () => void;
  /** Present after a failed thumbnail upload whose file is held. */
  retryThumbnailUpload?: () => void;
  thumbnailUploadError: string | null;
  /** Clears the course's trailer. */
  handleRemoveTrailer: () => Promise<void>;
  /** Removes the trailer behind the Undo message (useDelayedRemoval). */
  removeLater: DelayedRemoval["remove"];
  /** The banner's row, between the thumbnail and the trailer. */
  bannerUpload?: ReactNode;
  LessonVideoUpload: LazyExoticComponent<
    typeof import("../lesson-video-upload/LessonVideoUpload").LessonVideoUpload
  >;
  editorData:
    | {
        course: {
          id: string;
          slug: string;
          title: string;
          status: "draft" | "published" | "archived";
          creatorId: string | null;
          version: number;
          createdAt: string;
          updatedAt: string;
          shortDescription?: string | null | undefined;
          description?: string | null | undefined;
          difficulty?:
            "beginner" | "intermediate" | "advanced" | null | undefined;
          categoryId?: string | null | undefined;
          thumbnailMediaId?: string | null | undefined;
          thumbnailUrl?: string | null | undefined;
          thumbnailSrcSet?:
            { url: string; width: number; height: number }[] | undefined;
          trailerMediaId?: string | null | undefined;
          instructorAlias?: string | null | undefined;
          publishedAt?: string | null | undefined;
          totalSections?: number | undefined;
          totalLessons?: number | undefined;
          totalDurationSeconds?: number | undefined;
        };
        sections: {
          id: string;
          title: string;
          position: number;
          lessons?:
            | {
                id: string;
                title: string;
                contentType: "video" | "audio" | "image" | "document" | "quiz";
                position: number;
                isPreview: boolean;
                isPublished: boolean;
                description?: string | null | undefined;
                contentMediaId?: string | null | undefined;
                durationSeconds?: number | undefined;
                resources?:
                  | {
                      id: string;
                      mediaAssetId: string;
                      title: string;
                      mediaAsset?:
                        | {
                            originalFilename: string;
                            mimeType: string;
                            sizeBytes: number;
                            status:
                              | "uploading"
                              | "uploaded"
                              | "processing"
                              | "ready"
                              | "failed";
                          }
                        | undefined;
                    }[]
                  | undefined;
              }[]
            | undefined;
        }[];
        accessRules?:
          | {
              id: string;
              accessType: "everyone" | "restricted";
              durationType: "lifetime" | "fixed_duration" | "custom_expiration";
              durationDays?: number | null | undefined;
            }
          | null
          | undefined;
        pricing?:
          | {
              id: string;
              pricingType: "free" | "paid";
              price: number;
              currency: string;
              salePrice?: number | null | undefined;
              showDiscountBadge?: boolean | undefined;
            }
          | null
          | undefined;
        settings?:
          | {
              id: string;
              allowQa: boolean;
              allowComments: boolean;
              allowDownloads: boolean;
              allowNotes: boolean;
              certificateEnabled: boolean;
              showInstructorName: boolean;
              language: string;
              estimatedDuration?: number | null | undefined;
            }
          | null
          | undefined;
        includes?:
          | {
              id: string;
              text: string;
              position: number;
              detail?: string | null | undefined;
              icon?: string | null | undefined;
              color?: string | null | undefined;
              kind?: "custom" | "video" | "access" | undefined;
            }[]
          | undefined;
      }
    | undefined;
  handleTrailerMediaAttached: (mediaAssetId: string) => Promise<boolean>;
  refetchEditor: (options?: RefetchOptions) => Promise<
    QueryObserverResult<
      {
        course: {
          id: string;
          slug: string;
          title: string;
          status: "draft" | "published" | "archived";
          creatorId: string | null;
          version: number;
          createdAt: string;
          updatedAt: string;
          shortDescription?: string | null | undefined;
          description?: string | null | undefined;
          difficulty?:
            "beginner" | "intermediate" | "advanced" | null | undefined;
          categoryId?: string | null | undefined;
          thumbnailMediaId?: string | null | undefined;
          thumbnailUrl?: string | null | undefined;
          thumbnailSrcSet?:
            { url: string; width: number; height: number }[] | undefined;
          trailerMediaId?: string | null | undefined;
          instructorAlias?: string | null | undefined;
          publishedAt?: string | null | undefined;
          totalSections?: number | undefined;
          totalLessons?: number | undefined;
          totalDurationSeconds?: number | undefined;
        };
        sections: {
          id: string;
          title: string;
          position: number;
          lessons?:
            | {
                id: string;
                title: string;
                contentType: "video" | "audio" | "image" | "document" | "quiz";
                position: number;
                isPreview: boolean;
                isPublished: boolean;
                description?: string | null | undefined;
                contentMediaId?: string | null | undefined;
                durationSeconds?: number | undefined;
                resources?:
                  | {
                      id: string;
                      mediaAssetId: string;
                      title: string;
                      mediaAsset?:
                        | {
                            originalFilename: string;
                            mimeType: string;
                            sizeBytes: number;
                            status:
                              | "uploading"
                              | "uploaded"
                              | "processing"
                              | "ready"
                              | "failed";
                          }
                        | undefined;
                    }[]
                  | undefined;
              }[]
            | undefined;
        }[];
        accessRules?:
          | {
              id: string;
              accessType: "everyone" | "restricted";
              durationType: "lifetime" | "fixed_duration" | "custom_expiration";
              durationDays?: number | null | undefined;
            }
          | null
          | undefined;
        pricing?:
          | {
              id: string;
              pricingType: "free" | "paid";
              price: number;
              currency: string;
              salePrice?: number | null | undefined;
              showDiscountBadge?: boolean | undefined;
            }
          | null
          | undefined;
        settings?:
          | {
              id: string;
              allowQa: boolean;
              allowComments: boolean;
              allowDownloads: boolean;
              allowNotes: boolean;
              certificateEnabled: boolean;
              showInstructorName: boolean;
              language: string;
              estimatedDuration?: number | null | undefined;
            }
          | null
          | undefined;
        includes?:
          | {
              id: string;
              text: string;
              position: number;
              detail?: string | null | undefined;
              icon?: string | null | undefined;
              color?: string | null | undefined;
              kind?: "custom" | "video" | "access" | undefined;
            }[]
          | undefined;
      },
      ApiError
    >
  >;
}

/** A text field of the Basics part: the kit's field on a card. */
const BASICS_FIELD =
  "le-field w-full rounded-[10px] px-3.5 text-(--text) text-[0.875rem] outline-none placeholder:text-(--le-text-4) disabled:cursor-not-allowed disabled:opacity-60";

/** A field's name over it, "required" after it and its count at the right. */
function FieldLabel({
  htmlFor,
  label,
  required = false,
  count,
  status,
}: {
  htmlFor: string;
  label: string;
  required?: boolean;
  count?: string;
  status?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex min-w-0 items-center gap-2">
        <label
          htmlFor={htmlFor}
          className="text-[0.84375rem] font-semibold text-(--text)"
        >
          {label}
        </label>
        {required ? (
          <span className="text-xs text-(--le-text-3)">required</span>
        ) : null}
        {status}
      </span>
      {count ? (
        <span className="shrink-0 text-xs text-(--le-text-3) tabular-nums">
          {count}
        </span>
      ) : null}
    </div>
  );
}

/** Who the course card names, in a few words, for the closed row. */
function instructorSummary(alias: string, shown: boolean): string {
  if (!shown) return "Instructor name hidden";
  return alias.trim()
    ? `Instructor shown as ${alias.trim()}`
    : "Instructor shown by account name";
}

export function BasicsStepPanel({
  isEditing,
  showTitleTooltip,
  isDownstreamUnlocked,
  isInitialCourseCreationPending,
  titleInputRef,
  setShowTitleTooltip,
  getBasicsFieldDisplayStatus,
  currentCourseId,
  courseTitle,
  setCourseTitle,
  clearBasicsFieldStatus,
  currentCourseIdRef,
  cancelTitleCreationDebounce,
  titleCreationDebounceTimerRef,
  persistBasicsField,
  createCourseMutation,
  shortDescription,
  setShortDescription,
  courseDescription,
  setCourseDescription,
  instructorAlias,
  setInstructorAlias,
  showInstructorName,
  isBasicsControlSaving,
  handleShowInstructorNameChange,
  thumbnailInputRef,
  isBasicsSaving,
  isThumbnailBusy,
  handleThumbnailFileSelect,
  thumbnail,
  triggerThumbnailUpload,
  uploadThumbnailFile,
  thumbnailUploadPercent,
  cancelThumbnailUpload,
  retryThumbnailUpload,
  thumbnailUploadError,
  handleRemoveTrailer,
  removeLater,
  bannerUpload,
  LessonVideoUpload,
  editorData,
  handleTrailerMediaAttached,
  refetchEditor,
}: BasicsStepPanelProps) {
  return (
    <>
      <CourseEditSection
        colour="sky"
        icon={TextT}
        title="Name and summary"
        purpose="Shown on the course card and at the top of the course page"
      >
        <div className="relative flex flex-col gap-2">
          {showTitleTooltip &&
            !isDownstreamUnlocked &&
            !isInitialCourseCreationPending && (
              <div
                role="tooltip"
                id="course-title-tooltip"
                data-testid="basics-title-tooltip"
                onClick={() => titleInputRef.current?.focus()}
                className="absolute -top-9 left-0 z-30 flex cursor-pointer items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--accent)_35%,var(--border))] bg-(--surface-strong) px-3 py-1.5 text-[0.78rem] font-medium text-(--text) shadow-[0_6px_20px_color-mix(in_srgb,var(--accent-shadow)_22%,transparent)] select-none"
              >
                <Info
                  size={15}
                  weight="fill"
                  className="shrink-0 text-(--accent)"
                />
                <span>Continue course creation by entering a course title</span>
                <button
                  type="button"
                  aria-label="Dismiss tooltip"
                  className="ml-1 inline-flex cursor-pointer items-center justify-center rounded border-none bg-transparent p-0.5 text-(--muted) transition-colors hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:text-(--text)"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowTitleTooltip(false);
                  }}
                >
                  <X size={13} />
                </button>
                <div
                  className="absolute -bottom-1.5 left-6 h-3 w-3 rotate-45 border-r border-b border-[color-mix(in_srgb,var(--accent)_35%,var(--border))] bg-(--surface-strong)"
                  aria-hidden="true"
                />
              </div>
            )}
          <FieldLabel
            htmlFor="course-title"
            label="Course Title"
            required
            count={`${courseTitle.length} / 120`}
            status={
              <BasicsFieldStatusIndicator
                status={getBasicsFieldDisplayStatus("title")}
                testId="basics-field-status-title"
              />
            }
          />
          <input
            id="course-title"
            ref={titleInputRef}
            autoFocus={!currentCourseId}
            type="text"
            maxLength={120}
            placeholder="e.g. Complete Backend with Node.js"
            disabled={isInitialCourseCreationPending}
            value={courseTitle}
            onChange={(e) => {
              if (isInitialCourseCreationPending) return;
              const val = e.target.value.slice(0, 120);
              setCourseTitle(val);
              clearBasicsFieldStatus("title");
              if (val.trim()) {
                setShowTitleTooltip(false);
              }

              // 1-second debounce for brand-new courses only
              if (
                !currentCourseIdRef.current &&
                !currentCourseId &&
                !isEditing
              ) {
                cancelTitleCreationDebounce();
                if (val.trim()) {
                  titleCreationDebounceTimerRef.current = setTimeout(() => {
                    titleCreationDebounceTimerRef.current = null;
                    void persistBasicsField("title");
                  }, 1000);
                }
              }
            }}
            onKeyDown={(e) => {
              if (isInitialCourseCreationPending) {
                e.preventDefault();
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                // Pressing Enter triggers immediate creation, cancelling pending debounce
                if (
                  !currentCourseIdRef.current &&
                  !currentCourseId &&
                  !isEditing
                ) {
                  cancelTitleCreationDebounce();
                  void persistBasicsField("title");
                }
              }
            }}
            onFocus={() => {
              setShowTitleTooltip(false);
            }}
            onBlur={() => {
              if (isInitialCourseCreationPending) return;
              cancelTitleCreationDebounce();
              void persistBasicsField("title");
              if (!currentCourseId && !courseTitle.trim()) {
                setShowTitleTooltip(true);
              }
            }}
            aria-describedby={
              showTitleTooltip && !isDownstreamUnlocked
                ? "course-title-tooltip"
                : !isDownstreamUnlocked
                  ? "basics-title-helper"
                  : undefined
            }
            className={`${BASICS_FIELD} h-11`}
          />
          {!isDownstreamUnlocked && (
            <p
              id="basics-title-helper"
              className="m-0 flex items-center gap-1.5 text-[0.78125rem] text-(--le-text-3)"
              role="status"
              data-testid="basics-title-helper"
            >
              {createCourseMutation.isPending ||
              isInitialCourseCreationPending ? (
                <>
                  <CircleNotch
                    size={13}
                    className="shrink-0 animate-spin text-(--accent)"
                  />
                  <span>Creating course…</span>
                </>
              ) : (
                "Add a course title to continue."
              )}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <FieldLabel
            htmlFor="course-short-description"
            label="Short Description"
            count={`${shortDescription.length} / 150`}
            status={
              <BasicsFieldStatusIndicator
                status={getBasicsFieldDisplayStatus("shortDescription")}
                testId="basics-field-status-shortDescription"
              />
            }
          />
          <textarea
            id="course-short-description"
            rows={2}
            maxLength={150}
            placeholder="A concise summary of your course (shown in course cards and search)..."
            disabled={!isDownstreamUnlocked}
            aria-describedby={
              isDownstreamUnlocked ? undefined : "basics-title-helper"
            }
            value={shortDescription}
            onChange={(e) => {
              setShortDescription(e.target.value.slice(0, 150));
              clearBasicsFieldStatus("shortDescription");
            }}
            onBlur={() => {
              void persistBasicsField("shortDescription");
            }}
            className={`${BASICS_FIELD} max-h-35 min-h-17 resize-y py-2.5 font-[inherit]`}
          />
        </div>
      </CourseEditSection>

      {isDownstreamUnlocked ? (
        <>
          <CourseEditSection
            colour="slate"
            icon={TextAlignLeft}
            title="Course Description"
            purpose={
              'The full story, under "About this course" on the course page'
            }
            trailing={
              <BasicsFieldStatusIndicator
                status={getBasicsFieldDisplayStatus("courseDescription")}
                testId="basics-field-status-courseDescription"
              />
            }
            bodyClassName="flex min-h-80 flex-col px-4.5 py-4"
          >
            <div
              className="flex flex-1 flex-col"
              onBlur={() => {
                void persistBasicsField("courseDescription");
              }}
            >
              <CourseDescriptionEditor
                id="course-description"
                disabled={!isDownstreamUnlocked}
                value={courseDescription}
                onChange={(val) => {
                  setCourseDescription(val);
                  clearBasicsFieldStatus("courseDescription");
                }}
                placeholder="Describe what your course is about, what students will learn, and who this course is for..."
                maxLength={1500}
                toolsOnTop
                fill
                minHeightClassName="min-h-60"
              />
            </div>
          </CourseEditSection>

          <CourseEditSection
            colour="teal"
            icon={ImageIcon}
            title="Pictures and trailer"
            purpose="What learners see before they read a word"
            bodyClassName={`flex flex-col divide-y px-4.5 py-3 [&>*]:py-3 ${LESSON_EDITOR_HAIRLINE}`}
          >
            {/* Hidden Thumbnail File Input */}
            <input
              type="file"
              ref={thumbnailInputRef}
              disabled={
                !isDownstreamUnlocked || isBasicsSaving || isThumbnailBusy
              }
              onChange={(event) => {
                void handleThumbnailFileSelect(event);
              }}
              accept="image/*"
              aria-label="Upload thumbnail"
              className="hidden"
            />
            <CourseThumbnailRow
              disabled={!isDownstreamUnlocked || isBasicsSaving}
              thumbnail={thumbnail}
              isThumbnailBusy={isThumbnailBusy}
              uploadPercent={thumbnailUploadPercent}
              onCancelUpload={cancelThumbnailUpload}
              onRetryUpload={retryThumbnailUpload}
              thumbnailUploadError={thumbnailUploadError}
              triggerThumbnailUpload={triggerThumbnailUpload}
              uploadThumbnailFile={uploadThumbnailFile}
            />
            {bannerUpload}
            <CourseTrailerRow
              courseId={currentCourseId}
              disabled={!isDownstreamUnlocked || isBasicsSaving}
              thumbnail={thumbnail}
              trailerMediaId={editorData?.course?.trailerMediaId}
              LessonVideoUpload={LessonVideoUpload}
              handleTrailerMediaAttached={handleTrailerMediaAttached}
              onTrailerProcessed={() => {
                void refetchEditor();
              }}
              handleRemoveTrailer={handleRemoveTrailer}
              removeLater={removeLater}
            />
          </CourseEditSection>

          <ClosedSettingsSection
            colour="slate"
            icon={SlidersHorizontal}
            title="Additional settings"
            summary={instructorSummary(instructorAlias, showInstructorName)}
          >
            <SettingRow
              name="Instructor Alias"
              reason="Optional custom name shown to students instead of your account name."
              controlId="instructor-alias"
            >
              <div className="flex w-full min-w-0 flex-col gap-1">
                <input
                  id="instructor-alias"
                  type="text"
                  maxLength={100}
                  placeholder="e.g. Alex Rivera or Design Guild"
                  disabled={!isDownstreamUnlocked}
                  value={instructorAlias}
                  onChange={(e) => {
                    setInstructorAlias(e.target.value);
                    clearBasicsFieldStatus("instructorAlias");
                  }}
                  onBlur={() => {
                    void persistBasicsField("instructorAlias");
                  }}
                  className={`${BASICS_FIELD} h-10 max-sm:h-11`}
                />
                <BasicsFieldStatusIndicator
                  status={getBasicsFieldDisplayStatus("instructorAlias")}
                  testId="basics-field-status-instructorAlias"
                />
              </div>
            </SettingRow>
            <SettingRow
              name="Show Instructor Name"
              reason="Control whether the instructor name is shown to students."
            >
              <div className="flex items-center gap-2">
                <SettingsToggle
                  checked={showInstructorName}
                  disabled={
                    !isDownstreamUnlocked ||
                    isBasicsControlSaving("showInstructorName")
                  }
                  onChange={() =>
                    void handleShowInstructorNameChange(!showInstructorName)
                  }
                  label="Toggle Show Instructor Name"
                  className={SWITCH_PHONE_TOUCH}
                />
                <BasicsFieldStatusIndicator
                  status={getBasicsFieldDisplayStatus("showInstructorName")}
                  testId="basics-field-status-showInstructorName"
                />
              </div>
            </SettingRow>
          </ClosedSettingsSection>
        </>
      ) : (
        <Notice title="The rest opens once the course has a title">
          Description, pictures and the other parts open as soon as you type a
          title above. Typing one creates the course.
        </Notice>
      )}
    </>
  );
}
