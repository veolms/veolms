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
  /** Which pick this is; a later pick or `cancel` makes it stale. */
  turn: number;
}

/**
 * Puts focus back on what opened the dialog. That button is disabled while
 * the upload runs, so wait until it is enabled again (unless focus has gone
 * somewhere else meanwhile).
 */
function restoreFocus(opener: Element | null) {
  if (!(opener instanceof HTMLElement) || !opener.isConnected) return;
  const focusIfFree = () => {
    const active = document.activeElement;
    if (active && active !== document.body) return false;
    opener.focus();
    return true;
  };
  if (!opener.matches(":disabled") && focusIfFree()) return;
  // The upload may disable it a moment from now: focus it when it is enabled.
  const watcher = new MutationObserver(() => {
    if (!opener.isConnected) watcher.disconnect();
    else if (!opener.matches(":disabled") && focusIfFree())
      watcher.disconnect();
  });
  watcher.observe(opener, { attributes: true, attributeFilter: ["disabled"] });
  setTimeout(() => watcher.disconnect(), 60_000);
}

/**
 * The adjust step before a picture is uploaded: `request(file, onReady)`
 * opens the dialog; "Use picture" cuts the framed part out of the file and
 * hands that new file to `onReady`. A file the upload would refuse anyway
 * (not a PNG, JPG, WebP or GIF, empty, over the size limit) or that this browser cannot
 * show (or whose dialog cannot be fetched) skips the dialog and goes
 * straight to `onReady`, so the upload's own message shows. Render `dialog`
 * once.
 *
 * `onReady` is the editor's latest upload, read when the picture is ready,
 * not when it was picked. A pick belongs to its `scope` (the course being
 * edited): when that changes, or on `cancel()` (the picture was removed, or
 * a file was refused), a pick still being read or adjusted is dropped.
 */
export function usePictureAdjust(options: {
  shape: keyof typeof PICTURE_SHAPES;
  title: string;
  description: string;
  scope?: string | null;
  onReady: (adjusted: File) => void;
}) {
  const { shape, title, description, scope } = options;
  const onReadyRef = useRef(options.onReady);
  onReadyRef.current = options.onReady;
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

  /** Drops a pick that is still being read or adjusted. */
  const cancel = useCallback(() => {
    latest.current += 1;
    setPending(null);
    setError(null);
  }, []);

  // A pick belongs to the course it was made in.
  // Saving a new course gives it an id (null → id): that is not a move.
  const lastScope = useRef(scope);
  useEffect(() => {
    if (lastScope.current && lastScope.current !== scope) cancel();
    lastScope.current = scope;
  }, [scope, cancel]);

  const request = useCallback((file: File) => {
    // Every pick counts, also one that skips the dialog: it cancels an earlier one still reading.
    const turn = ++latest.current;
    const adjustable =
      (LESSON_CONTENT_MIME_TYPES.image as readonly string[]).includes(
        file.type.toLowerCase(),
      ) &&
      file.size > 0 &&
      file.size <= MEDIA_MAX_SIZES.image;
    if (!adjustable) {
      onReadyRef.current(file);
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
        setPending({ file, url, opener, turn });
      },
      () => {
        URL.revokeObjectURL(url);
        if (mounted.current && turn === latest.current) {
          onReadyRef.current(file);
        }
      },
    );
  }, []);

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
              // Removed, replaced or left meanwhile: nothing to send.
              if (!mounted.current || pending.turn !== latest.current) return;
              setPending(null);
              // The dialog is still on screen for this render.
              setTimeout(() => restoreFocus(pending.opener), 0);
              onReadyRef.current(adjusted);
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

  return { request, cancel, dialog };
}
