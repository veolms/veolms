import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { MinusIcon as Minus } from "@phosphor-icons/react/Minus";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { useCallback, useEffect, useState } from "react";
import Cropper, { type Area, type Point } from "react-easy-crop";

import {
  createAvatarCropFile,
  type AvatarCropAreaPixels,
} from "../../settings/avatar-image-processing";
import { ChatDialog } from "../ChatDialogs";

const DEFAULT_CROP: Point = { x: 0, y: 0 };
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

function errorText(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return "We couldn't process that photo. Please try another image.";
}

/**
 * Circular avatar crop/rotate tool for a chat bot, matching Chat's
 * dialog theme so it opens over Contact info or Chat Settings cleanly.
 */
export function AssistantAvatarCropDialog({
  name,
  imageUrl,
  fileName,
  saving,
  onClose,
  onConfirm,
}: {
  name: string;
  imageUrl: string;
  fileName: string;
  saving: boolean;
  onClose: () => void;
  onConfirm: (file: File) => Promise<void>;
}) {
  const [crop, setCrop] = useState<Point>(DEFAULT_CROP);
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [rotation, setRotation] = useState(0);
  const [pixels, setPixels] = useState<AvatarCropAreaPixels | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setCrop(DEFAULT_CROP);
    setZoom(MIN_ZOOM);
    setRotation(0);
    setPixels(null);
    setError("");
  }, [imageUrl]);

  const handleCropComplete = useCallback((_area: Area, nextPixels: Area) => {
    setPixels(nextPixels);
  }, []);

  const busy = saving || processing;

  const rotateBy = (degrees: number) => {
    if (busy) return;
    setRotation((current) => (current + degrees + 360) % 360);
  };

  async function confirm() {
    if (busy || !pixels) return;
    setProcessing(true);
    setError("");
    try {
      const file = await createAvatarCropFile(
        imageUrl,
        pixels,
        rotation,
        fileName,
      );
      await onConfirm(file);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setProcessing(false);
    }
  }

  return (
    <ChatDialog
      title={`Edit ${name} profile photo`}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="h-9 cursor-pointer rounded-full border-0 bg-transparent px-4 text-[0.86rem] font-semibold text-(--text-secondary) hover:bg-(--chat-hover) disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !pixels}
            onClick={() => void confirm()}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border-0 bg-(--accent) px-4 text-[0.86rem] font-semibold text-(--on-accent) hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? (
              <>
                <CircleNotch size={16} className="animate-spin" />
                Saving…
              </>
            ) : (
              <>
                <Check size={16} />
                Save photo
              </>
            )}
          </button>
        </div>
      }
    >
      <p className="m-0 mb-3 text-[0.84rem] text-(--muted)">
        Drag to position, zoom or rotate, then save the circular photo for{" "}
        {name}.
      </p>
      <div className="relative h-64 w-full overflow-hidden rounded-xl bg-black/80">
        <Cropper
          image={imageUrl}
          crop={crop}
          zoom={zoom}
          rotation={rotation}
          aspect={1}
          cropShape="round"
          showGrid={false}
          minZoom={MIN_ZOOM}
          maxZoom={MAX_ZOOM}
          objectFit="contain"
          onCropChange={setCrop}
          onCropComplete={handleCropComplete}
          onZoomChange={setZoom}
          onRotationChange={setRotation}
        />
      </div>

      <div className="mt-4 flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <span className="w-12 text-[0.8rem] text-(--muted)">Zoom</span>
          <button
            type="button"
            aria-label="Zoom out"
            disabled={busy || zoom <= MIN_ZOOM}
            onClick={() =>
              setZoom((z) => Math.max(MIN_ZOOM, Number((z - 0.1).toFixed(2))))
            }
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full border-0 bg-(--chat-input) text-(--text) hover:bg-(--chat-hover) disabled:cursor-default disabled:opacity-40"
          >
            <Minus size={16} />
          </button>
          <input
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={0.05}
            value={zoom}
            aria-label="Zoom photo"
            disabled={busy}
            onChange={(event) => setZoom(Number(event.target.value))}
            className="min-w-0 flex-1 accent-(--accent)"
          />
          <button
            type="button"
            aria-label="Zoom in"
            disabled={busy || zoom >= MAX_ZOOM}
            onClick={() =>
              setZoom((z) => Math.min(MAX_ZOOM, Number((z + 0.1).toFixed(2))))
            }
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full border-0 bg-(--chat-input) text-(--text) hover:bg-(--chat-hover) disabled:cursor-default disabled:opacity-40"
          >
            <Plus size={16} />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-12 text-[0.8rem] text-(--muted)">Rotate</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => rotateBy(-90)}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-solid border-(--chat-line) bg-transparent px-3 text-[0.8rem] text-(--text) hover:bg-(--chat-hover) disabled:opacity-50"
            >
              <ArrowCounterClockwise size={16} />
              Left
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => rotateBy(90)}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-solid border-(--chat-line) bg-transparent px-3 text-[0.8rem] text-(--text) hover:bg-(--chat-hover) disabled:opacity-50"
            >
              <ArrowClockwise size={16} />
              Right
            </button>
          </div>
          <span className="text-[0.78rem] text-(--muted) tabular-nums">
            {rotation}°
          </span>
        </div>
      </div>

      {error ? (
        <p role="alert" className="m-0 mt-3 text-[0.82rem] text-red-500">
          {error}
        </p>
      ) : null}
    </ChatDialog>
  );
}
