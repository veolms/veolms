import { lazy, Suspense, useState } from "react";
import { useLocation } from "react-router";
import type { SiteLook, SitePageSummary } from "@veolms/contracts";
import type { Icon } from "@phosphor-icons/react";
import { BrowserIcon as Browser } from "@phosphor-icons/react/Browser";
import { FilesIcon as Files } from "@phosphor-icons/react/Files";
import { PaletteIcon as Palette } from "@phosphor-icons/react/Palette";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { PageTabs } from "../components/PageTabs";
import { ConfirmDeleteModal } from "../ConfirmDeleteModal";
import { getApiError } from "../lib/api-error";
import type { NavigateTo } from "../routing/navigation";
import { useCapabilities } from "../services/authorization";
import {
  useDeleteWebsitePage,
  useDuplicateWebsitePage,
  useSaveWebsiteLook,
  useUnpublishWebsitePage,
  useWebsiteOverview,
} from "../services/website";
import { surfaceClass } from "../workshops/workshopHelpers";
import { RecentlyDeleted } from "./RecentlyDeleted";
import { WebsitePageRow } from "./WebsitePageRow";
import { WebsiteThemePicker } from "./WebsiteThemePicker";
import {
  WEBSITE_NEW_PATH,
  WEBSITE_PATH,
  websitePagePath,
} from "./websiteHelpers";

// The editor, and the templates with their previews, load only when opened.
const WebsiteEditor = lazy(() =>
  import("./WebsiteEditor").then((module) => ({
    default: module.WebsiteEditor,
  })),
);
const WebsiteTemplates = lazy(() => import("./WebsiteTemplates"));

export interface WebsitePageProps {
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

type WebsiteTab = "pages" | "style";

const TAB_OPTIONS = [
  { value: "pages", label: "Pages", Icon: Files },
  { value: "style", label: "Style", Icon: Palette },
] as const satisfies ReadonlyArray<{
  value: WebsiteTab;
  label: string;
  Icon: Icon;
}>;

const dividerClass = "border-[color-mix(in_srgb,var(--text)_8%,transparent)]";

function AccessDenied({ onNavigatePage }: { onNavigatePage?: NavigateTo }) {
  return (
    <main className="mx-auto grid w-full max-w-xl place-items-center py-16 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-(--accent)/10 text-(--accent)">
        <LockSimple size={24} weight="bold" />
      </span>
      <h1 className="mt-4 mb-0 text-xl font-bold text-(--text)">
        The website is for the academy’s admins
      </h1>
      <p className="mt-2 mb-0 text-sm leading-6 text-(--muted)">
        Ask an admin for the website permission if you need it.
      </p>
      <div className="mt-5">
        <Button variant="quiet" onClick={() => onNavigatePage?.("/")}>
          Go home
        </Button>
      </div>
    </main>
  );
}

function PagesTab({
  pages,
  canPublish,
  onNavigatePage,
  setNotice,
}: {
  pages: SitePageSummary[];
  canPublish: boolean;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}) {
  const remove = useDeleteWebsitePage();
  const duplicate = useDuplicateWebsitePage();
  const unpublish = useUnpublishWebsitePage();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<SitePageSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const addPage = () => onNavigatePage?.(WEBSITE_NEW_PATH);
  const failed = (failure: unknown) => setError(getApiError(failure).message);

  return (
    <>
      <section className={surfaceClass} aria-label="Pages">
        <div
          className={`flex items-start justify-between gap-3 border-b ${dividerClass} px-4 py-3 sm:px-7 sm:py-5`}
        >
          <div>
            <h2 className="m-0 text-base font-bold tracking-tight text-(--text) sm:text-lg">
              Pages
            </h2>
            <p className="mt-0.5 mb-0 text-xs text-(--muted)">
              Changes are saved as a draft until you publish them.
            </p>
          </div>
          {pages.length > 0 ? (
            <Button onClick={addPage}>
              <Plus size={16} weight="bold" />
              Add a page
            </Button>
          ) : null}
        </div>
        {pages.length === 0 ? (
          <div className="grid place-items-center p-8 text-center sm:p-14">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-(--accent)/10 text-(--accent)">
              <Browser size={24} weight="bold" />
            </span>
            <h3 className="mt-3 mb-0 text-base font-semibold text-(--text)">
              Start your site
            </h3>
            <p className="mt-1 mb-0 max-w-sm text-[13px] leading-5 text-(--muted)">
              Pick a template for a home page, a course sales page, a workshop
              or a link in bio. Your published courses fill in by themselves.
            </p>
            <div className="mt-4">
              <Button onClick={addPage}>
                <Plus size={16} weight="bold" />
                Add a page
              </Button>
            </div>
          </div>
        ) : (
          <ul className="m-0 list-none divide-y divide-[color-mix(in_srgb,var(--text)_8%,transparent)] p-0">
            {pages.map((page) => (
              <WebsitePageRow
                key={page.id}
                page={page}
                canPublish={canPublish}
                menuOpen={menuFor === page.id}
                onMenuOpenChange={(open) => setMenuFor(open ? page.id : null)}
                onOpen={() => onNavigatePage?.(websitePagePath(page.id))}
                onDuplicate={() => {
                  setError(null);
                  duplicate.mutate(page.id, {
                    onSuccess: (copy) =>
                      setNotice?.(
                        `Copied to “${copy.page.title}” at /${copy.page.slug}.`,
                      ),
                    onError: failed,
                  });
                }}
                onUnpublish={() => {
                  setError(null);
                  unpublish.mutate(page.id, {
                    onSuccess: () =>
                      setNotice?.(`“${page.title}” is off the site.`),
                    onError: failed,
                  });
                }}
                onDelete={() => setDeleting(page)}
              />
            ))}
          </ul>
        )}
        {error ? (
          <p className="m-0 px-4 pb-4 text-sm text-rose-500 sm:px-7">{error}</p>
        ) : null}
      </section>

      {canPublish ? <RecentlyDeleted setNotice={setNotice} /> : null}

      <ConfirmDeleteModal
        isOpen={deleting !== null}
        title={`Delete “${deleting?.title ?? ""}”?`}
        message="It leaves the site now and its address is free for another page. You can bring it back from Recently deleted for 30 days."
        confirmLabel="Delete page"
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting.id, {
            onSuccess: () => {
              setDeleting(null);
              setNotice?.(
                "Page deleted. It is in Recently deleted for 30 days.",
              );
            },
            onError: (failure) => {
              setDeleting(null);
              failed(failure);
            },
          });
        }}
      />
    </>
  );
}

function StyleTab({
  look,
  setNotice,
}: {
  look: SiteLook;
  setNotice?: (message: string) => void;
}) {
  const saveLook = useSaveWebsiteLook();
  const [lookError, setLookError] = useState<string | null>(null);
  return (
    <section className={`${surfaceClass} p-4 sm:p-7`} aria-label="Style">
      <h2 className="m-0 text-base font-bold tracking-tight text-(--text) sm:text-lg">
        Theme
      </h2>
      <p className="mt-0.5 mb-4 text-xs text-(--muted)">
        Colours, fonts and shapes for every page. Live pages change right away;
        your words stay as they are.
      </p>
      <WebsiteThemePicker
        look={look}
        onChange={(next) => {
          setLookError(null);
          saveLook.mutate(next, {
            onSuccess: () => setNotice?.("Your site’s look is updated."),
            onError: (failure) => setLookError(getApiError(failure).message),
          });
        }}
        isSaving={saveLook.isPending}
      />
      {lookError ? (
        <p className="mt-3 mb-0 text-sm text-rose-500">{lookError}</p>
      ) : null}
    </section>
  );
}

function WebsiteHome({ onNavigatePage, setNotice }: WebsitePageProps) {
  const overview = useWebsiteOverview();
  const { can } = useCapabilities();
  const [tab, setTab] = useState<WebsiteTab>("pages");

  if (overview.isLoading) {
    return (
      <CenteredLoadingSpinner
        label="Loading your website"
        className="min-h-80"
      />
    );
  }
  if (overview.isError || !overview.data) {
    return (
      <div className="grid place-items-center p-10 text-center">
        <p className="m-0 text-sm text-(--muted)">
          Your website couldn’t load.
        </p>
        <div className="mt-3">
          <Button variant="quiet" onClick={() => void overview.refetch()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }
  const { look, pages } = overview.data;

  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-6"
      aria-labelledby="website-page-title"
    >
      <header
        className={`flex flex-col gap-4 border-b ${dividerClass} pt-2 pb-4.5 sm:pt-0 sm:pb-6 lg:flex-row lg:items-end lg:justify-between`}
      >
        <div>
          <h1
            id="website-page-title"
            className="m-0 text-[clamp(1.8rem,2.4vw,2.15rem)] font-bold leading-tight tracking-[-0.035em] text-(--text)"
          >
            Website
          </h1>
          <p className="mt-1.5 mb-0 max-w-2xl text-[0.88rem] leading-6 text-(--muted)">
            Pages built from ready sections, in a theme you can switch at any
            time without losing a word.
          </p>
        </div>
        <PageTabs
          label="Website"
          value={tab}
          tabs={TAB_OPTIONS}
          onChange={setTab}
        />
      </header>
      {tab === "pages" ? (
        <PagesTab
          pages={pages}
          canPublish={can("website.publish")}
          onNavigatePage={onNavigatePage}
          setNotice={setNotice}
        />
      ) : (
        <StyleTab look={look} setNotice={setNotice} />
      )}
    </main>
  );
}

const PAGE_PATH = /^\/website\/pages\/([0-9a-f-]{36})\/?$/u;
const NEW_PATH = /^\/website\/new\/?$/u;

function Loading({ label }: { label: string }) {
  return <CenteredLoadingSpinner label={label} className="min-h-80" />;
}

/** Website: the pages and style, a page's editor, or the templates. */
export function WebsitePage({ onNavigatePage, setNotice }: WebsitePageProps) {
  const location = useLocation();
  const { can, isLoading } = useCapabilities();
  if (isLoading) return <Loading label="Loading" />;
  // The page and its editor change drafts; reading alone has no use here.
  if (!can("website.update")) {
    return <AccessDenied onNavigatePage={onNavigatePage} />;
  }
  const pageId = PAGE_PATH.exec(location.pathname)?.[1];
  if (pageId) {
    return (
      <Suspense fallback={<Loading label="Opening the editor" />}>
        <WebsiteEditor
          pageId={pageId}
          onNavigatePage={onNavigatePage}
          setNotice={setNotice}
        />
      </Suspense>
    );
  }
  if (NEW_PATH.test(location.pathname)) {
    return (
      <Suspense fallback={<Loading label="Loading templates" />}>
        <WebsiteTemplates onNavigatePage={onNavigatePage} />
      </Suspense>
    );
  }
  return <WebsiteHome onNavigatePage={onNavigatePage} setNotice={setNotice} />;
}

export { WEBSITE_PATH };
