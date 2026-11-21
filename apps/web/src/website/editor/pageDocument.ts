import {
  SITE_PAGE_MAX_SECTIONS,
  type SiteDeviceOverride,
  sitePageProblems,
  type SitePageDocument,
  type SiteSection,
  type SiteSectionType,
  type SiteThemeId,
} from "@veolms/contracts";
import { newSection, newSectionId } from "@veolms/site-render";
import { SECTION_CATALOG } from "./sectionCatalog";

/**
 * The page being edited and the changes made to it. Edits are plain data
 * changes on the page document; the history keeps the documents before
 * and after, for undo and redo. An edit that changes nothing returns the
 * same document, so it adds no undo step and saves nothing.
 */

export type EditablePage = SitePageDocument;

export interface PageHistory {
  past: EditablePage[];
  present: EditablePage;
  future: EditablePage[];
  /** The last typing edit, so a burst of typing is one undo step. */
  coalesce: { key: string; at: number } | null;
}

const HISTORY_LIMIT = 100;

/**
 * A settings value, or how to work it out from the value the section has
 * when the edit is applied (an upload that finishes after other edits).
 */
export type SettingUpdate = unknown;

export type PageEdit =
  | {
      type: "settings";
      sectionId: string;
      patch: Record<string, SettingUpdate>;
      /** Typing into one field merges into one undo step. */
      coalesceKey?: string;
    }
  | { type: "layout"; sectionId: string; layout: string }
  | {
      type: "add";
      sectionType: SiteSectionType;
      themeId: SiteThemeId;
      index: number;
    }
  | { type: "remove"; sectionId: string }
  | { type: "duplicate"; sectionId: string }
  | { type: "move"; sectionId: string; toIndex: number }
  | { type: "seo"; patch: Partial<EditablePage["seo"]>; coalesceKey?: string }
  /** The whole page at once: a copy restored, the other tab's version. */
  | { type: "replace"; document: EditablePage }
  /** A section made elsewhere (pasted), placed at index. */
  | { type: "insert"; section: SiteSection; index: number }
  /** The section's own design; a value left undefined goes back to the theme. */
  | {
      type: "style";
      sectionId: string;
      patch: Record<string, SettingUpdate>;
    }
  /** What differs on a tablet or a phone; undefined follows the bigger screen. */
  | {
      type: "responsive";
      sectionId: string;
      device: "tablet" | "phone";
      patch: Partial<Record<keyof SiteDeviceOverride, unknown>>;
    };

export type HistoryAction =
  | { type: "edit"; edit: PageEdit; at: number }
  | { type: "undo" }
  | { type: "redo" };

/** Whether one more section can be added. */
export function canAddSection(page: EditablePage): boolean {
  return page.sections.length < SITE_PAGE_MAX_SECTIONS;
}

function resolve(update: SettingUpdate, previous: unknown): unknown {
  return typeof update === "function"
    ? (update as (value: unknown) => unknown)(previous)
    : update;
}

/** An object with `patch` applied: undefined removes a key. */
function withPatch(
  current: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...current };
  for (const [key, update] of Object.entries(patch)) {
    const value = resolve(update, current[key]);
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next;
}

/** `owner` with `part` set, or removed when it has nothing left in it. */
function withPart<Owner extends object>(
  owner: Owner,
  key: string,
  part: Record<string, unknown>,
): Owner {
  const next = { ...owner } as Record<string, unknown>;
  if (Object.keys(part).length === 0) delete next[key];
  else next[key] = part;
  return next as Owner;
}

function applyEdit(page: EditablePage, edit: PageEdit): EditablePage {
  const sections = page.sections;
  const index = (id: string) => sections.findIndex((entry) => entry.id === id);
  switch (edit.type) {
    case "settings": {
      const at = index(edit.sectionId);
      if (at < 0) return page;
      const entry = sections[at]!;
      const current = entry.settings as Record<string, unknown>;
      let changed = false;
      const settings: Record<string, unknown> = { ...current };
      for (const [key, update] of Object.entries(edit.patch)) {
        const next = resolve(update, current[key]);
        if (next !== current[key]) changed = true;
        if (next === undefined) delete settings[key];
        else settings[key] = next;
      }
      if (!changed) return page;
      const next = [...sections];
      next[at] = { ...entry, settings } as SiteSection;
      return { ...page, sections: next };
    }
    case "layout":
      return {
        ...page,
        sections: sections.map((entry) =>
          entry.id === edit.sectionId && entry.layout !== edit.layout
            ? ({ ...entry, layout: edit.layout } as SiteSection)
            : entry,
        ),
      };
    case "add": {
      if (!canAddSection(page)) return page;
      const added = newSection(edit.sectionType, edit.themeId);
      const next = [...sections];
      next.splice(Math.max(0, Math.min(edit.index, next.length)), 0, added);
      return { ...page, sections: next };
    }
    case "remove":
      return index(edit.sectionId) < 0
        ? page
        : {
            ...page,
            sections: sections.filter((entry) => entry.id !== edit.sectionId),
          };
    case "duplicate": {
      const at = index(edit.sectionId);
      if (at < 0 || !canAddSection(page)) return page;
      const copy = {
        ...structuredClone(sections[at]!),
        id: newSectionId(),
      } as SiteSection;
      const next = [...sections];
      next.splice(at + 1, 0, copy);
      return { ...page, sections: next };
    }
    case "move": {
      const from = index(edit.sectionId);
      const to = Math.max(0, Math.min(edit.toIndex, sections.length - 1));
      if (from < 0 || from === to) return page;
      const next = [...sections];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      return { ...page, sections: next };
    }
    case "seo":
      return { ...page, seo: { ...page.seo, ...edit.patch } };
    case "replace":
      return edit.document;
    case "style":
    case "responsive": {
      const at = index(edit.sectionId);
      if (at < 0) return page;
      const entry = sections[at]!;
      const next = [...sections];
      if (edit.type === "style") {
        const current = (entry.style ?? {}) as Record<string, unknown>;
        const style = withPatch(current, edit.patch);
        next[at] = withPart(entry, "style", style);
      } else {
        const current = entry.responsive ?? {};
        const device = withPatch(
          (current[edit.device] ?? {}) as Record<string, unknown>,
          edit.patch,
        );
        const responsive = withPart(
          current as Record<string, unknown>,
          edit.device,
          device,
        );
        next[at] = withPart(entry, "responsive", responsive);
      }
      return { ...page, sections: next };
    }
    case "insert": {
      if (!canAddSection(page)) return page;
      const next = [...sections];
      next.splice(Math.max(0, Math.min(edit.index, next.length)), 0, {
        ...edit.section,
        id: newSectionId(),
      } as SiteSection);
      return { ...page, sections: next };
    }
  }
}

export function historyReducer(
  state: PageHistory,
  action: HistoryAction,
): PageHistory {
  switch (action.type) {
    case "undo": {
      const previous = state.past.at(-1);
      if (!previous) return state;
      return {
        past: state.past.slice(0, -1),
        present: previous,
        future: [state.present, ...state.future],
        coalesce: null,
      };
    }
    case "redo": {
      const [next, ...rest] = state.future;
      if (!next) return state;
      return {
        past: [...state.past, state.present],
        present: next,
        future: rest,
        coalesce: null,
      };
    }
    case "edit": {
      const present = applyEdit(state.present, action.edit);
      if (present === state.present) return state;
      const key =
        action.edit.type === "settings" || action.edit.type === "seo"
          ? action.edit.coalesceKey
          : undefined;
      const at = action.at;
      const merge =
        key !== undefined &&
        state.coalesce?.key === key &&
        at - state.coalesce.at < 1500;
      return {
        past: merge
          ? state.past
          : [...state.past, state.present].slice(-HISTORY_LIMIT),
        present,
        future: [],
        coalesce: key === undefined ? null : { key, at },
      };
    }
  }
}

/**
 * What must be filled in before the page can be published, in plain
 * words ("Hero (section 1): Headline is needed"), and the sections to mark.
 */
export function publishProblems(page: EditablePage): {
  problems: string[];
  sectionIds: string[];
} {
  const found = sitePageProblems(page, 8);
  const sectionIds = [
    ...new Set(
      found.flatMap((problem) =>
        problem.sectionId ? [problem.sectionId] : [],
      ),
    ),
  ];
  const problems = found.map((problem) => {
    const at = page.sections.findIndex(
      (section) => section.id === problem.sectionId,
    );
    const section = page.sections[at];
    const where = section
      ? `${SECTION_CATALOG[section.type].label} (section ${at + 1})`
      : problem.path.startsWith("seo")
        ? "Search settings"
        : "Page";
    return `${where}: ${problem.message}`;
  });
  return { problems, sectionIds };
}
