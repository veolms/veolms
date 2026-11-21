import { createHash } from "node:crypto";

import {
  AppError,
  cacheTags,
  createCache,
  invalidateCache,
} from "@veolms/api-core";
import {
  DEFAULT_SITE_LOOK,
  readStoredSitePage,
  siteLookSchema,
  sitePageDocumentSchema,
  sitePageProblems,
  type CreateSitePageRequest,
  type SaveSitePageDraftRequest,
  type SiteCourseCardsResponse,
  type SiteDeletedPagesResponse,
  type SiteLook,
  type SiteOverviewResponse,
  type SitePageDocument,
  type SitePageResponse,
  type SitePageSummary,
  type UpdateSitePageRequest,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import {
  pageTemplate,
  renderSitePage,
  siteTemplate,
  templatePage,
} from "@veolms/site-render";
import type { Kysely } from "kysely";
import { httpError } from "../../lib/errors.ts";
import type { AppServices } from "../../services/index.ts";
import {
  createSiteRenderContextBuilder,
  type SiteRenderContextBuilder,
} from "./site-render-context.ts";
import * as repository from "./site.repository.ts";

/** How many published courses the editor offers to pick from. */
const EDITOR_COURSES = 60;

/** How long a theme change can be undone. */
export const LOOK_UNDO_MS = 10 * 60_000;

/** Every live page: cleared by a new look, a new address, a deleted page. */
const SITE_PAGES_TAG = "site-pages";
/** "No such page" answers, cleared whenever a page may have gone live. */
const SITE_PAGE_MISSES_TAG = "site-page-misses";
const pageTag = (pageId: string) => `site-page:${pageId.toLowerCase()}`;

export interface LivePage {
  html: string;
  /** Sent as the `ETag`, so a browser can ask "has it changed?". */
  etag: string;
  tags: string[];
}

/**
 * Live pages as visitors get them. Each entry carries the tags of what it
 * shows (its courses, the catalogue, the academy), so a change to any of
 * them, here or in another process, clears it and the next visit draws the
 * page again from its live version with fresh data.
 */
const livePages = createCache<LivePage | null>({
  name: "site.live-pages",
  ttlMs: 5 * 60_000,
  maxBytes: 16 * 1024 * 1024,
});

/**
 * Addresses with no live page, kept apart and small so that a flood of
 * made-up addresses can't push real pages out of `livePages`.
 */
const livePageMisses = createCache<LivePage | null>({
  name: "site.live-page-misses",
  ttlMs: 60_000,
  maxEntries: 1000,
  maxBytes: 256 * 1024,
});

function notFound(): never {
  throw httpError(404, "SITE_PAGE_NOT_FOUND", "There is no such page.");
}

function slugTaken(): never {
  throw httpError(
    409,
    "SITE_PAGE_SLUG_TAKEN",
    "Another page already uses this address.",
  );
}

/**
 * `base`, or `base-2`, `base-3` and so on: the first address no page in
 * `taken` uses, within the 60-character limit.
 */
export function freeSlug(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let number = 2; ; number += 1) {
    const suffix = `-${number}`;
    const candidate = `${base.slice(0, 60 - suffix.length).replace(/-+$/u, "")}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

function draftConflict(message: string): never {
  throw httpError(409, "SITE_DRAFT_CONFLICT", message);
}

/** Where the API serves a live page, relative to its base (`/v1`). */
export function livePathFor(slug: string): string {
  return `/site/p/${slug}`;
}

export function pageStatus(
  row: Pick<repository.SitePageSummaryRow, "liveVersionId" | "draftIsLive">,
): SitePageSummary["status"] {
  if (!row.liveVersionId) return "draft";
  return row.draftIsLive ? "published" : "changed";
}

function toSummary(row: repository.SitePageSummaryRow): SitePageSummary {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    type: row.type,
    status: pageStatus(row),
    updatedAt: row.updatedAt.toISOString(),
    publishedAt: row.livePublishedAt?.toISOString() ?? null,
    livePath: row.liveVersionId ? livePathFor(row.slug) : null,
  };
}

/** Every course a link anywhere in `value` goes to. */
function linkedCourseIds(value: unknown, ids: Set<string>) {
  if (Array.isArray(value)) {
    for (const item of value) linkedCourseIds(item, ids);
  } else if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.kind === "course" && typeof record.courseId === "string") {
      ids.add(record.courseId);
    }
    for (const inner of Object.values(record)) linkedCourseIds(inner, ids);
  }
}

/**
 * Course ids a document picks by hand or links to (from any button, in
 * any section), which the newest list may lack.
 */
export function pickedCourseIds(document: SitePageDocument): string[] {
  const ids = new Set<string>();
  for (const section of document.sections) {
    if (section.type === "courses" && section.settings.source === "picked") {
      section.settings.courseIds.forEach((id) => ids.add(id));
    }
    linkedCourseIds(section.settings, ids);
  }
  return [...ids];
}

/** Same content, whatever order the keys were stored in. */
function sameDocument(left: unknown, right: unknown): boolean {
  return (
    JSON.stringify(readStoredSitePage(left).document) ===
    JSON.stringify(readStoredSitePage(right).document)
  );
}

function etagOf(html: string): string {
  return `"${createHash("sha256").update(html).digest("base64url").slice(0, 27)}"`;
}

export function createSiteService({
  database,
  services,
  contextBuilder = createSiteRenderContextBuilder({ database, services }),
  now = () => Date.now(),
}: {
  database: Kysely<Database>;
  services: AppServices;
  contextBuilder?: SiteRenderContextBuilder;
  now?: () => number;
}) {
  async function readLook() {
    const row = await repository.findLook(database);
    const look = siteLookSchema.safeParse(row.look);
    const previous = siteLookSchema.safeParse(row.previousLook);
    const undoable =
      previous.success &&
      row.lookAppliedAt !== null &&
      now() - row.lookAppliedAt.getTime() < LOOK_UNDO_MS;
    return {
      look: look.success ? look.data : DEFAULT_SITE_LOOK,
      previousLook: undoable ? previous.data : null,
    };
  }

  async function getLook(): Promise<SiteLook> {
    return (await readLook()).look;
  }

  async function findPageOrThrow(pageId: string) {
    const row = await repository.findPage(database, pageId);
    if (!row) notFound();
    return row;
  }

  async function render(document: SitePageDocument, look: SiteLook) {
    const context = await contextBuilder.build(pickedCourseIds(document));
    return renderSitePage({ document, look, context });
  }

  async function getOverview(): Promise<SiteOverviewResponse> {
    const [{ look, previousLook }, pages] = await Promise.all([
      readLook(),
      repository.listPages(database),
    ]);
    return { look, previousLook, pages: pages.map(toSummary) };
  }

  async function toPageResponse(
    row: repository.SitePageRow,
  ): Promise<SitePageResponse> {
    const versions = await repository.listVersions(database, row.id);
    const { document, unreadable } = readStoredSitePage(row.draft);
    return {
      page: toSummary(row),
      document,
      draftUpdatedAt: row.draftUpdatedAt.toISOString(),
      draftRevision: row.draftRevision,
      versions: versions.map((version) => ({
        id: version.id,
        number: version.number,
        publishedAt: version.publishedAt.toISOString(),
        isLive: version.id === row.liveVersionId,
      })),
      unreadable,
    };
  }

  async function getPage(pageId: string): Promise<SitePageResponse> {
    return await toPageResponse(await findPageOrThrow(pageId));
  }

  async function createPage(
    input: CreateSitePageRequest,
    createdBy: string | null,
  ): Promise<SitePageResponse> {
    const look = await getLook();
    let draft: SitePageDocument;
    let type = input.type;
    if (input.templateId) {
      const template = siteTemplate(input.templateId);
      if (!template) {
        throw httpError(
          400,
          "SITE_TEMPLATE_NOT_FOUND",
          "There is no such template.",
        );
      }
      draft = templatePage(template, input.title, look.themeId);
      type = template.pageType;
    } else {
      draft = pageTemplate(input.type, input.title, look.themeId);
    }
    let pageId: string;
    try {
      pageId = await repository.insertPage(database, {
        slug: input.slug,
        title: input.title,
        type,
        draft,
        createdBy,
      });
    } catch (error) {
      if (repository.isDuplicateSlug(error)) slugTaken();
      throw error;
    }
    return await getPage(pageId);
  }

  async function updatePage(
    pageId: string,
    input: UpdateSitePageRequest,
  ): Promise<SitePageResponse> {
    const before = await findPageOrThrow(pageId);
    try {
      await repository.updatePageMeta(database, pageId, input);
    } catch (error) {
      if (repository.isDuplicateSlug(error)) slugTaken();
      throw error;
    }
    // A new address moves the live page, and links to it on other pages:
    // every live page is drawn again on its next visit.
    if (input.slug !== undefined && input.slug !== before.slug) {
      invalidateCache([SITE_PAGES_TAG, SITE_PAGE_MISSES_TAG]);
    }
    return await getPage(pageId);
  }

  async function saveDraft(
    pageId: string,
    input: SaveSitePageDraftRequest & { baseUpdatedAt?: string | null },
  ): Promise<SitePageResponse> {
    const base =
      input.baseRevision !== undefined
        ? { revision: input.baseRevision }
        : input.baseUpdatedAt
          ? { updatedAt: new Date(input.baseUpdatedAt) }
          : null;
    if (!base) {
      throw httpError(
        400,
        "SITE_DRAFT_BASE_REQUIRED",
        "Say which saved draft this edit started from.",
      );
    }
    const saved = await repository.saveDraft(database, pageId, {
      draft: input.document,
      base,
    });
    if (!saved) {
      await findPageOrThrow(pageId);
      draftConflict(
        "This page was changed somewhere else. Choose which version to keep.",
      );
    }
    return await getPage(pageId);
  }

  /**
   * Freezes the draft as a new version and makes it the live page. The
   * draft must be complete (`sitePageProblems`); publishing what an older
   * tab saw is refused.
   */
  async function publishPage(
    pageId: string,
    input: { baseRevision?: number | undefined },
    publishedBy: string | null,
  ): Promise<SitePageResponse> {
    const look = await getLook();
    const row = await findPageOrThrow(pageId);
    if (
      input.baseRevision !== undefined &&
      input.baseRevision !== row.draftRevision
    ) {
      draftConflict(
        "This page was changed somewhere else. Open it again to publish the newest version.",
      );
    }
    const { document: stored } = readStoredSitePage(row.draft);
    const problems = sitePageProblems(stored);
    if (problems.length > 0) {
      throw new AppError(
        422,
        "SITE_PAGE_NOT_READY",
        problems.length === 1
          ? "Fix 1 thing before publishing."
          : `Fix ${problems.length} things before publishing.`,
        problems.map((problem) => ({
          path: problem.path,
          message: problem.message,
        })),
      );
    }
    const document = sitePageDocumentSchema.parse(stored);
    const rendered = await render(document, look);
    await database.transaction().execute(async (transaction) => {
      const locked = await repository.lockPage(transaction, pageId);
      if (!locked) notFound();
      // The draft may have been saved again since it was rendered.
      if (locked.draftRevision !== row.draftRevision) {
        draftConflict("The page changed while publishing. Publish again.");
      }
      const liveDocument = locked.liveVersionId
        ? await repository.findVersionDocument(
            transaction,
            pageId,
            locked.liveVersionId,
          )
        : null;
      // Publishing the same words again adds no version.
      const versionId =
        locked.liveVersionId && sameDocument(liveDocument, document)
          ? locked.liveVersionId
          : (
              await repository.insertVersion(transaction, {
                pageId,
                document,
                publishedBy,
              })
            ).id;
      await repository.setLive(transaction, pageId, {
        versionId,
        html: rendered.html,
        courseIds: rendered.courseIds,
        draftIsLive: true,
      });
      await repository.pruneVersions(transaction, pageId);
    });
    invalidateCache([pageTag(pageId), SITE_PAGE_MISSES_TAG]);
    return await getPage(pageId);
  }

  /** Puts an earlier version live again. The draft is left as it is. */
  async function restoreVersion(
    pageId: string,
    versionId: string,
  ): Promise<SitePageResponse> {
    const look = await getLook();
    const stored = await repository.findVersionDocument(
      database,
      pageId,
      versionId,
    );
    if (!stored) {
      await findPageOrThrow(pageId);
      throw httpError(
        404,
        "SITE_VERSION_NOT_FOUND",
        "There is no such version.",
      );
    }
    const { document } = readStoredSitePage(stored);
    const rendered = await render(document, look);
    await database.transaction().execute(async (transaction) => {
      const locked = await repository.lockPage(transaction, pageId);
      if (!locked) notFound();
      await repository.setLive(transaction, pageId, {
        versionId,
        html: rendered.html,
        courseIds: rendered.courseIds,
        draftIsLive: sameDocument(stored, locked.draft),
      });
    });
    invalidateCache([pageTag(pageId), SITE_PAGE_MISSES_TAG]);
    return await getPage(pageId);
  }

  /** Takes the page off the site. Its versions are kept. */
  async function unpublishPage(pageId: string): Promise<SitePageResponse> {
    await database.transaction().execute(async (transaction) => {
      const locked = await repository.lockPage(transaction, pageId);
      if (!locked) notFound();
      await repository.setLive(transaction, pageId, {
        versionId: null,
        html: null,
        courseIds: [],
        draftIsLive: false,
      });
    });
    invalidateCache([pageTag(pageId)]);
    return await getPage(pageId);
  }

  /**
   * A copy of a page's draft and search settings, named "… copy", at a
   * free address, as a draft (PRD PGM-05).
   */
  async function duplicatePage(
    pageId: string,
    createdBy: string | null,
  ): Promise<SitePageResponse> {
    const source = await findPageOrThrow(pageId);
    const { document } = readStoredSitePage(source.draft);
    const taken = new Set((await repository.listPageSlugs(database)).values());
    const title = `${source.title.slice(0, 115)} copy`;
    for (let attempt = 0; ; attempt += 1) {
      const slug = freeSlug(`${source.slug.slice(0, 55)}-copy`, taken);
      try {
        const copyId = await repository.insertPage(database, {
          slug,
          title,
          type: source.type,
          draft: document,
          createdBy,
        });
        return await getPage(copyId);
      } catch (error) {
        // Another page took the address meanwhile: try the next one.
        if (!repository.isDuplicateSlug(error) || attempt >= 3) throw error;
        taken.add(slug);
      }
    }
  }

  /** Moves a page to Recently deleted, off the site (PRD PGM-06). */
  async function deletePage(pageId: string): Promise<void> {
    if (!(await repository.deletePage(database, pageId))) notFound();
    await repository.purgeDeletedPages(database);
    // Links to it on other live pages now go nowhere.
    invalidateCache([SITE_PAGES_TAG, SITE_PAGE_MISSES_TAG]);
  }

  async function listDeletedPages(): Promise<SiteDeletedPagesResponse> {
    await repository.purgeDeletedPages(database);
    const rows = await repository.listDeletedPages(database);
    const keptMs = repository.DELETED_KEPT_DAYS * 24 * 60 * 60_000;
    return {
      pages: rows.map((row) => ({
        ...toSummary(row),
        deletedAt: row.deletedAt.toISOString(),
        restorableUntil: new Date(
          row.deletedAt.getTime() + keptMs,
        ).toISOString(),
      })),
    };
  }

  /**
   * Brings a deleted page back as a draft. Its old address is used when
   * still free; otherwise the next free one.
   */
  async function restoreDeletedPage(pageId: string): Promise<SitePageResponse> {
    await repository.purgeDeletedPages(database);
    const slug = await repository.findDeletedSlug(database, pageId);
    if (slug === null) notFound();
    const taken = new Set((await repository.listPageSlugs(database)).values());
    for (let attempt = 0; ; attempt += 1) {
      const free = freeSlug(slug, taken);
      try {
        if (!(await repository.restoreDeletedPage(database, pageId, free))) {
          notFound();
        }
        break;
      } catch (error) {
        if (!repository.isDuplicateSlug(error) || attempt >= 3) throw error;
        taken.add(free);
      }
    }
    // Buttons on other pages that pointed to it work again.
    invalidateCache([SITE_PAGES_TAG]);
    return await getPage(pageId);
  }

  /**
   * A new theme or colour mode. Every live page is drawn with it on its
   * next visit; the look before can be put back for `LOOK_UNDO_MS`.
   */
  async function saveLook(
    look: SiteLook,
    updatedBy: string | null,
  ): Promise<SiteOverviewResponse> {
    const current = await getLook();
    const changed = JSON.stringify(current) !== JSON.stringify(look);
    const { previousLook } = await readLook();
    await repository.saveLook(database, {
      look,
      previousLook: changed ? current : previousLook,
      updatedBy,
    });
    invalidateCache([SITE_PAGES_TAG]);
    return await getOverview();
  }

  /** Puts back the look from before the last change, while it may be. */
  async function undoLook(
    updatedBy: string | null,
  ): Promise<SiteOverviewResponse> {
    const { previousLook } = await readLook();
    if (!previousLook) {
      throw httpError(
        409,
        "SITE_LOOK_UNDO_EXPIRED",
        "There is no recent theme change to undo.",
      );
    }
    await repository.saveLook(database, {
      look: previousLook,
      previousLook: null,
      updatedBy,
    });
    invalidateCache([SITE_PAGES_TAG]);
    return await getOverview();
  }

  /** Draws a live page from its live version, with today's data. */
  async function loadLivePage(slug: string): Promise<LivePage | null> {
    const row = await repository.findLiveBySlug(database, slug);
    if (!row) return null;
    const { document } = readStoredSitePage(row.document);
    const tags = [SITE_PAGES_TAG, pageTag(row.pageId), cacheTags.academy];
    let html: string;
    try {
      const rendered = await render(document, await getLook());
      html = rendered.html;
      const shown = new Set([
        ...rendered.courseIds,
        ...pickedCourseIds(document),
      ]);
      for (const courseId of shown) tags.push(cacheTags.course(courseId));
      if (document.sections.some((section) => section.type === "courses")) {
        tags.push(cacheTags.catalog);
      }
      tags.push(cacheTags.site);
      if (html !== row.html) {
        // Best effort: a read-only replica answers visitors too.
        await repository
          .updateLiveHtml(database, row.pageId, {
            versionId: row.versionId,
            html,
            courseIds: rendered.courseIds,
          })
          .catch(() => undefined);
      }
    } catch (error) {
      // The HTML stored at publish is better than no page.
      if (row.html === null) throw error;
      html = row.html;
    }
    return { html, etag: etagOf(html), tags };
  }

  /** A live page as visitors get it, or null. */
  async function getLivePage(slug: string): Promise<LivePage | null> {
    return await livePageMisses.fetch(
      slug,
      () =>
        livePages.fetch(slug, () => loadLivePage(slug), {
          tagsOf: (page) => page?.tags ?? [SITE_PAGES_TAG],
          keepIf: (page) => page !== null,
        }),
      {
        tags: [SITE_PAGE_MISSES_TAG, SITE_PAGES_TAG],
        keepIf: (page) => page === null,
      },
    );
  }

  async function listCourseCards(): Promise<SiteCourseCardsResponse> {
    return { courses: await contextBuilder.listCourseCards(EDITOR_COURSES) };
  }

  return {
    getLook,
    getOverview,
    saveLook,
    undoLook,
    getPage,
    createPage,
    updatePage,
    saveDraft,
    publishPage,
    restoreVersion,
    unpublishPage,
    duplicatePage,
    deletePage,
    listDeletedPages,
    restoreDeletedPage,
    getLivePage,
    listCourseCards,
  };
}

export type SiteService = ReturnType<typeof createSiteService>;
