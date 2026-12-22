import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { useState } from "react";
import { Button } from "../../components/Button";
import { useInLessonEditorDepth } from "../../components/lesson-editor/LessonEditorDepthContext";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { LessonVideoFileInfo } from "./LessonVideoFileInfo";

export interface LessonVideoCardDetailsProps {
  mediaId: string;
  fileName: string;
  /** "<size>, <length> long", already joined. */
  meta: string;
  /** A video still being processed: "Processing video…" instead of ready. */
  processing: boolean;
  disabled: boolean;
  onReplace: () => void;
  /** Left out, the card offers no ⋮ menu. */
  onRemove?: () => unknown;
}

/**
 * The right side of the Edit lesson page's Video card: what file it is,
 * whether it is ready to watch, and what staff can do with it (replace it;
 * remove it from the lesson, after a question).
 */
export function LessonVideoCardDetails({
  mediaId,
  fileName,
  meta,
  processing,
  disabled,
  onReplace,
  onRemove,
}: LessonVideoCardDetailsProps) {
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  // On Edit lesson a removal waits for Save and can be undone: no question.
  const onLessonPage = useInLessonEditorDepth();

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <LessonVideoFileInfo mediaId={mediaId} fileName={fileName} meta={meta} />

      <p
        role="status"
        className="m-0 flex items-center gap-2 text-[calc(0.8125rem*var(--le-scale,1))] font-semibold text-(--le-text-2)"
      >
        {processing ? (
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full border-2 border-(--status-changes)"
          />
        ) : (
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-(--status-live)"
          />
        )}
        {processing ? "Processing video…" : "Ready to watch"}
      </p>

      {confirmingRemove ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-3)">
            Remove from lesson?
          </span>
          <Button
            variant="helper"
            motion="static"
            disabled={disabled}
            onClick={() => setConfirmingRemove(false)}
          >
            Keep
          </Button>
          <Button
            variant="helper"
            motion="static"
            disabled={disabled}
            onClick={() => {
              setConfirmingRemove(false);
              void onRemove?.();
            }}
          >
            <Trash size={14} weight="bold" aria-hidden="true" />
            Remove
          </Button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <Button
            variant="helper"
            motion="static"
            disabled={disabled}
            onClick={onReplace}
            className="whitespace-nowrap @max-2xl:h-12! @max-2xl:flex-1 @max-2xl:rounded-xl!"
          >
            <UploadSimple size={15} weight="bold" aria-hidden="true" />
            <span>Replace video</span>
          </Button>
          {onRemove ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={disabled}
                aria-label="More video actions"
                className="flex size-8.5 @max-2xl:size-12 @max-2xl:rounded-xl @max-2xl:bg-(--button-helper) cursor-pointer items-center justify-center rounded-[9px] text-(--le-text-3) transition-colors hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-50"
              >
                <DotsThreeVertical size={20} weight="bold" aria-hidden="true" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56 min-w-0">
                <DropdownMenuItem
                  onClick={() =>
                    onLessonPage ? void onRemove?.() : setConfirmingRemove(true)
                  }
                >
                  <Trash size={16} aria-hidden="true" />{" "}
                  {onLessonPage ? "Remove video" : "Remove video…"}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
      )}
    </div>
  );
}
