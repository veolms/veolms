import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { MEDIA_MAX_SIZES } from "@veolms/contracts";
import {
  PictureRow,
  PictureRowButton,
  PictureRowMenu,
} from "../course-edit/basics/PictureRow";
import { mediaService } from "../../services/media";
import {
  waitForCourseThumbnailCdnUrl,
  type CourseThumbnailWidth,
} from "../courseMedia";
import { getThumbnailUploadErrorMessage } from "./basicsState";
import type { DelayedRemoval } from "../course-edit/useDelayedRemoval";
import { usePictureFacts } from "../course-edit/basics/usePictureFacts";
import {
  usePictureAdjust,
  type PICTURE_SHAPES,
} from "../course-edit/basics/usePictureAdjust";

type PictureStatus = "idle" | "uploading" | "saving" | "error";

/** The picture the course holds, as far as this page knows. */
interface SavedPicture {
  id: string | null;
  url: string | null;
  /** Its file's name, when it was picked in this visit. */
  name: string | null;
}

/** What one of a course's pictures is called, needs and says. */
export interface CoursePictureKind {
  /** Tells its removal from the others' (useDelayedRemoval). */
  key: string;
  shape: keyof typeof PICTURE_SHAPES;
  /** The row's name: "Banner". */
  name: string;
  /** The name inside a sentence: "banner". */
  noun: string;
  /** Opens the sentence about the size limit: "Banner images". */
  plural: string;
  adjustDescription: string;
  /** Under the name while the row is empty. */
  emptyHint: string;
  /** Under the picture's facts once there is one. */
  shownWhere: string;
  /** The file types taken; any picture when left out. */
  accepts?: { types: readonly string[]; message: string };
  /** Never sent as picked: its shape or least size is required. */
  mustBeAdjusted?: boolean;
  /** The copy to wait for before saving, when one size is what is shown. */
  servedWidth?: CourseThumbnailWidth;
  /** Shows the whole picture in the row instead of filling its box. */
  wholePreview?: boolean;
}

/** A picture to save on its course, or (null) to take off it. */
export interface CoursePictureSave {
  courseId: string;
  mediaId: string | null;
  /** The picture a removal takes away. */
  removes?: string;
}

export interface CoursePictureUploadProps {
  kind: CoursePictureKind;
  courseId: string | null;
  disabled: boolean;
  /** The picture the editor data holds, as last read from the server. */
  serverMediaId: string | null | undefined;
  serverUrl: string | null | undefined;
  /** Saves pending basics first, so the picture's version is current. */
  flushBasicsPersistence: () => Promise<boolean>;
  /** Writes the picture through `PATCH /courses/:id/basics`. */
  saveMediaId: (save: CoursePictureSave) => Promise<void>;
  /** Removes the picture behind the Undo message (useDelayedRemoval). */
  removeLater: DelayedRemoval["remove"];
}

/**
 * One picture of a course as a row of "Pictures and trailer": the picture
 * small, "Replace" (or "Add …") and a ⋮ menu to remove it (with Undo for a
 * moment). It goes through the same public image pipeline as the thumbnail
 * and is saved as soon as it is processed; while it is sent the row shows
 * its percent and "Cancel upload", which puts the picture that was there
 * back.
 */
export function CoursePictureUpload({
  kind,
  courseId,
  disabled,
  serverMediaId,
  serverUrl,
  flushBasicsPersistence,
  saveMediaId,
  removeLater,
}: CoursePictureUploadProps) {
  const [percent, setPercent] = useState<number | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  // A file whose upload failed, held for "Try again".
  const [failedFile, setFailedFile] = useState<File | null>(null);
  const [picture, setPicture] = useState<string | null>(serverUrl ?? null);
  const [status, setStatus] = useState<PictureStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const savedRef = useRef<SavedPicture>({
    id: serverMediaId ?? null,
    url: serverUrl ?? null,
    name: null,
  });
  // The picture taken off the row, while its removal waits or is sent.
  const removedIdRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const busy = status === "uploading" || status === "saving";
  const busyRef = useRef(busy);
  busyRef.current = busy;
  // What "Cancel upload" puts back while an upload runs.
  const cancelRef = useRef<(() => void) | null>(null);
  // The row and its main button ("Replace" / "Add …"): a removal takes the
  // ⋮ menu away, so focus goes to "Add …", and back after Undo.
  const rowRef = useRef<HTMLDivElement | null>(null);
  const mainButtonRef = useRef<HTMLButtonElement | null>(null);
  // A picked or dropped picture is framed first; the framed copy is sent.
  const adjust = usePictureAdjust({
    shape: kind.shape,
    title: `Adjust your ${kind.noun}`,
    description: kind.adjustDescription,
    scope: courseId,
    onReady: (adjusted) => void uploadFile(adjusted),
    onRefused: kind.mustBeAdjusted ? refuse : undefined,
  });

  /** The course's picture, or none while its removal waits. */
  function showSaved() {
    const { id, url, name } = savedRef.current;
    const removed = id !== null && id === removedIdRef.current;
    setPicture(removed ? null : url);
    setFileName(removed ? null : name);
  }

  // The server's picture wins whenever nothing of ours is in flight; during
  // an upload it is kept for a cancel or a failure to show.
  useEffect(() => {
    const id = serverMediaId ?? null;
    const known = savedRef.current;
    savedRef.current = {
      id,
      url: serverUrl ?? null,
      name: known.id === id ? known.name : null,
    };
    if (!busyRef.current) showSaved();
  }, [serverMediaId, serverUrl]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    },
    [],
  );

  const fail = (message: string) => {
    setError(message);
    setStatus("error");
  };

  /** A new pick that cannot be used; a file held for "Try again" goes too. */
  function refuse(message: string) {
    setFailedFile(null);
    fail(message);
  }

  const releaseObjectUrl = () => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    objectUrlRef.current = null;
  };

  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) pickFile(file);
  }

  /** Why the file cannot be sent at all, whatever part of it is kept. */
  function problemWith(file: File): string | null {
    const type = file.type.toLowerCase();
    if (kind.accepts && !kind.accepts.types.includes(type)) {
      return kind.accepts.message;
    }
    if (!type.startsWith("image/")) {
      return `Please choose an image file for the ${kind.noun}.`;
    }
    if (file.size <= 0) return `The selected ${kind.noun} is empty.`;
    if (file.size > MEDIA_MAX_SIZES.image) {
      return `${kind.plural} must be 10 MB or smaller.`;
    }
    return null;
  }

  /** A picked or dropped file: refused here, or framed and then sent. */
  function pickFile(file: File) {
    if (busy) return;
    const problem = problemWith(file);
    if (!problem) return adjust.request(file);
    // It also takes the place of an earlier pick still being read.
    adjust.cancel();
    refuse(problem);
  }

  function tryAgain(file: File) {
    // It takes the place of a new pick still being read.
    adjust.cancel();
    void uploadFile(file);
  }

  async function uploadFile(file: File) {
    if (busy) return;
    setFailedFile(null);

    const problem = problemWith(file);
    if (problem) return fail(problem);
    if (!courseId) {
      return fail(`Save the course title before uploading a ${kind.noun}.`);
    }

    const requestId = ++requestIdRef.current;
    const isActive = () => requestIdRef.current === requestId;
    const preview = URL.createObjectURL(file);
    releaseObjectUrl();
    objectUrlRef.current = preview;
    setPicture(preview);
    setError(null);
    setStatus("uploading");
    setPercent(0);

    const abort = new AbortController();
    abortRef.current = abort;
    cancelRef.current = () => {
      // The cancelled request is no longer the active one.
      requestIdRef.current += 1;
      abort.abort();
      releaseObjectUrl();
      showSaved();
      setStatus("idle");
      setPercent(null);
    };

    try {
      if (!(await flushBasicsPersistence())) {
        throw new Error(
          `Save the course details before uploading a ${kind.noun}.`,
        );
      }
      const presigned = await mediaService.presignMediaUpload({
        filename: file.name,
        contentType: file.type,
        fileSize: file.size,
        type: "image",
        visibility: "public",
      });
      await mediaService.uploadFileToPresignedUrl(
        presigned.uploadUrl,
        file,
        (progress) => {
          if (isActive()) setPercent(Math.round(progress.percent));
        },
        abort.signal,
      );
      if (!isActive()) return;
      setPercent(null);
      await mediaService.confirmUpload(presigned.mediaAssetId);
      const processedUrl = await waitForCourseThumbnailCdnUrl(
        presigned.mediaAssetId,
        { signal: abort.signal, width: kind.servedWidth },
      );
      if (!isActive()) return;

      setStatus("saving");
      await saveMediaId({ courseId, mediaId: presigned.mediaAssetId });
      savedRef.current = {
        id: presigned.mediaAssetId,
        url: processedUrl,
        name: file.name,
      };
      if (!isActive()) return;

      releaseObjectUrl();
      showSaved();
      setStatus("idle");
    } catch (caught: unknown) {
      if (
        !isActive() ||
        (caught instanceof Error && caught.name === "AbortError")
      ) {
        return;
      }
      releaseObjectUrl();
      showSaved();
      setFailedFile(file);
      fail(
        getThumbnailUploadErrorMessage(caught).replace(
          /thumbnail/gi,
          kind.noun,
        ),
      );
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
      if (isActive()) {
        cancelRef.current = null;
        setPercent(null);
      }
    }
  }

  // The picture goes from the row at once; the removal is sent when its
  // Undo message ends (useDelayedRemoval).
  function remove() {
    if (busy) return;
    adjust.cancel();
    const removes = savedRef.current.id;
    const requestId = ++requestIdRef.current;
    const isActive = () => requestIdRef.current === requestId;
    releaseObjectUrl();
    setPicture(null);
    setFileName(null);
    setError(null);
    setFailedFile(null);
    setStatus("idle");
    requestAnimationFrame(() => mainButtonRef.current?.focus());

    if (!courseId || !removes) return;
    removedIdRef.current = removes;

    removeLater({
      key: kind.key,
      label: kind.name,
      send: async () => {
        // Someone else added another picture in the meantime: it stays.
        if (savedRef.current.id !== removes) return;
        try {
          if (!(await flushBasicsPersistence())) {
            throw new Error(
              `Save the course details before removing the ${kind.noun}.`,
            );
          }
          await saveMediaId({
            courseId,
            mediaId: null,
            removes,
          });
          if (savedRef.current.id === removes) {
            savedRef.current = { id: null, url: null, name: null };
          }
        } catch (caught: unknown) {
          if (isActive()) {
            fail(
              caught instanceof Error
                ? caught.message
                : `${kind.name} removal failed. Please try again.`,
            );
          }
          throw caught;
        }
      },
      restore: () => {
        if (removedIdRef.current === removes) removedIdRef.current = null;
        // A new picture being sent stays; a cancel then shows this one.
        if (!busyRef.current) showSaved();
      },
      focusAfterUndo: () =>
        rowRef.current
          ?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')
          ?.focus(),
    });
  }

  const locked = disabled || busy;

  const facts = usePictureFacts(picture, fileName);
  return (
    <>
      <input
        type="file"
        ref={inputRef}
        disabled={locked}
        onChange={selectFile}
        accept="image/*"
        aria-label={`Upload ${kind.noun}`}
        hidden
      />
      {adjust.dialog}
      <div ref={rowRef} className="contents">
        <PictureRow
          name={kind.name}
          detail={
            picture ? (
              <>
                {facts ? (
                  <span className="block text-(--le-text-2)">{facts}</span>
                ) : null}
                {kind.shownWhere}
              </>
            ) : (
              kind.emptyHint
            )
          }
          preview={
            picture ? (
              <img
                src={picture}
                alt=""
                className={`block h-full w-full ${kind.wholePreview ? "object-contain" : "object-cover"}`}
              />
            ) : null
          }
          empty={ImageIcon}
          upload={
            busy
              ? {
                  percent: status === "uploading" ? percent : null,
                  onCancel:
                    status === "uploading"
                      ? () => cancelRef.current?.()
                      : undefined,
                }
              : null
          }
          error={error}
          onRetry={failedFile ? () => tryAgain(failedFile) : undefined}
          onChooseAnother={() => inputRef.current?.click()}
          disabled={locked}
          onDropFile={pickFile}
          dropLabel={`Drop an image for the ${kind.noun}`}
          actions={
            <>
              <PictureRowButton
                label={picture ? "Replace" : `Add ${kind.noun}`}
                buttonRef={mainButtonRef}
                onClick={() => inputRef.current?.click()}
                disabled={locked}
              />
              {picture ? (
                <PictureRowMenu
                  name={kind.name}
                  disabled={locked}
                  items={[
                    {
                      label: `Remove ${kind.noun}`,
                      icon: Trash,
                      onSelect: remove,
                    },
                  ]}
                />
              ) : null}
            </>
          }
        />
      </div>
    </>
  );
}
