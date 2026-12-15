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
import { waitForCourseThumbnailCdnUrl } from "../courseMedia";
import { getThumbnailUploadErrorMessage } from "./basicsState";
import type { DelayedRemoval } from "../course-edit/useDelayedRemoval";
import { usePictureFacts } from "../course-edit/basics/usePictureFacts";
import { usePictureAdjust } from "../course-edit/basics/usePictureAdjust";

type BannerStatus = "idle" | "uploading" | "saving" | "error";

export interface CourseBannerUploadProps {
  courseId: string | null;
  disabled: boolean;
  /** The banner the editor data holds, as last read from the server. */
  serverBannerMediaId: string | null | undefined;
  serverBannerUrl: string | null | undefined;
  /** Saves pending basics first, so the banner's version is current. */
  flushBasicsPersistence: () => Promise<boolean>;
  /** Writes `bannerMediaId` through `PATCH /courses/:id/basics`; resolves with the new version. */
  saveBannerMediaId: (bannerMediaId: string | null) => Promise<number>;
  /** Removes the banner behind the Undo message (useDelayedRemoval). */
  removeLater: DelayedRemoval["remove"];
}

/**
 * The wide picture behind the overview page's hero on desktop, as one row
 * of "Pictures and trailer": the banner small, "Replace" (or "Add banner")
 * and a ⋮ menu to remove it (with Undo for a moment). The banner goes through the same public image
 * pipeline as the thumbnail (aspect kept) and is saved as soon as it is
 * processed; while it is sent the row shows its percent and "Cancel
 * upload", which puts the banner that was there back.
 */
export function CourseBannerUpload({
  courseId,
  disabled,
  serverBannerMediaId,
  serverBannerUrl,
  flushBasicsPersistence,
  saveBannerMediaId,
  removeLater,
}: CourseBannerUploadProps) {
  const [percent, setPercent] = useState<number | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  // A file whose upload failed, held for "Try again".
  const [failedFile, setFailedFile] = useState<File | null>(null);
  const [banner, setBanner] = useState<string | null>(serverBannerUrl ?? null);
  const [status, setStatus] = useState<BannerStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const busy = status === "uploading" || status === "saving";
  // What "Cancel upload" puts back while an upload runs.
  const cancelRef = useRef<(() => void) | null>(null);
  // The row and its main button ("Replace" / "Add banner"): a removal takes
  // the ⋮ menu away, so focus goes to "Add banner", and back after Undo.
  const rowRef = useRef<HTMLDivElement | null>(null);
  const mainButtonRef = useRef<HTMLButtonElement | null>(null);
  // A picked or dropped picture is framed first; the framed copy is sent.
  const adjust = usePictureAdjust({
    shape: "banner",
    title: "Adjust your banner",
    description:
      "Drag the picture and zoom to frame it. Keep the subject out of the left third: the course title sits there.",
    guide: "banner-title",
  });

  // The server's banner wins whenever nothing of ours is in flight.
  useEffect(() => {
    if (busy) return;
    if (!objectUrlRef.current) setBanner(serverBannerUrl ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverBannerMediaId, serverBannerUrl]);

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

  const releaseObjectUrl = () => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    objectUrlRef.current = null;
  };

  function selectFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) adjust.request(file, (adjusted) => void uploadFile(adjusted));
  }

  async function uploadFile(file: File) {
    if (busy) return;
    setFailedFile(null);

    if (!file.type.toLowerCase().startsWith("image/")) {
      return fail("Please choose an image file for the banner.");
    }
    if (file.size <= 0) return fail("The selected banner is empty.");
    if (file.size > MEDIA_MAX_SIZES.image) {
      return fail("Banner images must be 10 MB or smaller.");
    }
    if (!courseId) {
      return fail("Save the course title before uploading a banner.");
    }

    const requestId = ++requestIdRef.current;
    const isActive = () => requestIdRef.current === requestId;
    const previous = banner;
    const preview = URL.createObjectURL(file);
    releaseObjectUrl();
    objectUrlRef.current = preview;
    setBanner(preview);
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
      setBanner(previous);
      setStatus("idle");
      setPercent(null);
    };

    try {
      if (!(await flushBasicsPersistence())) {
        throw new Error("Save the course details before uploading a banner.");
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
        { signal: abort.signal },
      );
      if (!isActive()) return;

      setStatus("saving");
      await saveBannerMediaId(presigned.mediaAssetId);
      if (!isActive()) return;

      releaseObjectUrl();
      setBanner(processedUrl);
      setFileName(file.name);
      setStatus("idle");
    } catch (caught: unknown) {
      if (
        !isActive() ||
        (caught instanceof Error && caught.name === "AbortError")
      ) {
        return;
      }
      releaseObjectUrl();
      setBanner(previous);
      setFailedFile(file);
      fail(
        getThumbnailUploadErrorMessage(caught).replace(/thumbnail/gi, "banner"),
      );
    } finally {
      if (abortRef.current === abort) abortRef.current = null;
      if (isActive()) {
        cancelRef.current = null;
        setPercent(null);
      }
    }
  }

  // The banner goes from the row at once; the removal is sent when its
  // Undo message ends (useDelayedRemoval).
  function remove() {
    if (busy) return;
    const previous = banner;
    const previousName = fileName;
    const requestId = ++requestIdRef.current;
    const isActive = () => requestIdRef.current === requestId;
    releaseObjectUrl();
    setBanner(null);
    setFileName(null);
    setError(null);
    setFailedFile(null);
    setStatus("idle");
    requestAnimationFrame(() => mainButtonRef.current?.focus());

    if (!courseId || !serverBannerMediaId) return;

    removeLater({
      key: "banner",
      label: "Banner",
      send: async () => {
        try {
          if (!(await flushBasicsPersistence())) {
            throw new Error(
              "Save the course details before removing the banner.",
            );
          }
          await saveBannerMediaId(null);
        } catch (caught: unknown) {
          if (isActive()) {
            fail(
              caught instanceof Error
                ? caught.message
                : "Banner removal failed. Please try again.",
            );
          }
          throw caught;
        }
      },
      restore: () => {
        // A new banner chosen since then stays.
        if (!isActive()) return;
        setBanner(previous);
        setFileName(previousName);
      },
      focusAfterUndo: () =>
        rowRef.current
          ?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')
          ?.focus(),
    });
  }

  const locked = disabled || busy;

  const bannerFacts = usePictureFacts(banner, fileName);
  return (
    <>
      <input
        type="file"
        ref={inputRef}
        disabled={locked}
        onChange={selectFile}
        accept="image/*"
        aria-label="Upload banner"
        hidden
      />
      {adjust.dialog}
      <div ref={rowRef} className="contents">
        <PictureRow
          name="Banner"
          detail={
            banner ? (
              <>
                {bannerFacts ? (
                  <span className="block text-(--le-text-2)">
                    {bannerFacts}
                  </span>
                ) : null}
                Across the top of the course page on desktop. Keep the left
                third calm: the title sits there.
              </>
            ) : (
              "Drop a picture here, or choose a file. 1920 × 640 (3:1), up to 10 MB. Keep the left third calm: the title sits there."
            )
          }
          preview={
            banner ? (
              <img
                src={banner}
                alt=""
                className="block h-full w-full object-cover"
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
          onRetry={failedFile ? () => void uploadFile(failedFile) : undefined}
          onChooseAnother={() => inputRef.current?.click()}
          disabled={locked}
          onDropFile={(file) =>
            adjust.request(file, (adjusted) => void uploadFile(adjusted))
          }
          dropLabel="Drop an image for the banner"
          actions={
            <>
              <PictureRowButton
                label={banner ? "Replace" : "Add banner"}
                buttonRef={mainButtonRef}
                onClick={() => inputRef.current?.click()}
                disabled={locked}
              />
              {banner ? (
                <PictureRowMenu
                  name="Banner"
                  disabled={locked}
                  items={[
                    {
                      label: "Remove banner",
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
