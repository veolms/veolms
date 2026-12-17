import { useRef, useState, type ChangeEvent, type RefObject } from "react";
import { MEDIA_MAX_SIZES } from "@veolms/contracts";
import { mediaService } from "../../services/media";
import { waitForCourseThumbnailCdnUrl } from "../courseMedia";
import { getThumbnailUploadErrorMessage } from "../course-editor/basicsState";
import { usePictureAdjust } from "./basics/usePictureAdjust";
import type { ThumbnailUploadStatus } from "../course-editor/basicsState";

/** What the thumbnail upload reads and writes of the Basics draft. */
export interface CourseThumbnailUploadDeps {
  currentCourseId: string | null;
  currentCourseIdRef: RefObject<string | null>;
  thumbnail: string | null;
  setThumbnail: (url: string | null) => void;
  setThumbnailMediaId: (id: string | null) => void;
  setThumbnailUploadStatus: (status: ThumbnailUploadStatus) => void;
  setThumbnailUploadError: (error: string | null) => void;
  isThumbnailBusy: boolean;
  thumbnailMediaIdRef: RefObject<string | null>;
  thumbnailDirtyRef: RefObject<boolean>;
  thumbnailObjectUrlRef: RefObject<string | null>;
  thumbnailUploadAbortControllerRef: RefObject<AbortController | null>;
  thumbnailRequestIdRef: RefObject<number>;
  thumbnailMountedRef: RefObject<boolean>;
  /** Saves pending basics first, so the thumbnail's version is current. */
  flushBasicsPersistence: () => Promise<boolean>;
  /** Writes `thumbnailMediaId` through `PATCH /courses/:id/basics`. */
  saveThumbnailMediaId: (courseId: string, mediaId: string) => Promise<void>;
}

/**
 * The course thumbnail's upload: a picked or dropped image is shown at
 * once, sent with its percent, processed and saved. "Cancel upload" stops
 * it while it runs and puts the thumbnail that was there back.
 */
export function useCourseThumbnailUpload(deps: CourseThumbnailUploadDeps) {
  const [percent, setPercent] = useState<number | null>(null);
  // A file whose upload failed, held for "Try again".
  const [failedFile, setFailedFile] = useState<File | null>(null);
  // What to put back if the running upload is cancelled.
  const [restoreOnCancel, setRestoreOnCancel] = useState<(() => void) | null>(
    null,
  );

  // A picked or dropped picture is framed in the thumbnail's 16:9 first;
  // the framed copy is what is sent.
  const adjust = usePictureAdjust({
    shape: "thumbnail",
    title: "Adjust your thumbnail",
    description:
      "Drag the picture and zoom to frame it. Learners see this 16:9 shape on the course card and page.",
    // A pick made in one course is dropped if the page moves to another.
    scope: deps.currentCourseId,
    onReady: (adjusted) => void uploadThumbnailFile(adjusted),
  });
  const pickThumbnailFile = adjust.request;

  // Counts every file chosen, a rejected one too: a file let go of before
  // a newer choice is not held again.
  const selectionRef = useRef(0);

  async function uploadThumbnailFile(file: File): Promise<void> {
    const {
      currentCourseId,
      currentCourseIdRef,
      thumbnail,
      setThumbnail,
      setThumbnailMediaId,
      setThumbnailUploadStatus,
      setThumbnailUploadError,
      thumbnailMediaIdRef,
      thumbnailDirtyRef,
      thumbnailObjectUrlRef,
      thumbnailUploadAbortControllerRef,
      thumbnailRequestIdRef,
      thumbnailMountedRef,
    } = deps;
    if (deps.isThumbnailBusy) return;
    selectionRef.current += 1;
    setFailedFile(null);

    const contentType = file.type.toLowerCase();
    if (!contentType.startsWith("image/")) {
      setThumbnailUploadError("Please choose an image file for the thumbnail.");
      setThumbnailUploadStatus("error");
      return;
    }
    if (file.size <= 0) {
      setThumbnailUploadError("The selected thumbnail is empty.");
      setThumbnailUploadStatus("error");
      return;
    }
    if (file.size > MEDIA_MAX_SIZES.image) {
      setThumbnailUploadError("Thumbnail images must be 10 MB or smaller.");
      setThumbnailUploadStatus("error");
      return;
    }

    const targetCourseId = currentCourseIdRef.current || currentCourseId;
    if (!targetCourseId) {
      setThumbnailUploadError(
        "Save the course title before uploading a thumbnail.",
      );
      setThumbnailUploadStatus("error");
      return;
    }

    const requestId = ++thumbnailRequestIdRef.current;
    const previousThumbnail = thumbnail;
    const previousMediaId = thumbnailMediaIdRef.current;
    const previousObjectUrl = thumbnailObjectUrlRef.current;
    const imageUrl = URL.createObjectURL(file);

    thumbnailObjectUrlRef.current = imageUrl;
    thumbnailDirtyRef.current = true;
    setThumbnail(imageUrl);
    setThumbnailUploadError(null);
    setThumbnailUploadStatus("uploading");
    setPercent(0);

    const requestIsActive = () =>
      thumbnailMountedRef.current &&
      thumbnailRequestIdRef.current === requestId;

    const restorePreviousThumbnail = () => {
      URL.revokeObjectURL(imageUrl);
      thumbnailObjectUrlRef.current = previousObjectUrl;
      thumbnailMediaIdRef.current = previousMediaId;
      setThumbnail(previousThumbnail);
      setThumbnailMediaId(previousMediaId);
      thumbnailDirtyRef.current = false;
    };

    const uploadAbortController = new AbortController();
    thumbnailUploadAbortControllerRef.current = uploadAbortController;
    setRestoreOnCancel(() => () => {
      // A cancelled request is no longer the active one: nothing it does
      // after this point lands.
      thumbnailRequestIdRef.current += 1;
      uploadAbortController.abort();
      restorePreviousThumbnail();
      setThumbnailUploadStatus("idle");
      setThumbnailUploadError(null);
    });

    try {
      if (!(await deps.flushBasicsPersistence()) || !requestIsActive()) {
        throw new Error(
          "Save the course details before uploading a thumbnail.",
        );
      }

      const presigned = await mediaService.presignMediaUpload({
        filename: file.name,
        contentType: file.type,
        fileSize: file.size,
        type: "image",
        visibility: "public",
      });

      if (!requestIsActive()) return;

      await mediaService.uploadFileToPresignedUrl(
        presigned.uploadUrl,
        file,
        (progress) => {
          if (requestIsActive()) setPercent(Math.round(progress.percent));
        },
        uploadAbortController.signal,
      );

      if (!requestIsActive()) return;
      setPercent(null);
      setThumbnailUploadStatus("confirming");
      await mediaService.confirmUpload(presigned.mediaAssetId);

      if (!requestIsActive()) return;
      setThumbnailUploadStatus("processing");
      const processedThumbnailUrl = await waitForCourseThumbnailCdnUrl(
        presigned.mediaAssetId,
        { signal: uploadAbortController.signal },
      );

      if (!requestIsActive()) return;
      // Once the save is sent it can no longer be cancelled.
      setRestoreOnCancel(null);
      setThumbnailUploadStatus("saving");
      await deps.saveThumbnailMediaId(targetCourseId, presigned.mediaAssetId);

      if (!requestIsActive()) return;

      thumbnailMediaIdRef.current = presigned.mediaAssetId;
      setThumbnailMediaId(presigned.mediaAssetId);
      setThumbnail(processedThumbnailUrl);
      thumbnailDirtyRef.current = false;
      setThumbnailUploadStatus("idle");
      setThumbnailUploadError(null);

      if (previousObjectUrl) URL.revokeObjectURL(previousObjectUrl);
      thumbnailObjectUrlRef.current = null;
    } catch (error: unknown) {
      if (
        !requestIsActive() ||
        (error instanceof Error && error.name === "AbortError")
      ) {
        return;
      }

      restorePreviousThumbnail();
      setFailedFile(file);
      setThumbnailUploadStatus("error");
      setThumbnailUploadError(getThumbnailUploadErrorMessage(error));
    } finally {
      if (thumbnailUploadAbortControllerRef.current === uploadAbortController) {
        thumbnailUploadAbortControllerRef.current = null;
      }
      if (thumbnailRequestIdRef.current === requestId) {
        setPercent(null);
        setRestoreOnCancel(null);
      }
    }
  }

  async function handleThumbnailFileSelect(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) pickThumbnailFile(file);
  }

  const cancelThumbnailUpload = restoreOnCancel
    ? () => {
        restoreOnCancel();
        setPercent(null);
        setRestoreOnCancel(null);
      }
    : undefined;

  return {
    /** A file picked or dropped: framed first, then sent. */
    pickThumbnailFile,
    /** The framing dialog; render it once. */
    thumbnailAdjustDialog: adjust.dialog,
    handleThumbnailFileSelect,
    /** The upload's percent while the file is sent; null otherwise. */
    thumbnailUploadPercent: percent,
    /** Present while an upload runs. */
    cancelThumbnailUpload,
    /** Present after a failed upload whose file is held: sends it again. */
    retryThumbnailUpload: failedFile
      ? () => void uploadThumbnailFile(failedFile)
      : undefined,
    /**
     * Lets go of the file held after a failed upload (the creator removed
     * the thumbnail instead) and returns it, so Undo can hold it again.
     */
    releaseFailedThumbnail: () => {
      // The thumbnail is being removed: a picture still being framed is dropped.
      adjust.cancel();
      const held = failedFile
        ? { file: failedFile, selection: selectionRef.current }
        : null;
      setFailedFile(null);
      return held;
    },
    /**
     * Holds a file again for Try again (Undo of a removal), unless a newer
     * file was chosen since it was let go of.
     */
    holdFailedThumbnail: (held: { file: File; selection: number }) => {
      if (held.selection === selectionRef.current) setFailedFile(held.file);
    },
  };
}
