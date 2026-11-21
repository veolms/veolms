import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { ImageSquareIcon as ImageSquare } from "@phosphor-icons/react/ImageSquare";
import { useQueryClient } from "@tanstack/react-query";
import { SITE_SAFE_HREF, type SiteImage } from "@veolms/contracts";
import { useId, useRef, useState } from "react";
import { waitForCourseThumbnailCdnUrl } from "../../courses/courseMedia";
import { mediaKeys, mediaService } from "../../services/media";
import {
  fieldLabelClasses,
  smallButtonClasses,
  textInputClasses,
} from "./editorStyles";
import { ImageLibrary } from "./ImageLibrary";
import { prepareImage } from "./prepareImage";

const MAX_BYTES = 10 * 1024 * 1024;

type Source = "library" | "address" | null;

/**
 * A picture for a section: uploaded (dropped on the slot or chosen), taken
 * from the pictures uploaded before, or by address. Our own uploads keep
 * their asset id and size, so the live page can send phones a smaller copy.
 */
export function ImageField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: SiteImage;
  /**
   * A new picture, or how to change the one there is when the change
   * lands: an upload finishes later, after other edits.
   */
  onChange: (
    value: SiteImage | ((previous: SiteImage) => SiteImage),
    typing?: boolean,
  ) => void;
}) {
  const altId = useId();
  const addressId = useId();
  const input = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();
  const [state, setState] = useState<"idle" | "uploading" | "error">("idle");
  const [message, setMessage] = useState("");
  const [source, setSource] = useState<Source>(null);
  const [address, setAddress] = useState("");
  const [dragging, setDragging] = useState(false);

  function fail(text: string) {
    setState("error");
    setMessage(text);
  }

  async function upload(original: File) {
    if (!original.type.startsWith("image/")) {
      fail("Choose an image file.");
      return;
    }
    setState("uploading");
    try {
      const { file, width, height } = await prepareImage(original);
      if (file.size > MAX_BYTES) {
        fail("Choose an image under 10 MB.");
        return;
      }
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
      onChange((previous) => ({
        src: url,
        alt: previous.alt,
        assetId: presigned.mediaAssetId,
        width,
        height,
      }));
      void queryClient.invalidateQueries({
        queryKey: mediaKeys.imageLibrary(),
      });
      setState("idle");
      setSource(null);
    } catch (error) {
      fail(
        error instanceof Error
          ? error.message
          : "The picture couldn't be uploaded.",
      );
    }
  }

  function applyAddress() {
    const href = address.trim();
    if (!SITE_SAFE_HREF.test(href) || !href.startsWith("https://")) {
      fail("Use an address that starts with https://");
      return;
    }
    onChange((previous) => ({ src: href, alt: previous.alt }));
    setState("idle");
    setSource(null);
    setAddress("");
  }

  const uploading = state === "uploading";
  return (
    <div className="grid gap-2">
      <span className={`${fieldLabelClasses} mb-0`}>{label}</span>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label={value.src ? "Change the picture" : "Upload a picture"}
          disabled={uploading}
          onClick={() => input.current?.click()}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer.files[0];
            if (file) void upload(file);
          }}
          className={`flex aspect-video w-24 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border-2 border-dashed p-0 text-(--muted) ${
            dragging
              ? "border-(--accent) bg-(--accent)/10"
              : "border-transparent bg-[color-mix(in_srgb,var(--text)_6%,transparent)]"
          }`}
        >
          {uploading ? (
            <CircleNotch
              size={20}
              className="animate-spin"
              aria-hidden="true"
            />
          ) : value.src ? (
            <img src={value.src} alt="" className="size-full object-cover" />
          ) : (
            <ImageSquare size={22} aria-hidden="true" />
          )}
        </button>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <button
            type="button"
            className={smallButtonClasses}
            disabled={uploading}
            onClick={() => input.current?.click()}
          >
            {uploading ? "Uploading…" : value.src ? "Change" : "Upload"}
          </button>
          <LinkButton
            pressed={source === "library"}
            onClick={() => setSource(source === "library" ? null : "library")}
          >
            Library
          </LinkButton>
          <LinkButton
            pressed={source === "address"}
            onClick={() => setSource(source === "address" ? null : "address")}
          >
            Address
          </LinkButton>
          {value.src ? (
            <button
              type="button"
              className="cursor-pointer border-none bg-transparent p-0 text-[12.5px] font-semibold text-(--muted) hover:text-rose-500"
              onClick={() => onChange({ src: "", alt: "" })}
            >
              Remove
            </button>
          ) : null}
        </div>
      </div>
      <span className="text-[11.5px] text-(--muted)">
        {value.sample && !value.src
          ? "A sample drawing shows until you add your own picture. Pages with your own face build more trust."
          : "Or drop a picture on the square. Big photos are made smaller first."}
      </span>
      {state === "error" ? (
        <span className="text-[12px] text-rose-500">{message}</span>
      ) : null}

      {source === "library" ? (
        <ImageLibrary
          selectedId={value.assetId}
          onPick={(image) => {
            onChange((previous) => ({
              src: image.url,
              alt: previous.alt,
              assetId: image.id,
              ...(image.width ? { width: image.width } : {}),
              ...(image.height ? { height: image.height } : {}),
            }));
            setSource(null);
          }}
        />
      ) : null}
      {source === "address" ? (
        <div className="grid gap-1.5">
          <label className="block" htmlFor={addressId}>
            <span className={fieldLabelClasses}>Picture address</span>
            <span className="flex gap-2">
              <input
                id={addressId}
                className={textInputClasses}
                value={address}
                placeholder="https://"
                maxLength={2000}
                onChange={(event) => setAddress(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applyAddress();
                  }
                }}
              />
              <button
                type="button"
                className={smallButtonClasses}
                onClick={applyAddress}
              >
                Use
              </button>
            </span>
          </label>
          <span className="text-[11.5px] text-(--muted)">
            Uploading is better: phones then get a smaller copy.
          </span>
        </div>
      ) : null}

      {value.src ? (
        <label className="block" htmlFor={altId}>
          <span className={fieldLabelClasses}>
            What it shows (for people who can’t see it)
          </span>
          <input
            id={altId}
            className={textInputClasses}
            value={value.alt}
            maxLength={200}
            onChange={(event) => {
              const alt = event.target.value;
              onChange((previous) => ({ ...previous, alt }), true);
            }}
          />
          {!value.alt.trim() ? (
            <span className="mt-1 block text-[11.5px] text-(--muted)">
              A few words help people using screen readers, and search.
            </span>
          ) : null}
        </label>
      ) : null}
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
    </div>
  );
}

function LinkButton({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`cursor-pointer border-none bg-transparent p-0 text-[12.5px] font-semibold ${
        pressed ? "text-(--accent)" : "text-(--muted) hover:text-(--text)"
      }`}
    >
      {children}
    </button>
  );
}
