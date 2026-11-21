import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { MagnifyingGlassIcon as MagnifyingGlass } from "@phosphor-icons/react/MagnifyingGlass";
import {
  SITE_PAGE_MAX_SECTIONS,
  type SiteSectionType,
} from "@veolms/contracts";
import { SITE_PRESETS, type SitePreset } from "@veolms/site-render";
import { useMemo, useState } from "react";
import { textInputClasses } from "./editorStyles";
import { LayoutThumb } from "./LayoutThumb";
import { SECTION_CATALOG, SECTION_GROUPS } from "./sectionCatalog";

/** Each section type's ready-made versions, in the order written. */
const PRESETS_BY_TYPE = new Map<SiteSectionType, SitePreset[]>();
for (const preset of SITE_PRESETS) {
  const list = PRESETS_BY_TYPE.get(preset.type) ?? [];
  list.push(preset);
  PRESETS_BY_TYPE.set(preset.type, list);
}

/**
 * The Add panel: section kinds by group, each opening to its ready-made
 * versions (presets), drawn small so the choice is seen, not read.
 */
export function EditorAddPanel({
  insertLabel,
  full,
  onAdd,
}: {
  insertLabel: string;
  /** The page has as many sections as it may. */
  full: boolean;
  onAdd: (preset: SitePreset) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<SiteSectionType | null>(null);
  const words = query.trim().toLowerCase();
  const entries = useMemo(
    () =>
      (Object.keys(SECTION_CATALOG) as SiteSectionType[]).filter((type) => {
        if (!words) return true;
        const meta = SECTION_CATALOG[type];
        const presetWords = (PRESETS_BY_TYPE.get(type) ?? [])
          .map((preset) => preset.label)
          .join(" ");
        return `${meta.label} ${meta.description} ${presetWords}`
          .toLowerCase()
          .includes(words);
      }),
    [words],
  );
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
          : `Pick a section, then a version. It goes ${insertLabel}.`}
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
              // A search shows every match opened.
              const isOpen = open === type || words.length > 0;
              const presets = PRESETS_BY_TYPE.get(type) ?? [];
              return (
                <div
                  key={type}
                  className="rounded-xl border border-[color-mix(in_srgb,var(--text)_9%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))]"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpen(open === type ? null : type)}
                    className="flex w-full cursor-pointer items-start gap-3 rounded-xl border-none bg-transparent p-3 text-left transition-colors hover:bg-(--hover)"
                  >
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-(--accent)/12 text-(--accent)">
                      <meta.Icon size={18} aria-hidden="true" />
                    </span>
                    <span className="grid min-w-0 flex-1 gap-0.5">
                      <span className="text-[13.5px] font-semibold text-(--text)">
                        {meta.label}
                      </span>
                      <span className="text-[12px] leading-snug text-(--muted)">
                        {meta.description}
                      </span>
                    </span>
                    <CaretDown
                      size={14}
                      aria-hidden="true"
                      className={`mt-1 shrink-0 text-(--muted) transition-transform ${isOpen ? "rotate-180" : ""}`}
                    />
                  </button>
                  {isOpen ? (
                    <div className="grid grid-cols-2 gap-2 px-3 pb-3">
                      {presets.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          disabled={full}
                          onClick={() => onAdd(preset)}
                          aria-label={`Add ${meta.label}: ${preset.label}`}
                          className="grid cursor-pointer gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--text)_9%,transparent)] bg-(--card-surface,var(--surface)) p-2 text-left text-(--text) transition-colors hover:border-(--accent)/50 disabled:cursor-default disabled:opacity-50"
                        >
                          <LayoutThumb type={type} layout={preset.layout} />
                          <span className="text-[11.5px] leading-tight font-medium">
                            {preset.label}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
