import { useEffect, useState } from "react";

/** "412 KB" or "1.1 MB". */
function sizeWords(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A name storage made up rather than one a person chose: a size or variant
 * word ("full.webp", "original.png"), a UUID, a long hex hash, or a long
 * run of letters and digits with no separators.
 */
const STORAGE_WORDS =
  /^(full|original|default|large|medium|small|thumb|thumbnail|\d+w?|\d+x\d+)$/iu;
function isStorageName(fileName: string): boolean {
  const base = fileName.replace(/\.[a-z0-9]+$/iu, "");
  return (
    STORAGE_WORDS.test(base) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(
      base,
    ) ||
    /^[0-9a-f]{16,}$/iu.test(base) ||
    /^(?=.*\d)(?=.*[a-z])[a-z0-9]{20,}$/iu.test(base)
  );
}

/**
 * The last part of the picture's address when a person chose it; null for
 * a local preview or a name storage made up.
 */
function nameFrom(src: string): string | null {
  if (/^(blob|data):/u.test(src)) return null;
  try {
    const path = new URL(src, window.location.href).pathname;
    const last = path.split("/").filter(Boolean).pop();
    if (!last) return null;
    const name = decodeURIComponent(last);
    return isStorageName(name) ? null : name;
  } catch {
    return null;
  }
}

interface Facts {
  src: string;
  size?: string;
  bytes?: string;
}

/**
 * A set picture's facts as the Basics board writes them: "name, 1280 ×
 * 720, 412 KB". All of it is read in the browser: the name from the
 * address, the size from the loaded image, and the bytes from a HEAD
 * request's Content-Length when it can be read (left out otherwise).
 * `knownName` (a file picked in this visit) wins over the address.
 */
export function usePictureFacts(
  src: string | null,
  knownName?: string | null,
): string | null {
  const [facts, setFacts] = useState<Facts | null>(null);

  useEffect(() => {
    if (!src) return;
    let live = true;
    const image = new Image();
    image.onload = () => {
      if (!live || !image.naturalWidth) return;
      const size = `${image.naturalWidth} × ${image.naturalHeight}`;
      setFacts((was) => ({ ...(was?.src === src ? was : { src }), size }));
    };
    image.src = src;
    // The HEAD request stops when the picture changes or the row goes.
    const headRequest = new AbortController();
    if (!/^(blob|data):/u.test(src)) {
      fetch(src, { method: "HEAD", signal: headRequest.signal })
        .then((response) => {
          const length = Number(response.headers.get("content-length"));
          if (!live || !response.ok || !(length > 0)) return;
          const bytes = sizeWords(length);
          setFacts((was) => ({
            ...(was?.src === src ? was : { src }),
            bytes,
          }));
        })
        .catch(() => {});
    }
    return () => {
      live = false;
      image.onload = null;
      headRequest.abort();
    };
  }, [src]);

  if (!src) return null;
  const mine = facts?.src === src ? facts : null;
  const parts = [knownName || nameFrom(src), mine?.size, mine?.bytes].filter(
    (part): part is string => Boolean(part),
  );
  return parts.length > 0 ? parts.join(", ") : null;
}
