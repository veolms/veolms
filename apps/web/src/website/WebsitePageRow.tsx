import type { SitePageSummary } from "@veolms/contracts";
import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { EyeSlashIcon as EyeSlash } from "@phosphor-icons/react/EyeSlash";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import {
  CourseActionMenu,
  MenuAction,
  MenuDivider,
} from "../courses/CourseActionMenu";
import {
  formatWhen,
  livePageUrl,
  pageStatusClass,
  pageStatusLabel,
} from "./websiteHelpers";

/** One page in the Website page's list, with its actions in a menu. */
export function WebsitePageRow({
  page,
  menuOpen,
  onMenuOpenChange,
  canPublish,
  onOpen,
  onDuplicate,
  onUnpublish,
  onDelete,
}: {
  page: SitePageSummary;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  /** May take pages off the site and delete them. */
  canPublish: boolean;
  onOpen: () => void;
  onDuplicate: () => void;
  onUnpublish: () => void;
  onDelete: () => void;
}) {
  const liveUrl = livePageUrl(page);
  return (
    <li className="flex items-center gap-1 pr-2 sm:pr-4">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Edit ${page.title}`}
        className="grid min-w-0 flex-1 cursor-pointer gap-0.5 border-none bg-transparent px-4 py-3.5 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] focus-visible:outline-none sm:px-7"
      >
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-semibold text-(--text) sm:text-[15px]">
            {page.title}
          </span>
          <span
            className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${pageStatusClass(page.status)}`}
          >
            {pageStatusLabel(page.status)}
          </span>
        </span>
        <span className="truncate font-mono text-xs text-(--muted)">
          /{page.slug}
        </span>
        <span className="text-xs text-(--text-secondary,var(--muted))">
          {page.publishedAt
            ? `Published ${formatWhen(page.publishedAt)}`
            : `Edited ${formatWhen(page.updatedAt)}`}
        </span>
      </button>
      {liveUrl ? (
        <a
          href={liveUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`View ${page.title} live`}
          title="View live"
          className="hidden size-9 shrink-0 items-center justify-center rounded-lg text-(--muted) hover:bg-(--hover) hover:text-(--text) sm:inline-flex"
        >
          <ArrowSquareOut size={17} />
        </a>
      ) : null}
      <CourseActionMenu
        open={menuOpen}
        onOpenChange={onMenuOpenChange}
        ariaLabel={`Actions for ${page.title}`}
        className="relative shrink-0"
      >
        <MenuAction Icon={PencilSimple} label="Edit" onClick={onOpen} />
        {liveUrl ? (
          <MenuAction
            Icon={ArrowSquareOut}
            label="View live"
            onClick={() => window.open(liveUrl, "_blank", "noopener")}
          />
        ) : null}
        <MenuAction
          Icon={Copy}
          label="Duplicate"
          description="A new draft with the same sections"
          onClick={onDuplicate}
        />
        {canPublish ? (
          <>
            {liveUrl ? (
              <MenuAction
                Icon={EyeSlash}
                label="Take off the site"
                description="Keeps the draft and versions"
                onClick={onUnpublish}
              />
            ) : null}
            <MenuDivider />
            <MenuAction
              Icon={Trash}
              label="Delete"
              description="Can be restored for 30 days"
              destructive
              onClick={onDelete}
            />
          </>
        ) : null}
      </CourseActionMenu>
    </li>
  );
}
