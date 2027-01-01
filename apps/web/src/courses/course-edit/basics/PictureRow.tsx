import { useState, type DragEvent, type ReactNode, type Ref } from "react";
import type { Icon } from "@phosphor-icons/react";
import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { Button } from "../../../components/Button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import { LESSON_EDITOR_ICON_BUTTON } from "../../../components/lesson-editor/partIdentity";

/** A thing the ⋮ menu of a picture row does (remove, mostly). */
export interface PictureRowMenuItem {
  label: string;
  icon: Icon;
  onSelect: () => void;
  disabled?: boolean;
}

/** A picture row's main button: "Replace" or "Add <name>". */
export function PictureRowButton({
  label,
  onClick,
  disabled,
  buttonRef,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  return (
    <Button
      ref={buttonRef}
      variant="helper"
      disabled={disabled}
      onClick={onClick}
      className="h-9 px-3.5 max-sm:h-11"
    >
      <UploadSimple size={16} weight="bold" aria-hidden="true" />
      {label}
    </Button>
  );
}

/** A picture row's ⋮ menu; named for the row ("Banner", "Trailer"). */
export function PictureRowMenu({
  name,
  items,
  disabled,
}: {
  name: string;
  items: PictureRowMenuItem[];
  disabled?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={`${LESSON_EDITOR_ICON_BUTTON} border border-(--le-field-line) max-sm:h-11 max-sm:w-11 disabled:cursor-not-allowed disabled:opacity-55`}
        aria-label={name}
        title={name}
        disabled={disabled}
      >
        <DotsThreeVertical size={18} weight="bold" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-label={name} className="w-max min-w-0">
        <DropdownMenuGroup>
          {items.map(({ label, icon: Glyph, onSelect, disabled: off }) => (
            <DropdownMenuItem key={label} disabled={off} onClick={onSelect}>
              <Glyph size={16} aria-hidden="true" />
              {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * One row of "Pictures and trailer" (spec §9, Basics): a small picture,
 * the name (with "required"), a line about the file, then the row's
 * button and ⋮ menu. With nothing set yet the row is dashed and says what
 * to drop there. While a file is sent it shows its percent and "Cancel
 * upload"; a failure shows its reason under the row, with "Try again"
 * when the file is still held (`onRetry`) or "Choose another" otherwise.
 * A file dropped on the row goes to `onDropFile`.
 *
 * Under 640 px the picture takes the row's width and the words and
 * buttons go under it.
 */
export function PictureRow({
  name,
  required = false,
  detail,
  preview,
  empty,
  actions,
  upload,
  error,
  onRetry,
  onChooseAnother,
  onDropFile,
  dropLabel,
  disabled = false,
  below,
}: {
  name: string;
  required?: boolean;
  /** One line about what is set, or what to add. */
  detail: ReactNode;
  /** The picture; null when nothing is set (the row is then dashed). */
  preview: ReactNode | null;
  /** The icon a dashed (empty) row shows. */
  empty: Icon;
  actions: ReactNode;
  /** While a file is being sent. `percent` is null while it is processed. */
  upload?: { percent: number | null; onCancel?: () => void } | null;
  error?: string | null;
  /** After a failure, when the file is still held: sends it again. */
  onRetry?: () => void;
  /** After a failure with no file held: picks another file. */
  onChooseAnother: () => void;
  onDropFile?: (file: File) => void;
  /** What the row says while a file is held over it. */
  dropLabel?: string;
  disabled?: boolean;
  /** Anything shown under the row (the trailer playing). */
  below?: ReactNode;
}) {
  const [dragging, setDragging] = useState(false);
  const EmptyIcon = empty;
  const acceptsDrop = (event: DragEvent) =>
    Boolean(onDropFile) &&
    !disabled &&
    !upload &&
    event.dataTransfer.types.includes("Files");

  const isEmpty = preview === null && !upload;

  return (
    <div
      // Only a dashed row is rounded: a set row's divider (the section's
      // divide-y) is a straight line, not one that bends at the corners.
      className={`relative min-w-0 transition-colors duration-150 motion-reduce:transition-none ${
        isEmpty || error
          ? `rounded-xl border border-dashed p-3.5 ${error ? "border-(--danger)" : "border-(--le-field-line)"}`
          : "py-1"
      } ${dragging ? "rounded-xl bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]" : ""}`}
      onDragEnter={(event) => {
        if (!acceptsDrop(event)) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragOver={(event) => {
        if (!acceptsDrop(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
      }}
      onDragLeave={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
          return;
        }
        setDragging(false);
      }}
      onDrop={(event) => {
        if (!acceptsDrop(event)) return;
        event.preventDefault();
        setDragging(false);
        const file = event.dataTransfer.files[0];
        if (file) onDropFile?.(file);
      }}
    >
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
        {isEmpty ? (
          <span className="hidden text-(--le-text-3) sm:inline-flex">
            <EmptyIcon size={20} aria-hidden="true" />
          </span>
        ) : (
          <div className="aspect-video w-full shrink-0 overflow-hidden rounded-lg bg-(--le-field) sm:w-44">
            {preview}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="m-0 text-[calc(0.84375rem*var(--le-scale,1))] leading-snug font-semibold text-(--text)">
            {name}
            {required ? (
              <span className="ml-1.5 text-xs font-normal text-(--le-text-3)">
                required
              </span>
            ) : null}
          </p>
          {error ? (
            <p
              role="alert"
              className="m-0 mt-0.5 flex items-center gap-1 text-[calc(0.78125rem*var(--le-scale,1))] leading-normal text-(--danger)"
            >
              <WarningCircle size={13} weight="fill" aria-hidden="true" />
              {error}
            </p>
          ) : upload ? (
            <UploadProgress percent={upload.percent} />
          ) : (
            <p className="m-0 mt-0.5 text-[calc(0.78125rem*var(--le-scale,1))] leading-normal break-words text-(--le-text-3)">
              {detail}
            </p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {upload?.onCancel ? (
            <Button
              variant="quiet"
              onClick={upload.onCancel}
              className="h-9 px-3.5 max-sm:h-11"
            >
              Cancel upload
            </Button>
          ) : error && !upload ? (
            onRetry ? (
              <Button
                variant="helper"
                disabled={disabled}
                onClick={onRetry}
                className="h-9 px-3.5 max-sm:h-11"
              >
                <ArrowClockwise size={16} weight="bold" aria-hidden="true" />
                Try again
              </Button>
            ) : (
              <PictureRowButton
                label="Choose another"
                onClick={onChooseAnother}
                disabled={disabled}
              />
            )
          ) : (
            actions
          )}
        </div>
      </div>
      {dragging && dropLabel ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-(--surface)/90 px-4 text-center text-sm font-semibold text-(--text)">
          {dropLabel}
        </div>
      ) : null}
      {below}
    </div>
  );
}

/** "62%" and a bar while a file is sent; "Processing…" once it is. */
export function UploadProgress({ percent }: { percent: number | null }) {
  return (
    <div className="mt-1.5 flex items-center gap-2.5" role="status">
      {percent === null ? (
        <span className="text-[calc(0.78125rem*var(--le-scale,1))] text-(--le-text-3)">
          Processing…
        </span>
      ) : (
        <>
          <span
            className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-(--le-field-line)"
            aria-hidden="true"
          >
            <span
              className="block h-full rounded-full bg-(--accent) transition-[width] duration-150 motion-reduce:transition-none"
              style={{ width: `${percent}%` }}
            />
          </span>
          <span className="text-[calc(0.78125rem*var(--le-scale,1))] text-(--le-text-2) tabular-nums">
            {percent}%
          </span>
        </>
      )}
    </div>
  );
}
