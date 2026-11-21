import type { MediaImageLibraryItem } from "@veolms/contracts";
import { CenteredLoadingSpinner } from "../../components/LoadingSpinner";
import { useImageLibrary } from "../../services/media";
import { smallButtonClasses } from "./editorStyles";

/**
 * Pictures uploaded before (for any page or course), to use again without
 * uploading them twice. Read only while open, a page at a time.
 */
export function ImageLibrary({
  selectedId,
  onPick,
}: {
  selectedId: string | undefined;
  onPick: (image: MediaImageLibraryItem) => void;
}) {
  const library = useImageLibrary(true);
  const images = library.data?.pages.flatMap((page) => page.images) ?? [];

  if (library.isLoading) {
    return (
      <CenteredLoadingSpinner label="Loading pictures" className="min-h-24" />
    );
  }
  if (library.isError) {
    return (
      <p className="m-0 text-[12px] text-rose-500">
        The pictures couldn’t load.{" "}
        <button
          type="button"
          className="cursor-pointer border-none bg-transparent p-0 font-semibold text-(--accent)"
          onClick={() => void library.refetch()}
        >
          Try again
        </button>
      </p>
    );
  }
  if (images.length === 0) {
    return (
      <p className="m-0 text-[12px] text-(--muted)">
        No pictures yet. Pictures you upload show up here to use again.
      </p>
    );
  }
  return (
    <div className="grid gap-2">
      <ul
        aria-label="Uploaded pictures"
        className="m-0 grid max-h-64 list-none grid-cols-3 gap-1.5 overflow-y-auto p-0"
      >
        {images.map((image) => (
          <li key={image.id}>
            <button
              type="button"
              title={image.filename}
              aria-label={`Use ${image.filename}`}
              aria-pressed={image.id === selectedId}
              onClick={() => onPick(image)}
              className={`block aspect-square w-full cursor-pointer overflow-hidden rounded-lg border-2 bg-[color-mix(in_srgb,var(--text)_6%,transparent)] p-0 ${
                image.id === selectedId
                  ? "border-(--accent)"
                  : "border-transparent hover:border-(--accent)/50"
              }`}
            >
              <img
                src={image.thumbnailUrl}
                alt=""
                loading="lazy"
                decoding="async"
                className="size-full object-cover"
                // The small copy may not be made yet: the full picture,
                // then an empty tile, never a broken-picture mark.
                onError={(event) => {
                  const img = event.currentTarget;
                  if (img.dataset.fallback) img.style.visibility = "hidden";
                  else {
                    img.dataset.fallback = "1";
                    img.src = image.url;
                  }
                }}
              />
            </button>
          </li>
        ))}
      </ul>
      {library.hasNextPage ? (
        <button
          type="button"
          className={smallButtonClasses}
          disabled={library.isFetchingNextPage}
          onClick={() => void library.fetchNextPage()}
        >
          {library.isFetchingNextPage ? "Loading…" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}
