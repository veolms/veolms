import { DotsSixVerticalIcon as DotsSixVertical } from "@phosphor-icons/react/DotsSixVertical";
import { EyeSlashIcon as EyeSlash } from "@phosphor-icons/react/EyeSlash";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import {
  SITE_PAGE_MAX_SECTIONS,
  SITE_THEME_IDS,
  SITE_THEMES,
  type SiteBrand,
  type SiteLook,
  type SiteSectionType,
} from "@veolms/contracts";
import { useId, useMemo, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { ThemeSwatch } from "../WebsiteThemePicker";
import {
  fieldLabelClasses,
  textareaClasses,
  textInputClasses,
} from "./editorStyles";
import { Segmented } from "./FieldControls";
import { indexForDrop, startListDrag } from "./listDrag";
import type { EditablePage, PageEdit } from "./pageDocument";
import { SECTION_CATALOG, SECTION_GROUPS } from "./sectionCatalog";

export type SidePanelTab = "add" | "layers" | "theme" | "page";

const TABS: ReadonlyArray<{ value: SidePanelTab; label: string }> = [
  { value: "add", label: "Add" },
  { value: "layers", label: "Layers" },
  { value: "theme", label: "Theme" },
  { value: "page", label: "Page" },
];

/** A section's first words, to tell sections of one kind apart in Layers. */
function sectionSummary(settings: Record<string, unknown>): string {
  for (const key of ["heading", "name", "tagline", "eyebrow"]) {
    const value = settings[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export function EditorSidePanel({
  tab,
  onTab,
  page,
  look,
  selectedId,
  insertLabel,
  savingLook,
  onAdd,
  onSelect,
  onEdit,
  onLook,
}: {
  tab: SidePanelTab;
  onTab: (tab: SidePanelTab) => void;
  page: EditablePage;
  look: SiteLook;
  selectedId: string | null;
  /** Where a new section goes, in words ("after Hero", "at the end"). */
  insertLabel: string;
  savingLook: boolean;
  onAdd: (type: SiteSectionType) => void;
  onSelect: (sectionId: string) => void;
  onEdit: (edit: PageEdit) => void;
  onLook: (look: SiteLook) => void;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-3 pt-3">
        <Segmented
          label="Panel"
          value={tab}
          options={TABS}
          onChange={(next) => onTab(next as SidePanelTab)}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pt-3 pb-6">
        {tab === "add" ? (
          <AddTab
            insertLabel={insertLabel}
            full={page.sections.length >= SITE_PAGE_MAX_SECTIONS}
            onAdd={onAdd}
          />
        ) : tab === "layers" ? (
          <LayersTab
            page={page}
            selectedId={selectedId}
            onSelect={onSelect}
            onEdit={onEdit}
          />
        ) : tab === "theme" ? (
          <ThemeTab look={look} saving={savingLook} onLook={onLook} />
        ) : (
          <PageTab page={page} onEdit={onEdit} />
        )}
      </div>
    </div>
  );
}

function AddTab({
  insertLabel,
  full,
  onAdd,
}: {
  insertLabel: string;
  /** The page has as many sections as it may. */
  full: boolean;
  onAdd: (type: SiteSectionType) => void;
}) {
  const [query, setQuery] = useState("");
  const entries = useMemo(() => {
    const words = query.trim().toLowerCase();
    return (Object.keys(SECTION_CATALOG) as SiteSectionType[]).filter(
      (type) => {
        const meta = SECTION_CATALOG[type];
        return (
          !words ||
          `${meta.label} ${meta.description}`.toLowerCase().includes(words)
        );
      },
    );
  }, [query]);
  return (
    <div className="grid gap-4">
      <div className="relative">
        <MagnifyingGlass
          size={15}
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-(--muted)"
          aria-hidden="true"
        />
        <input
          aria-label="Find a section"
          className={`${textInputClasses} pl-9!`}
          placeholder="Find a section"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <p className="m-0 text-[12px] text-(--muted)">
        {full
          ? `A page holds up to ${SITE_PAGE_MAX_SECTIONS} sections. Remove one to add another.`
          : `Adds it ${insertLabel}.`}
      </p>
      {SECTION_GROUPS.map((group) => {
        const inGroup = entries.filter(
          (type) => SECTION_CATALOG[type].group === group.id,
        );
        if (inGroup.length === 0) return null;
        return (
          <div key={group.id} className="grid gap-2">
            <h3 className="m-0 text-[11px] font-bold tracking-[0.08em] text-(--muted) uppercase">
              {group.label}
            </h3>
            {inGroup.map((type) => {
              const meta = SECTION_CATALOG[type];
              return (
                <button
                  key={type}
                  type="button"
                  disabled={full}
                  onClick={() => onAdd(type)}
                  className="flex cursor-pointer items-start gap-3 rounded-xl border disabled:cursor-default disabled:opacity-50 border-[color-mix(in_srgb,var(--text)_9%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))] p-3 text-left transition-colors hover:border-(--accent)/50 hover:bg-(--hover)"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-(--accent)/12 text-(--accent)">
                    <meta.Icon size={18} aria-hidden="true" />
                  </span>
                  <span className="grid min-w-0 gap-0.5">
                    <span className="text-[13.5px] font-semibold text-(--text)">
                      {meta.label}
                    </span>
                    <span className="text-[12px] leading-snug text-(--muted)">
                      {meta.description}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function LayersTab({
  page,
  selectedId,
  onSelect,
  onEdit,
}: {
  page: EditablePage;
  selectedId: string | null;
  onSelect: (sectionId: string) => void;
  onEdit: (edit: PageEdit) => void;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const ids = page.sections.map((section) => section.id);
  const moveBy = (sectionId: string, by: number) => {
    const from = ids.indexOf(sectionId);
    const to = from + by;
    if (from < 0 || to < 0 || to >= ids.length) return;
    onEdit({ type: "move", sectionId, toIndex: to });
    setSaid(`Moved to place ${to + 1} of ${ids.length}.`);
  };
  if (page.sections.length === 0) {
    return (
      <p className="m-0 text-[13px] text-(--muted)">
        No sections yet. Add one from the Add tab.
      </p>
    );
  }
  return (
    <>
      <p className="sr-only" aria-live="polite">
        {said}
      </p>
      <ol ref={listRef} className="m-0 grid list-none gap-1.5 p-0">
        {page.sections.map((section) => {
          const meta = SECTION_CATALOG[section.type];
          const summary = sectionSummary(
            section.settings as Record<string, unknown>,
          );
          const hidden =
            section.settings.hideOn && section.settings.hideOn !== "none";
          return (
            <li
              key={section.id}
              data-layer-id={section.id}
              className={cn(
                "flex items-center rounded-xl border transition-colors",
                section.id === selectedId
                  ? "border-(--accent) bg-(--accent)/8"
                  : "border-[color-mix(in_srgb,var(--text)_9%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))]",
                dragging === section.id && "opacity-50",
              )}
            >
              <button
                type="button"
                aria-label={`Move ${meta.label}: drag, or use the up and down arrow keys`}
                title="Drag to move"
                className="ml-1 flex h-9 w-7 shrink-0 cursor-grab touch-none items-center justify-center rounded-lg border-none bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text)"
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  setDragging(section.id);
                  startListDrag({
                    doc: document,
                    pointerId: event.pointerId,
                    startX: event.clientX,
                    startY: event.clientY,
                    draggedId: section.id,
                    scrollBox:
                      listRef.current?.closest<HTMLElement>(".overflow-y-auto"),
                    items: () =>
                      [
                        ...(listRef.current?.querySelectorAll<HTMLElement>(
                          "[data-layer-id]",
                        ) ?? []),
                      ].map((element) => ({
                        id: element.dataset["layerId"] ?? "",
                        element,
                      })),
                    onDrop: (beforeId) =>
                      onEdit({
                        type: "move",
                        sectionId: section.id,
                        toIndex: indexForDrop(ids, section.id, beforeId),
                      }),
                    onEnd: () => setDragging(null),
                  });
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                    event.preventDefault();
                    moveBy(section.id, event.key === "ArrowUp" ? -1 : 1);
                  }
                }}
              >
                <DotsSixVertical size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onSelect(section.id)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 border-none bg-transparent py-2.5 pr-2.5 pl-1 text-left"
              >
                <meta.Icon
                  size={16}
                  className="shrink-0 text-(--accent)"
                  aria-hidden="true"
                />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-[13px] font-semibold text-(--text)">
                    {meta.label}
                  </span>
                  {summary ? (
                    <span className="truncate text-[11.5px] text-(--muted)">
                      {summary}
                    </span>
                  ) : null}
                </span>
                {hidden ? (
                  <EyeSlash
                    size={14}
                    className="shrink-0 text-(--muted)"
                    aria-label={`Hidden on ${section.settings.hideOn}`}
                  />
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </>
  );
}

const MODE_CHOICES = [
  { value: "system", label: "Visitor's" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

const MOTION_CHOICES = [
  { value: "", label: "Theme's" },
  { value: "off", label: "Off" },
  { value: "subtle", label: "Subtle" },
  { value: "lively", label: "Lively" },
];

function ThemeTab({
  look,
  saving,
  onLook,
}: {
  look: SiteLook;
  saving: boolean;
  onLook: (look: SiteLook) => void;
}) {
  return (
    <div className="grid gap-5">
      <p className="m-0 text-[12px] leading-snug text-(--muted)">
        The theme dresses every page of your site. Pick one to try it here; live
        pages change only when you choose Apply to site. Your words stay as they
        are.
        {saving ? " Applying…" : ""}
      </p>
      <div
        role="radiogroup"
        aria-label="Theme"
        className="grid grid-cols-2 gap-2"
      >
        {SITE_THEME_IDS.map((themeId) => {
          const on = look.themeId === themeId;
          return (
            <button
              key={themeId}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onLook({ ...look, themeId })}
              className={cn(
                "grid cursor-pointer gap-1.5 rounded-xl border bg-transparent p-1.5 text-left transition-colors",
                on
                  ? "border-(--accent) shadow-[0_0_0_1px_var(--accent)]"
                  : "border-[color-mix(in_srgb,var(--text)_9%,transparent)] hover:border-(--accent)/50",
              )}
            >
              <ThemeSwatch
                themeId={themeId}
                dark={look.colourMode === "dark"}
              />
              <span className="px-1 pb-0.5 text-[12.5px] font-semibold text-(--text)">
                {SITE_THEMES[themeId].name}
              </span>
            </button>
          );
        })}
      </div>
      <div>
        <span className={fieldLabelClasses}>Light or dark</span>
        <Segmented
          label="Light or dark"
          value={look.colourMode}
          options={MODE_CHOICES}
          onChange={(value) =>
            onLook({ ...look, colourMode: value as SiteLook["colourMode"] })
          }
        />
      </div>
      <div>
        <span className={fieldLabelClasses}>Movement</span>
        <Segmented
          label="Movement"
          value={look.motion ?? ""}
          options={MOTION_CHOICES}
          onChange={(value) => {
            const { motion: _motion, ...rest } = look;
            onLook(
              value
                ? { ...rest, motion: value as NonNullable<SiteLook["motion"]> }
                : rest,
            );
          }}
        />
        <p className="m-0 mt-1.5 text-[11.5px] text-(--muted)">
          How sections come into view and how cards react to the mouse. Visitors
          who ask their phone for less motion get none.
        </p>
      </div>
      <BrandFields look={look} onLook={onLook} />
    </div>
  );
}

/** A look with one brand setting changed; an empty brand is left out. */
function withBrand(look: SiteLook, patch: Partial<SiteBrand>): SiteLook {
  const brand: Record<string, unknown> = { ...look.brand };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete brand[key];
    else brand[key] = value;
  }
  const { brand: _brand, ...rest } = look;
  return Object.keys(brand).length > 0
    ? { ...rest, brand: brand as SiteBrand }
    : rest;
}

/**
 * "Make it yours": the brand colour, button shape and corners laid over
 * whichever theme is chosen, tried here first like a theme.
 */
function BrandFields({
  look,
  onLook,
}: {
  look: SiteLook;
  onLook: (look: SiteLook) => void;
}) {
  const brand = look.brand ?? {};
  return (
    <div className="grid gap-4 border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] pt-4">
      <div>
        <h3 className="m-0 text-[13px] font-bold text-(--text)">
          Make it yours
        </h3>
        <p className="m-0 mt-1 text-[11.5px] text-(--muted)">
          Works with every theme. Words on your colour turn light or dark to
          stay readable.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <input
          type="color"
          aria-label="Brand colour"
          value={brand.colour ?? "#6366f1"}
          onChange={(event) =>
            onLook(
              withBrand(look, { colour: event.target.value.toLowerCase() }),
            )
          }
          className="size-10 cursor-pointer rounded-lg border-none bg-transparent p-0"
        />
        <span className="flex-1 text-[13px] text-(--text)">
          {brand.colour ? `Brand colour ${brand.colour}` : "Theme's colour"}
        </span>
        {brand.colour ? (
          <button
            type="button"
            onClick={() => onLook(withBrand(look, { colour: undefined }))}
            className="cursor-pointer border-none bg-transparent p-0 text-[12px] font-semibold text-(--muted) underline hover:text-(--text)"
          >
            Use the theme's
          </button>
        ) : null}
      </div>
      <div>
        <span className={fieldLabelClasses}>Buttons</span>
        <Segmented
          label="Buttons"
          value={brand.buttonShape ?? "theme"}
          options={[
            { value: "theme", label: "Theme" },
            { value: "square", label: "Square" },
            { value: "rounded", label: "Rounded" },
            { value: "pill", label: "Pill" },
          ]}
          onChange={(value) =>
            onLook(
              withBrand(look, {
                buttonShape:
                  value === "theme"
                    ? undefined
                    : (value as SiteBrand["buttonShape"]),
              }),
            )
          }
        />
      </div>
      <div>
        <span className={fieldLabelClasses}>Corners of cards and pictures</span>
        <Segmented
          label="Corners"
          value={brand.corners ?? "theme"}
          options={[
            { value: "theme", label: "Theme" },
            { value: "none", label: "Sharp" },
            { value: "sm", label: "Soft" },
            { value: "md", label: "Round" },
            { value: "lg", label: "Rounder" },
          ]}
          onChange={(value) =>
            onLook(
              withBrand(look, {
                corners:
                  value === "theme"
                    ? undefined
                    : (value as SiteBrand["corners"]),
              }),
            )
          }
        />
      </div>
    </div>
  );
}

function PageTab({
  page,
  onEdit,
}: {
  page: EditablePage;
  onEdit: (edit: PageEdit) => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  return (
    <div className="grid gap-4">
      <label className="block" htmlFor={titleId}>
        <span className={fieldLabelClasses}>Title in search results</span>
        <input
          id={titleId}
          className={textInputClasses}
          value={page.seo.title}
          maxLength={70}
          onChange={(event) =>
            onEdit({
              type: "seo",
              patch: { title: event.target.value },
              coalesceKey: "seo:title",
            })
          }
        />
      </label>
      <label className="block" htmlFor={descriptionId}>
        <span className={fieldLabelClasses}>Description in search results</span>
        <textarea
          id={descriptionId}
          className={textareaClasses}
          rows={4}
          value={page.seo.description}
          maxLength={170}
          onChange={(event) =>
            onEdit({
              type: "seo",
              patch: { description: event.target.value },
              coalesceKey: "seo:description",
            })
          }
        />
      </label>
      <p className="m-0 text-[11.5px] text-(--muted)">
        Search engines show these. Keep the title under 60 letters and the
        description under 160.
      </p>
    </div>
  );
}
