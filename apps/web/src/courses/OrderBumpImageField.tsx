import { useId, useRef, useState } from "react";
import { Button } from "../components/Button";
import { mediaService } from "../services/media";
import { waitForCourseThumbnailCdnUrl } from "./courseMedia";

const MAX_BYTES = 10 * 1024 * 1024;

/**
 * The add-on's picture, uploaded through the media presign flow. The offer
 * keeps the media asset id; the address is only for the preview.
 */
export function OrderBumpImageField({
  imageUrl,
  disabled,
  onChange,
}: {
  imageUrl: string | null;
  disabled: boolean;
  onChange: (image: { mediaId: string; url: string } | null) => void;
}) {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"idle" | "uploading" | "error">("idle");
  const [message, setMessage] = useState("");

  async function upload(file: File) {
    if (!file.type.startsWith("image/")) {
      setState("error");
      setMessage("Choose an image file.");
      return;
    }
    if (file.size > MAX_BYTES) {
      setState("error");
      setMessage("Choose an image under 10 MB.");
      return;
    }
    setState("uploading");
    try {
      const presigned = await mediaService.presignMediaUpload({
        filename: file.name,
        contentType: file.type,
        fileSize: file.size,
        type: "image",
        visibility: "public",
      });
      await mediaService.uploadFileToPresignedUrl(presigned.uploadUrl, file);
      await mediaService.confirmUpload(presigned.mediaAssetId);
      const url = await waitForCourseThumbnailCdnUrl(presigned.mediaAssetId);
      if (!url || !/^https?:\/\//u.test(url)) {
        throw new Error("The picture couldn't be published. Try again.");
      }
      onChange({ mediaId: presigned.mediaAssetId, url });
      setState("idle");
    } catch (error) {
      setState("error");
      setMessage(
        error instanceof Error
          ? error.message
          : "The picture couldn't be uploaded.",
      );
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label
        htmlFor={inputId}
        className="text-[0.84rem] font-semibold text-(--text-secondary)"
      >
        Picture (optional)
      </label>
      <div className="flex items-center gap-3">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt=""
            className="h-14 w-14 rounded-lg border border-[color-mix(in_srgb,var(--text)_10%,transparent)] object-cover"
          />
        ) : null}
        <input
          id={inputId}
          ref={input}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void upload(file);
          }}
        />
        <Button
          type="button"
          variant="quiet"
          disabled={disabled || state === "uploading"}
          onClick={() => input.current?.click()}
        >
          {state === "uploading"
            ? "Uploading…"
            : imageUrl
              ? "Change picture"
              : "Upload picture"}
        </Button>
        {imageUrl ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(null)}
            className="cursor-pointer border-none bg-transparent p-0 text-[0.8rem] font-semibold text-(--muted) hover:text-rose-500 disabled:opacity-55"
          >
            Remove
          </button>
        ) : null}
      </div>
      {state === "error" ? (
        <p className="m-0 text-[0.8rem] text-red-400">{message}</p>
      ) : null}
    </div>
  );
}
