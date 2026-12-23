import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { MinusIcon as Minus } from "@phosphor-icons/react/Minus";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { XIcon as X } from "@phosphor-icons/react/X";
import Cropper, { type Area, type Point } from "react-easy-crop";
import { Button } from "./Button";
import type { PictureCropArea } from "../lib/crop-picture";

// Dialogs open at once, and the page's own overflow from before the first one.
let openDialogs = 0;
let scrollBefore = "";

const DEFAULT_CROP: Point = { x: 0, y: 0 };
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

const zoomButtonClasses =
  "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[color-mix(in_srgb,var(--text)_14%,transparent)] bg-transparent text-(--text-secondary) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-45";

export interface PictureAdjustDialogProps {
  imageUrl: string;
  /** The frame's shape, width over height: 3 for the banner, 16 / 9 for a thumbnail. */
  aspect: number;
  /** The furthest the person may zoom in; less for a picture with few pixels to spare. */
  maxZoom?: number;
  /** What see-through parts will be filled with; shown behind the picture. */
  background?: string;
  title: string;
  description: string;
  isSaving: boolean;
  error: string | null;
  onClose: () => void;
  /** The part of the picture inside the frame, in the picture's own pixels. */
  onConfirm: (area: PictureCropArea) => void;
}

/**
 * Where a picture sits in the frame it will be shown in: the person drags it
 * under the frame and zooms in, and the part inside the frame is what is
 * kept. One dialog for every picture that has a fixed shape (the course
 * banner and thumbnails, the laptop wallpaper). Moves with the arrow keys
 * once the frame has focus; the slider and the buttons zoom.
 */
export function PictureAdjustDialog({
  imageUrl,
  aspect,
  maxZoom = MAX_ZOOM,
  background,
  title,
  description,
  isSaving,
  error,
  onClose,
  onConfirm,
}: PictureAdjustDialogProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closedByUs = useRef(false);
  const [crop, setCrop] = useState<Point>(DEFAULT_CROP);
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [area, setArea] = useState<PictureCropArea | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    // The page behind must not scroll while the dialog is open.
    const root = document.documentElement;
    if (openDialogs++ === 0) scrollBefore = root.style.overflow;
    root.style.overflow = "hidden";
    return () => {
      if (--openDialogs === 0) root.style.overflow = scrollBefore;
    };
  }, []);

  // Also on a plain move (Reset at 100% zoom): the kept area is always the one shown.
  const handleCropArea = useCallback((_area: Area, pixels: Area) => {
    setArea(pixels);
  }, []);

  const close = () => {
    if (isSaving) return;
    closedByUs.current = true;
    dialogRef.current?.close();
    onClose();
  };

  const stepZoom = (delta: number) =>
    setZoom((current) =>
      Math.min(
        maxZoom,
        Math.max(MIN_ZOOM, Number((current + delta).toFixed(2))),
      ),
    );

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-labelledby={titleId}
      onClose={() => {
        // A repeat Escape can close a native dialog without a cancel event:
        // keep it open while saving, otherwise tell the page it is gone.
        const dialog = dialogRef.current;
        if (!dialog || dialog.open || closedByUs.current) return;
        if (isSaving) dialog.showModal();
        else onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onKeyDown={(event) => {
        if (event.key !== "Tab") return;
        // Keep Tab inside the dialog: it goes round, not out to the page.
        const items = [
          ...event.currentTarget.querySelectorAll<HTMLElement>(
            "button:not(:disabled), input:not(:disabled), [tabindex='0']",
          ),
        ];
        const first = items[0];
        const last = items[items.length - 1];
        if (!first || !last) return;
        const edge = event.shiftKey ? first : last;
        if (document.activeElement === edge) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }}
      className="fixed inset-0 top-(--app-inset-top) right-(--app-inset-right) bottom-(--app-inset-bottom) left-(--app-inset-left) m-auto max-h-[calc(100dvh-1.5rem-var(--app-inset-top)-var(--app-inset-bottom))] w-[min(calc(100vw-2rem-var(--app-inset-left)-var(--app-inset-right)),36rem)] max-w-none flex-col overflow-hidden rounded-2xl open:flex border border-[color-mix(in_srgb,var(--text)_14%,transparent)] bg-(--surface) p-0 text-(--text) shadow-(--card-floating-shadow) backdrop:bg-[color-mix(in_srgb,var(--canvas)_72%,transparent)] backdrop:backdrop-blur-xs"
    >
      <button
        type="button"
        aria-label={`Close: ${title}`}
        disabled={isSaving}
        onClick={close}
        className="absolute top-3 right-3 inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:opacity-50"
      >
        <X size={18} />
      </button>

      <div className="shrink-0 px-5 pt-5 max-[430px]:px-4 max-[430px]:pt-4">
        <h2
          id={titleId}
          className="m-0 pr-8 text-[1.1rem] font-bold tracking-tight"
        >
          {title}
        </h2>
        <p className="m-0 mt-1 text-[0.84rem] leading-snug text-(--muted)">
          {description}
        </p>
      </div>

      {/* The picture and zoom scroll on a short screen; the title, message and buttons stay in view. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-2 max-[430px]:px-4 max-[430px]:pb-2">
        {/* The frame is the picture's real shape and fills this box, so what is
          inside it is what is kept. On a short screen it gets narrower, so the
          buttons below it stay in view (a drag over the frame cannot scroll). */}
        <div
          className="relative mx-auto mt-4 w-full touch-none overflow-hidden rounded-xl bg-(--canvas) ring-1 ring-[color-mix(in_srgb,var(--text)_14%,transparent)] focus-within:ring-2 focus-within:ring-(--accent) [&_.reactEasyCrop_Container]:rounded-[inherit] [&_.reactEasyCrop_CropArea]:border-0! [&_.reactEasyCrop_CropArea]:shadow-none!"
          style={{
            aspectRatio: aspect,
            width: `min(100%, max(12rem, calc((100dvh - 20rem - var(--app-inset-top) - var(--app-inset-bottom)) * ${aspect})))`,
          }}
          role="group"
          aria-label="Picture frame. Use the arrow keys to move the picture."
        >
          <Cropper
            image={imageUrl}
            crop={crop}
            zoom={zoom}
            aspect={aspect}
            showGrid={false}
            minZoom={MIN_ZOOM}
            maxZoom={maxZoom}
            objectFit="cover"
            style={{ mediaStyle: { backgroundColor: background } }}
            onCropChange={setCrop}
            onCropAreaChange={handleCropArea}
            onCropComplete={handleCropArea}
            onZoomChange={setZoom}
          />
        </div>

        <div className="mt-3">
          <div className="flex items-center justify-between text-[0.72rem] font-bold text-(--text-secondary)">
            <label htmlFor={`${titleId}-zoom`}>Zoom</label>
            <span aria-live="polite" className="text-(--text) tabular-nums">
              {Math.round(zoom * 100)}%
            </span>
          </div>
          <div className="mt-1 flex items-center gap-2">
            <button
              type="button"
              aria-label="Zoom out"
              className={zoomButtonClasses}
              disabled={isSaving || zoom <= MIN_ZOOM}
              onClick={() => stepZoom(-0.1)}
            >
              <Minus size={16} weight="bold" />
            </button>
            <input
              id={`${titleId}-zoom`}
              type="range"
              min={MIN_ZOOM}
              max={maxZoom}
              step={0.05}
              value={zoom}
              disabled={isSaving || maxZoom <= MIN_ZOOM}
              onChange={(event) => setZoom(Number(event.target.value))}
              className="min-w-0 flex-1 accent-(--accent)"
            />
            <button
              type="button"
              aria-label="Zoom in"
              className={zoomButtonClasses}
              disabled={isSaving || zoom >= maxZoom}
              onClick={() => stepZoom(0.1)}
            >
              <Plus size={16} weight="bold" />
            </button>
          </div>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap justify-end gap-2 px-5 pt-2 pb-5 max-[430px]:px-4 max-[430px]:pb-4">
        {error ? (
          <p
            role="alert"
            className="m-0 mb-1 basis-full text-[0.8rem] text-(--danger)"
          >
            {error}
          </p>
        ) : null}
        <Button
          variant="quiet"
          className="rounded-lg px-3 text-[0.84rem] font-semibold"
          disabled={isSaving}
          onClick={() => {
            setCrop(DEFAULT_CROP);
            setZoom(MIN_ZOOM);
          }}
        >
          Reset
        </Button>
        <Button
          variant="quiet"
          className="rounded-lg px-3 text-[0.84rem] font-semibold"
          disabled={isSaving}
          onClick={close}
        >
          Cancel
        </Button>
        <Button
          variant="primary"
          className="inline-flex items-center gap-1.5 rounded-lg px-4 text-[0.84rem] font-semibold"
          disabled={isSaving || !area || area.width < 1 || area.height < 1}
          onClick={() => area && onConfirm(area)}
        >
          {isSaving ? (
            <>
              <CircleNotch size={15} className="animate-spin" />
              Preparing…
            </>
          ) : (
            <>
              <Check size={15} weight="bold" />
              Use picture
            </>
          )}
        </Button>
      </div>
    </dialog>
  );
}
