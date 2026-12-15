import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { MEDIA_MAX_SIZES } from "@veolms/contracts";
import { cropPictureToFile } from "../../../lib/crop-picture";

// Needed only once a picture is picked, so it is not part of the editor.
const PictureAdjustDialog = lazy(() =>
  import("../../../components/PictureAdjustDialog").then((module) => ({
    default: module.PictureAdjustDialog,
  })),
);

/** The shapes pictures are adjusted to on upload. */
export const PICTURE_SHAPES = {
  /** The course banner: 3:1, 1920 × 640. */
  banner: { aspect: 3, maxWidth: 1920 },
  /** A course or lesson thumbnail: 16:9, 1280 × 720. */
  thumbnail: { aspect: 16 / 9, maxWidth: 1280 },
} as const;

interface Pending {
  file: File;
  url: string;
  onReady: (adjusted: File) => void;
}

/**
 * The adjust step before a picture is uploaded: `request(file, onReady)`
 * opens the dialog; "Use picture" cuts the framed part out of the file and
 * hands that new file to `onReady`. A file the upload would refuse anyway
 * (not a picture, empty, over the size limit) skips the dialog and goes
 * straight to `onReady`, so its own message shows. Render `dialog` once.
 */
export function usePictureAdjust(options: {
  shape: keyof typeof PICTURE_SHAPES;
  title: string;
  description: string;
  guide?: "banner-title";
}) {
  const { shape, title, description, guide } = options;
  const [pending, setPending] = useState<Pending | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingUrl = pending?.url;

  useEffect(
    () => () => {
      if (pendingUrl) URL.revokeObjectURL(pendingUrl);
    },
    [pendingUrl],
  );

  const request = useCallback(
    (file: File, onReady: (adjusted: File) => void) => {
      const adjustable =
        file.type.toLowerCase().startsWith("image/") &&
        file.size > 0 &&
        file.size <= MEDIA_MAX_SIZES.image;
      if (!adjustable) {
        onReady(file);
        return;
      }
      setError(null);
      setPending({ file, url: URL.createObjectURL(file), onReady });
    },
    [],
  );

  const dialog = pending ? (
    <Suspense fallback={null}>
      <PictureAdjustDialog
        imageUrl={pending.url}
        aspect={PICTURE_SHAPES[shape].aspect}
        title={title}
        description={description}
        guide={guide}
        isSaving={working}
        error={error}
        onClose={() => setPending(null)}
        onConfirm={(area) => {
          setWorking(true);
          setError(null);
          cropPictureToFile(
            pending.url,
            area,
            PICTURE_SHAPES[shape].maxWidth,
            pending.file.name,
          )
            .then((adjusted) => {
              setPending(null);
              pending.onReady(adjusted);
            })
            .catch((caught: unknown) =>
              setError(
                caught instanceof Error
                  ? caught.message
                  : "The picture could not be prepared.",
              ),
            )
            .finally(() => setWorking(false));
        }}
      />
    </Suspense>
  ) : null;

  return { request, dialog };
}
