import { CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { CloudArrowUp } from "@phosphor-icons/react/CloudArrowUp";
import { FolderOpenIcon as FolderOpen } from "@phosphor-icons/react/FolderOpen";
import { UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { X } from "@phosphor-icons/react/X";
import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import type {
  CreateLessonResourceRequest,
  LessonResource,
} from "@veolms/contracts";
import { Button } from "../../components/Button";
import { IconTile } from "../../components/lesson-editor/IconTile";
import { mediaService } from "../../services/media";
import {
  LessonResourceIcon,
  lessonResourceGlyph,
  lessonResourceTileColour,
} from "./LessonResourceIcon";
import {
  toLessonResourceItem,
  type LessonResourceItem,
} from "./lessonResourceItem";

export { toLessonResourceItem, type LessonResourceItem };

const RESOURCE_ACCEPT = "*/*";
const RESOURCE_MAX_SIZE_BYTES = 100 * 1024 * 1024;

interface LessonResourceManagerProps {
  courseId: string | null;
  lessonId: string;
  resources: LessonResourceItem[];
  disabled?: boolean;
  onCreateResource: (
    payload: CreateLessonResourceRequest,
  ) => Promise<LessonResource>;
  onResourceAdded: (resource: LessonResourceItem) => void;
  onDeleteResource: (resourceId: string) => Promise<void>;
  onResourceRemoved: (resource: LessonResourceItem) => void;
  /**
   * "zone": a large drop zone that is itself the button. "row": one slim
   * drop row with a "Choose files" button, for the curriculum's lesson
   * card. "page": the Edit lesson page's full-width drop area with a
   * "Choose files" helper button, and one card of file rows.
   */
  variant?: "zone" | "row" | "page";
}

export function LessonResourceManager({
  courseId,
  lessonId,
  resources,
  disabled = false,
  onCreateResource,
  onResourceAdded,
  onDeleteResource,
  onResourceRemoved,
  variant = "zone",
}: LessonResourceManagerProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadFileName, setUploadFileName] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [deletingResourceId, setDeletingResourceId] = useState<string | null>(
    null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDragActive, setIsDragActive] = useState(false);

  const chooseResource = () => {
    if (!courseId || disabled || isUploading) return;
    fileInputRef.current?.click();
  };

  const uploadResourceFile = async (file: File) => {
    const validationError = validateResourceFile(file);
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    setUploadFileName(file.name);
    setUploadProgress(0);

    try {
      const contentType = file.type || "application/octet-stream";
      const presigned = await mediaService.presignMediaUpload({
        filename: file.name,
        contentType,
        fileSize: file.size,
        type: "document",
        visibility: "protected",
      });

      await mediaService.uploadFileToPresignedUrl(
        presigned.uploadUrl,
        file,
        ({ percent }) => setUploadProgress(percent),
      );

      const confirmation = await mediaService.confirmUpload(
        presigned.mediaAssetId,
      );
      if (
        confirmation.status !== "uploaded" &&
        confirmation.status !== "ready"
      ) {
        throw new Error("The uploaded resource could not be verified.");
      }

      const created = await onCreateResource({
        mediaAssetId: presigned.mediaAssetId,
        title: truncateResourceTitle(file.name),
      });
      onResourceAdded(toLessonResourceItem(created, file));
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "The resource could not be uploaded.",
      );
    } finally {
      setUploadFileName(null);
      setUploadProgress(0);
    }
  };

  const handleFiles = async (files: File[]) => {
    if (!courseId || disabled || isUploading || files.length === 0) return;

    setErrorMessage(null);
    setIsUploading(true);
    try {
      for (const file of files) {
        await uploadResourceFile(file);
      }
    } finally {
      setIsUploading(false);
    }
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    await handleFiles(files);
  };

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (courseId && !disabled && !isUploading) setIsDragActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (courseId && !disabled && !isUploading) {
      event.dataTransfer.dropEffect = "copy";
      setIsDragActive(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setIsDragActive(false);
    if (!courseId || disabled || isUploading) return;
    void handleFiles(Array.from(event.dataTransfer.files ?? []));
  };

  const handleRemove = async (resource: LessonResourceItem) => {
    if (disabled || isUploading || deletingResourceId) return;

    setErrorMessage(null);
    setDeletingResourceId(resource.id);
    try {
      await onDeleteResource(resource.id);
      onResourceRemoved(resource);
    } catch (error: unknown) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "The resource could not be removed.",
      );
    } finally {
      setDeletingResourceId(null);
    }
  };

  const uploadProgressNote =
    isUploading && uploadFileName ? (
      <div
        className="rounded-[10px] bg-[color-mix(in_srgb,var(--accent)_8%,var(--surface))] px-3 py-2.5"
        aria-live="polite"
        aria-busy="true"
      >
        <div className="flex items-center justify-between gap-3 text-[calc(0.74rem*var(--le-scale,1))]">
          <span className="min-w-0 truncate text-(--text)">
            Uploading {uploadFileName}
          </span>
          <span className="shrink-0 font-semibold tabular-nums text-(--accent-ink,var(--accent))">
            {uploadProgress}%
          </span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_10%,transparent)]">
          <div
            className="h-full rounded-full bg-(--accent) transition-[width] duration-150"
            style={{ width: `${uploadProgress}%` }}
          />
        </div>
      </div>
    ) : null;

  const errorNote = errorMessage ? (
    <div
      className="flex items-start gap-2 rounded-[10px] bg-rose-500/10 px-3 py-2.5 text-[calc(0.74rem*var(--le-scale,1))] text-rose-400"
      role="alert"
    >
      <WarningCircle size={15} weight="fill" className="mt-0.5 shrink-0" />
      <span>{errorMessage}</span>
    </div>
  ) : null;

  if (variant === "page") {
    const isEmpty = resources.length === 0;
    // No files yet: the drop area fills the part. With files: a slim drop
    // row on top, and the list right under it, in reach at once.
    return (
      <section className={`flex flex-col gap-3.5 ${isEmpty ? "flex-1" : ""}`}>
        <div
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          aria-busy={isUploading}
          className={`flex rounded-[14px] border-[1.5px] border-dashed transition-colors duration-150 motion-reduce:transition-none ${
            isEmpty
              ? "flex-1 flex-col items-center justify-center gap-3 px-4.5 py-11.5 text-center"
              : "items-center gap-3.5 px-4.5 py-4"
          } ${
            isDragActive
              ? "border-(--accent) bg-[color-mix(in_srgb,var(--accent)_8%,var(--le-field-panel))]"
              : "border-(--le-field-line-hover) bg-(--le-field-panel)"
          }`}
        >
          {isUploading ? (
            <span className="inline-grid size-10 shrink-0 place-items-center">
              <CircleNotch
                size={22}
                aria-hidden="true"
                className="animate-spin text-(--part-resources)"
              />
            </span>
          ) : (
            <IconTile colour="teal" icon={UploadSimple} size="lg" />
          )}
          <div className={`grid gap-0.5 ${isEmpty ? "" : "min-w-0 flex-1"}`}>
            <span className="text-sm font-semibold text-(--text)">
              {isUploading ? "Uploading resource..." : "Drop files here"}
            </span>
            <span className="text-[calc(0.78125rem*var(--le-scale,1))] text-(--le-text-4)">
              Any file type, up to 100 MB each.
            </span>
          </div>
          <Button
            variant="helper"
            motion="static"
            disabled={!courseId || disabled || isUploading}
            onClick={chooseResource}
          >
            <FolderOpen size={16} weight="bold" aria-hidden="true" />
            Choose files
          </Button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={RESOURCE_ACCEPT}
          onChange={(event) => void handleFileChange(event)}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
        />

        {uploadProgressNote}
        {errorNote}

        {isEmpty ? null : (
          <ul className="le-card m-0 list-none overflow-hidden rounded-[14px] bg-(--le-card) p-0">
            {resources.map((resource) => {
              const isDeleting = deletingResourceId === resource.id;
              return (
                <li
                  key={resource.id}
                  className="grid grid-cols-[auto_minmax(0,1fr)_4rem_5rem_auto] items-center gap-3.5 border-t border-(--le-card-line) px-3.5 py-2.5 first:border-t-0"
                >
                  <IconTile
                    colour={lessonResourceTileColour(
                      resource.name,
                      resource.type,
                      resource.mimeType,
                    )}
                    icon={lessonResourceGlyph(
                      resource.name,
                      resource.type,
                      resource.mimeType,
                    )}
                    size="md"
                  />
                  <span className="truncate text-[calc(0.84375rem*var(--le-scale,1))] font-semibold text-(--text)">
                    {resource.name}
                  </span>
                  <span className="text-xs text-(--le-text-4)">
                    {resource.type}
                  </span>
                  <span className="text-xs text-(--le-text-4) tabular-nums">
                    {resource.size}
                  </span>
                  <button
                    type="button"
                    disabled={
                      disabled || isUploading || Boolean(deletingResourceId)
                    }
                    onClick={() => void handleRemove(resource)}
                    aria-label={"Remove " + resource.name}
                    title={isDeleting ? "Removing resource" : "Remove resource"}
                    className="inline-grid h-8.5 w-8.5 shrink-0 cursor-pointer place-items-center rounded-lg text-(--le-text-2) transition-colors duration-150 motion-reduce:transition-none hover:bg-(--button-helper) hover:text-(--danger) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {isDeleting ? (
                      <CircleNotch
                        size={16}
                        aria-hidden="true"
                        className="animate-spin"
                      />
                    ) : (
                      <X size={16} weight="bold" aria-hidden="true" />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  }

  return (
    <section className="mb-3 flex flex-col gap-2">
      {variant === "row" ? (
        <div
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          aria-busy={isUploading}
          className={`flex min-h-11 items-center gap-2.5 rounded-[10px] bg-(--track) py-1.5 pr-1.5 pl-3 text-[calc(0.8125rem*var(--le-scale,1))] text-(--muted) transition-shadow duration-150 motion-reduce:transition-none ${
            isDragActive
              ? "shadow-[inset_0_0_0_2px_var(--part-resources)]"
              : "shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_14%,transparent)]"
          }`}
        >
          {isUploading ? (
            <CircleNotch
              size={16}
              aria-hidden="true"
              className="shrink-0 animate-spin text-(--part-resources)"
            />
          ) : (
            <CloudArrowUp
              size={16}
              weight="bold"
              aria-hidden="true"
              className="shrink-0 text-(--part-resources)"
            />
          )}
          <span className="min-w-0 flex-1 truncate">
            {isUploading
              ? "Uploading resource..."
              : isDragActive
                ? "Drop files to upload"
                : "Drag files here"}
          </span>
          <Button
            variant="quiet"
            disabled={!courseId || disabled || isUploading}
            onClick={chooseResource}
            className="h-8! px-3! text-[calc(0.8rem*var(--le-scale,1))]! max-sm:h-11!"
          >
            Choose files
          </Button>
        </div>
      ) : (
        <button
          type="button"
          disabled={!courseId || disabled || isUploading}
          onClick={chooseResource}
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          aria-label="Choose a lesson resource"
          aria-busy={isUploading}
          className={`group flex min-h-48 w-full items-center justify-center gap-3 rounded-[10px] border border-dashed px-4 py-3 text-left transition-[border-color,background-color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-60 ${
            isDragActive
              ? "border-(--accent) bg-[color-mix(in_srgb,var(--accent)_12%,var(--surface))] shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_12%,transparent)]"
              : "border-[color-mix(in_srgb,var(--text)_18%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] hover:border-[color-mix(in_srgb,var(--accent)_52%,transparent)] hover:bg-[color-mix(in_srgb,var(--accent)_6%,var(--surface))]"
          }`}
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-(--accent-ink,var(--accent))">
            {isUploading ? (
              <CircleNotch size={18} className="animate-spin" />
            ) : (
              <UploadSimple size={18} weight="bold" />
            )}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[calc(0.82rem*var(--le-scale,1))] font-semibold text-(--text)">
              {isUploading
                ? "Uploading resource..."
                : isDragActive
                  ? "Drop resource to upload"
                  : "Drag and drop a resource here"}
            </span>
            <span className="mt-0.5 block truncate text-[calc(0.72rem*var(--le-scale,1))] text-(--muted)">
              {isUploading
                ? "Your upload is in progress."
                : "or click to browse · Any file type"}
            </span>
          </span>
        </button>
      )}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={RESOURCE_ACCEPT}
        onChange={(event) => void handleFileChange(event)}
        className="sr-only"
        aria-label={
          variant === "row" ? "Choose files" : "Choose a lesson resource"
        }
      />

      {uploadProgressNote}
      {errorNote}

      {resources.length > 0 && (
        <div className="overflow-hidden rounded-[8px] border border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))]">
          {resources.map((resource) => {
            const isDeleting = deletingResourceId === resource.id;
            return (
              <div
                key={resource.id}
                className="flex items-center gap-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-3 py-2 last:border-b-0 transition-colors hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)]"
              >
                <LessonResourceIcon
                  name={resource.name}
                  type={resource.type}
                  mimeType={resource.mimeType}
                  className="shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div
                    className="truncate text-[calc(0.8rem*var(--le-scale,1))] font-semibold text-(--text)"
                    title={resource.name}
                  >
                    {resource.name}
                  </div>
                  <div className="mt-0.5 text-[calc(0.72rem*var(--le-scale,1))] text-(--muted)">
                    <span>{resource.type}</span>{" "}
                    <span aria-hidden="true">·</span>{" "}
                    <span>{resource.size}</span>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={
                    disabled || isUploading || Boolean(deletingResourceId)
                  }
                  onClick={() => void handleRemove(resource)}
                  className="inline-flex h-7 w-7 max-sm:h-11 max-sm:w-11 shrink-0 cursor-pointer items-center justify-center rounded-[7px] border-0 bg-transparent p-0 text-(--muted) transition-colors hover:bg-red-500/10 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-40"
                  aria-label={"Remove " + resource.name}
                  title={isDeleting ? "Removing resource" : "Remove resource"}
                >
                  {isDeleting ? (
                    <CircleNotch size={14} className="animate-spin" />
                  ) : (
                    <X size={14} weight="bold" />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function validateResourceFile(file: File): string | null {
  if (file.size <= 0) return "The selected resource is empty.";
  if (file.size > RESOURCE_MAX_SIZE_BYTES) {
    return "Resources must be 100 MB or smaller.";
  }
  return null;
}

function truncateResourceTitle(filename: string): string {
  return filename.trim().slice(0, 100) || "Lesson resource";
}
