import { useState } from "react";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { getApiError } from "../lib/api-error";
import {
  useDeletedWebsitePages,
  useRestoreDeletedWebsitePage,
} from "../services/website";
import { surfaceClass } from "../workshops/workshopHelpers";
import { formatWhen } from "./websiteHelpers";

/**
 * Deleted pages, kept 30 days. Folded until opened, and read only then.
 */
export function RecentlyDeleted({
  setNotice,
}: {
  setNotice?: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const deleted = useDeletedWebsitePages(open);
  const restore = useRestoreDeletedWebsitePage();
  const [error, setError] = useState<string | null>(null);
  const pages = deleted.data?.pages ?? [];

  return (
    <section className={surfaceClass} aria-label="Recently deleted">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full cursor-pointer items-center justify-between gap-3 border-none bg-transparent px-4 py-3 text-left sm:px-7 sm:py-4"
      >
        <span className="grid gap-0.5">
          <span className="text-sm font-semibold text-(--text)">
            Recently deleted
          </span>
          <span className="text-xs text-(--muted)">
            Deleted pages can be brought back for 30 days.
          </span>
        </span>
        <CaretDown
          size={16}
          className={`shrink-0 text-(--muted) transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <div className="border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
          {deleted.isLoading ? (
            <CenteredLoadingSpinner label="Loading" className="min-h-24" />
          ) : pages.length === 0 ? (
            <p className="m-0 px-4 py-5 text-sm text-(--muted) sm:px-7">
              Nothing here. Deleted pages show up here.
            </p>
          ) : (
            <ul className="m-0 list-none divide-y divide-[color-mix(in_srgb,var(--text)_8%,transparent)] p-0">
              {pages.map((page) => (
                <li
                  key={page.id}
                  className="flex items-center gap-3 px-4 py-3 sm:px-7"
                >
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-sm font-semibold text-(--text)">
                      {page.title}
                    </span>
                    <span className="text-xs text-(--muted)">
                      Deleted {formatWhen(page.deletedAt)} · until{" "}
                      {formatWhen(page.restorableUntil)}
                    </span>
                  </span>
                  <Button
                    variant="quiet"
                    disabled={restore.isPending}
                    onClick={() => {
                      setError(null);
                      restore.mutate(page.id, {
                        onSuccess: (restored) =>
                          setNotice?.(
                            restored.page.slug === page.slug
                              ? `“${page.title}” is back as a draft.`
                              : `“${page.title}” is back as a draft at /${restored.page.slug}.`,
                          ),
                        onError: (failure) =>
                          setError(getApiError(failure).message),
                      });
                    }}
                  >
                    <ArrowCounterClockwise size={15} weight="bold" />
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {error ? (
            <p className="m-0 px-4 pb-4 text-sm text-rose-500 sm:px-7">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
