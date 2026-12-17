import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { LESSON_CONTENT_MIME_TYPES, MEDIA_MAX_SIZES } from "@veolms/contracts";
import { cropPictureToFile, loadImage } from "../../../lib/crop-picture";

// Needed only once a picture is picked, so it is not part of the editor.
const loadDialog = () => import("../../../components/PictureAdjustDialog");
const PictureAdjustDialog = lazy(() =>
  loadDialog().then((module) => ({ default: module.PictureAdjustDialog })),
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
  /** What had focus when the picture was picked; gets it back afterwards. */
  opener: Element | null;
  onReady: (adjusted: File) => void;
}

/**
 * The adjust step before a picture is uploaded: `request(file, onReady)`
 * opens the dialog; "Use picture" cuts the framed part out of the file and
 * hands that new file to `onReady`. A file the upload would refuse anyway
 * (not a PNG, JPG, WebP or GIF, empty, over the size limit) or that this browser cannot
 * show (or whose dialog cannot be fetched) skips the dialog and goes
 * straight to `onReady`, so the upload's own message shows. Render `dialog`
 * once.
 */
export function usePictureAdjust(options: {
  shape: keyof typeof PICTURE_SHAPES;
  title: string;
  description: string;
}) {
  const { shape, title, description } = options;
  const [pending, setPending] = useState<Pending | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pendingUrl = pending?.url;
  const mounted = useRef(true);
  // A later pick wins: an earlier file that finishes decoding afterwards is dropped.
  const latest = useRef(0);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(
    () => () => {
      if (pendingUrl) URL.revokeObjectURL(pendingUrl);
    },
    [pendingUrl],
  );

  const request = useCallback(
    (file: File, onReady: (adjusted: File) => void) => {
      // Every pick counts, also one that skips the dialog: it cancels an earlier one still reading.
      const turn = ++latest.current;
      const adjustable =
        (LESSON_CONTENT_MIME_TYPES.image as readonly string[]).includes(
          file.type.toLowerCase(),
        ) &&
        file.size > 0 &&
        file.size <= MEDIA_MAX_SIZES.image;
      if (!adjustable) {
        onReady(file);
        return;
      }
      const url = URL.createObjectURL(file);
      const opener = document.activeElement;
      // Everything that can fail happens before the dialog opens, so it is
      // never left blank or crashing the editor.
      Promise.all([loadImage(url), loadDialog()]).then(
        () => {
          if (!mounted.current || turn !== latest.current) {
            URL.revokeObjectURL(url);
            return;
          }
          setError(null);
          setPending({ file, url, opener, onReady });
        },
        () => {
          URL.revokeObjectURL(url);
          if (turn === latest.current) onReady(file);
        },
      );
    },
    [],
  );

  const dialog = pending ? (
    <Suspense fallback={null}>
      <PictureAdjustDialog
        key={pending.url}
        imageUrl={pending.url}
        aspect={PICTURE_SHAPES[shape].aspect}
        title={title}
        description={description}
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
              const { opener } = pending;
              if (opener instanceof HTMLElement && opener.isConnected) {
                // The dialog is still on screen for this render.
                setTimeout(() => opener.focus(), 0);
              }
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
