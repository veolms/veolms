import { WHATSAPP_MEDIA_TYPES, type WhatsAppHeader } from "@veolms/contracts";
import { useContext, useRef, useState, type DragEvent } from "react";

import { Button } from "../../../components/Button";
import { cn } from "../../../lib/utils";
import { whatsAppMarketingService } from "../../../services/whatsapp-marketing";
import { useKeptUpload } from "../../useKeptUpload";
import { TemplateSlotsContext } from "./mediaSlots";
import type { FieldProps } from "./problems";
import type { MediaHeaderType } from "./templateDraft";

const WORDS: Record<MediaHeaderType, { name: string; formats: string }> = {
  image: { name: "picture", formats: "JPG or PNG" },
  video: { name: "video", formats: "MP4" },
  document: { name: "document", formats: "PDF" },
};

type MediaHeader = Extract<WhatsAppHeader, { type: MediaHeaderType }>;

/** Uploads the header's file by click or drop, with progress. */
export function HeaderMediaField({
  id,
  slot,
  header,
  onChange,
  field,
}: {
  id: string;
  /** "header", or "card:<place>". */
  slot: string;
  header: MediaHeader;
  onChange: (header: MediaHeader) => void;
  field: FieldProps;
}) {
  const input = useRef<HTMLInputElement>(null);
  const slots = useContext(TemplateSlotsContext);
  const [over, setOver] = useState(false);
  const { contentTypes, maxBytes } = WHATSAPP_MEDIA_TYPES[header.type];
  const words = WORDS[header.type];
  const limit = `${words.formats}, up to ${maxBytes / 1024 / 1024} MB`;
  const has = Boolean(header.mediaId || header.url);

  const kept = useKeptUpload({
    slot: `${slots}${slot}`,
    check: (file) =>
      !contentTypes.includes(file.type)
        ? `Choose a ${words.formats} file.`
        : file.size > maxBytes
          ? `That file is too big. Use ${limit}.`
          : "",
    upload: (file, onProgress, signal) =>
      whatsAppMarketingService.uploadMedia(
        header.type,
        file,
        ({ percent }) => onProgress(percent),
        signal,
      ),
    onUploaded: (media) =>
      onChange({
        type: header.type,
        mediaId: media.mediaId,
        url: media.url,
        contentType: media.contentType,
        fileName: media.fileName,
      }),
  });
  const { progress, error } = kept;

  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    const file = event.dataTransfer.files[0];
    if (file) kept.choose(file);
  }

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
      className={cn(
        "grid justify-items-center gap-2 rounded-xl border border-dashed px-4 py-4 text-center",
        over
          ? "border-(--accent) bg-(--accent)/8"
          : "border-[color-mix(in_srgb,var(--text)_18%,transparent)]",
      )}
    >
      <input
        ref={input}
        type="file"
        accept={contentTypes.join(",")}
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) kept.choose(file);
        }}
      />
      {/* The chosen file, until it is in the template. */}
      {kept.preview ? (
        header.type === "video" ? (
          <video
            src={kept.preview}
            muted
            className="max-h-28 max-w-full rounded-lg"
          />
        ) : (
          <img
            src={kept.preview}
            alt=""
            className="max-h-28 max-w-full rounded-lg object-contain"
          />
        )
      ) : null}
      {kept.failed ? (
        <>
          <p className="m-0 max-w-full truncate text-[13px] font-semibold text-(--text)">
            {kept.file?.name}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button id={id} variant="quiet" onClick={kept.retry}>
              Try again
            </Button>
            <Button variant="quiet" onClick={() => input.current?.click()}>
              Replace
            </Button>
            <Button variant="quiet" onClick={kept.clear}>
              Remove
            </Button>
          </div>
        </>
      ) : progress !== null ? (
        <>
          <progress
            value={progress}
            max={100}
            aria-label={`Uploading ${words.name}`}
            className="h-2 w-full max-w-60 accent-(--accent)"
          />
          <p className="m-0 text-[12px] text-(--muted)">
            Uploading… {progress}%
          </p>
        </>
      ) : (
        <>
          {has ? (
            <p className="m-0 max-w-full truncate text-[13px] font-semibold text-(--text)">
              {header.fileName || `Your ${words.name}`}
            </p>
          ) : (
            <p className="m-0 text-sm leading-6 text-(--text)">
              Drag and drop to upload
              <br />
              Or{" "}
              <button
                type="button"
                id={id}
                aria-invalid={field.invalid}
                aria-describedby={field.describedBy}
                onClick={() => input.current?.click()}
                className="relative cursor-pointer rounded border-none bg-transparent p-0 text-(--accent) before:absolute before:-inset-x-1 before:-inset-y-2.5 hover:underline focus-visible:outline-2 focus-visible:outline-(--accent)"
              >
                choose files on your device
              </button>
            </p>
          )}
          {has ? (
            <div className="flex flex-wrap justify-center gap-2">
              <Button
                id={id}
                variant="quiet"
                aria-invalid={field.invalid}
                aria-describedby={field.describedBy}
                onClick={() => input.current?.click()}
              >
                Replace
              </Button>
              <Button
                variant="quiet"
                onClick={() => {
                  kept.clear();
                  onChange({
                    type: header.type,
                    mediaId: "",
                    url: "",
                    contentType: "",
                    fileName: "",
                  });
                }}
              >
                Remove
              </Button>
            </div>
          ) : null}
          <p className="m-0 text-[12px] text-(--muted)">{limit}</p>
        </>
      )}
      {error ? (
        <p role="alert" className="m-0 text-[12px] text-rose-500">
          {error}
        </p>
      ) : null}
    </div>
  );
}
