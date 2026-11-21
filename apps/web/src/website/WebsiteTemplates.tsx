import { lazy, Suspense, useMemo, useRef, useState } from "react";
import {
  SITE_TEMPLATE_GROUPS,
  SITE_TEMPLATES,
  type SiteTemplate,
  type SiteTemplateGroup,
} from "@veolms/site-render";
import { FileIcon as File } from "@phosphor-icons/react/File";
import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { PageHeading } from "../components/PageHeading";
import { SegmentedChoice } from "../marketing/MarketingControls";
import type { NavigateTo } from "../routing/navigation";
import { useWebsiteOverview } from "../services/website";
import { surfaceClass } from "../workshops/workshopHelpers";
import { NewPageDialog, type NewPageStart } from "./NewPageDialog";
import { WEBSITE_PATH, websitePagePath } from "./websiteHelpers";

const TemplatePreview = lazy(() => import("./TemplatePreview"));

type GroupFilter = "all" | SiteTemplateGroup;

const GROUP_LABEL = new Map<string, string>(
  SITE_TEMPLATE_GROUPS.map((group) => [group.id, group.label]),
);

const BLANK: NewPageStart = {
  templateId: null,
  name: "Blank",
  pageType: "blank",
};

/** Add a page: templates by purpose, each previewed in the site's theme. */
export default function WebsiteTemplates({
  onNavigatePage,
}: {
  onNavigatePage?: NavigateTo;
}) {
  const overview = useWebsiteOverview();
  const [group, setGroup] = useState<GroupFilter>("all");
  const [selected, setSelected] = useState<SiteTemplate>(SITE_TEMPLATES[0]!);
  const [start, setStart] = useState<NewPageStart | null>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const shown = useMemo(
    () =>
      group === "all"
        ? SITE_TEMPLATES
        : SITE_TEMPLATES.filter((template) => template.group === group),
    [group],
  );
  const groupOptions = useMemo(
    () => [
      { value: "all" as GroupFilter, label: "All" },
      ...SITE_TEMPLATE_GROUPS.filter((entry) =>
        SITE_TEMPLATES.some((template) => template.group === entry.id),
      ).map((entry) => ({
        value: entry.id as GroupFilter,
        label: entry.label,
      })),
    ],
    [],
  );

  function pick(template: SiteTemplate) {
    setSelected(template);
    // On a phone the preview sits above the list: bring it into view.
    if (window.matchMedia("(max-width: 1023px)").matches) {
      previewRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }
  }

  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-6"
      aria-labelledby="website-templates-title"
    >
      <header className="flex flex-col gap-4 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] pt-2 pb-4.5 sm:pt-0 sm:pb-6 lg:flex-row lg:items-end lg:justify-between">
        <PageHeading
          id="website-templates-title"
          title="Add a page"
          description="Pick a starting point. Every word, picture and section can be changed."
          onNavigateBack={() => onNavigatePage?.(WEBSITE_PATH)}
        />
        <Button variant="quiet" onClick={() => setStart(BLANK)}>
          <File size={16} weight="bold" />
          Start blank
        </Button>
      </header>

      <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
        <div className="w-max">
          <SegmentedChoice
            label="Show templates for"
            value={group}
            options={groupOptions}
            onChange={setGroup}
          />
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] lg:items-start">
        <ul
          aria-label="Templates"
          className="order-2 m-0 grid list-none gap-2 p-0 lg:order-1"
        >
          {shown.map((template) => {
            const isSelected = template.id === selected.id;
            return (
              <li key={template.id}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => pick(template)}
                  className={`grid w-full cursor-pointer gap-1 rounded-xl border bg-(--card-surface,var(--surface)) p-3.5 text-left transition-colors ${
                    isSelected
                      ? "border-(--accent) ring-2 ring-(--accent)/20"
                      : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:border-[color-mix(in_srgb,var(--text)_22%,transparent)]"
                  }`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-(--text)">
                      {template.name}
                    </span>
                    <span className="shrink-0 text-[11px] font-medium text-(--muted)">
                      {GROUP_LABEL.get(template.group)}
                    </span>
                  </span>
                  <span className="text-xs leading-5 text-(--muted)">
                    {template.bestFor}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <section
          ref={previewRef}
          aria-label={`${selected.name} preview`}
          className={`${surfaceClass} order-1 grid scroll-mt-4 gap-4 p-4 sm:p-5 lg:sticky lg:top-4 lg:order-2`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="m-0 text-base font-bold tracking-tight text-(--text)">
                {selected.name}
              </h2>
              <p className="mt-0.5 mb-0 text-xs text-(--muted)">
                Best for: {selected.bestFor} {selected.sections.length}{" "}
                sections.
              </p>
            </div>
            <Button
              onClick={() =>
                setStart({
                  templateId: selected.id,
                  name: selected.name,
                  pageType: selected.pageType,
                })
              }
            >
              Use this template
            </Button>
          </div>
          {overview.data ? (
            <Suspense
              fallback={
                <CenteredLoadingSpinner
                  label="Drawing the preview"
                  className="min-h-60"
                />
              }
            >
              <TemplatePreview template={selected} look={overview.data.look} />
            </Suspense>
          ) : (
            <CenteredLoadingSpinner
              label="Drawing the preview"
              className="min-h-60"
            />
          )}
        </section>
      </div>

      {start ? (
        <NewPageDialog
          start={start}
          onClose={() => setStart(null)}
          onCreated={(pageId) => {
            setStart(null);
            onNavigatePage?.(websitePagePath(pageId));
          }}
        />
      ) : null}
    </main>
  );
}
