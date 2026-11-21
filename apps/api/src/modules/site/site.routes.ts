import {
  createSitePageRequestSchema,
  publishSitePageRequestSchema,
  saveSitePageDraftRequestSchema,
  siteCourseCardsResponseSchema,
  siteDeletedPagesResponseSchema,
  siteLookSchema,
  siteOverviewResponseSchema,
  sitePageResponseSchema,
  sitePageSlugSchema,
  updateSitePageRequestSchema,
} from "@veolms/contracts";
import { z } from "zod";
import { errorResponse } from "../../lib/errors.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createSiteController } from "./site.controller.ts";
import { createSiteService } from "./site.service.ts";

const pageParams = z.strictObject({ pageId: z.uuid() });
const versionParams = z.strictObject({
  pageId: z.uuid(),
  versionId: z.uuid(),
});

const TAGS = ["Website"];

/**
 * The largest draft the save route takes: above the biggest page the
 * schema's own limits allow, well below anything that could hurt.
 */
const DRAFT_BODY_LIMIT = 2 * 1024 * 1024;

/**
 * The website builder (creator-features/40, Website Builder PRD): pages
 * built from ready sections, a site-wide theme, drafts, publishing and
 * rollback. Staff who may see the website read it, those who may edit it
 * change drafts, those who may publish it put pages and looks live;
 * visitors read the live pages.
 */
const siteRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const controller = createSiteController({
    service: createSiteService({
      database: options.database,
      services: options.services,
    }),
  });
  const canRead = requires("website.read");
  const canEdit = requires("website.update");
  const canPublish = requires("website.publish");
  const staffErrors = {
    401: errorResponse("Unauthorized"),
    403: errorResponse("Forbidden"),
  };

  app.get(
    "/site/p/:slug",
    {
      config: { rateLimit: { max: 300, timeWindow: "1 minute" } },
      schema: {
        operationId: "showSitePage",
        tags: TAGS,
        summary: "A live website page",
        description:
          "HTML of the live version, drawn with today's courses and look. " +
          "Only the motion script; a strict Content-Security-Policy; an " +
          "ETag, so an unchanged page answers 304. Public.",
        params: z.strictObject({ slug: sitePageSlugSchema }),
      },
    },
    controller.showLivePage,
  );

  app.get(
    "/site/samples/:file",
    {
      config: { rateLimit: { max: 600, timeWindow: "1 minute" } },
      schema: {
        operationId: "showSiteSample",
        tags: TAGS,
        summary: "A sample photo templates show",
        description: "Shown until a creator adds their own picture. Public.",
        params: z.strictObject({
          file: z.string().regex(/^[a-z0-9-]{1,80}.webp$/u),
        }),
      },
    },
    controller.showSample,
  );

  app.get(
    "/site/fonts/:file",
    {
      config: { rateLimit: { max: 600, timeWindow: "1 minute" } },
      schema: {
        operationId: "showSiteFont",
        tags: TAGS,
        summary: "A font file a website uses",
        description:
          "One of the fonts a site can choose, as WOFF2, cached for a year. Public.",
        params: z.strictObject({
          file: z.string().regex(/^[a-z0-9-]{1,80}.woff2$/u),
        }),
      },
    },
    controller.showFont,
  );

  app.get(
    "/site",
    {
      preHandler: canRead,
      schema: {
        operationId: "getSiteOverview",
        tags: TAGS,
        summary: "The site's look and its pages",
        response: {
          200: jsonResponse(
            "The look and every page.",
            siteOverviewResponseSchema,
          ),
          ...staffErrors,
        },
      },
    },
    controller.getOverview,
  );

  app.put(
    "/site/look",
    {
      preHandler: canPublish,
      schema: {
        operationId: "saveSiteLook",
        tags: TAGS,
        summary: "Change the site's theme or colour mode",
        description:
          "Every live page shows the new look from its next visit. The look " +
          "before can be put back for ten minutes.",
        body: siteLookSchema,
        response: {
          200: jsonResponse("The site as saved.", siteOverviewResponseSchema),
          400: errorResponse("Invalid look"),
          ...staffErrors,
        },
      },
    },
    controller.saveLook,
  );

  app.post(
    "/site/look/undo",
    {
      preHandler: canPublish,
      schema: {
        operationId: "undoSiteLook",
        tags: TAGS,
        summary: "Put back the look from before the last change",
        response: {
          200: jsonResponse("The site as saved.", siteOverviewResponseSchema),
          ...staffErrors,
          409: errorResponse("No recent change to undo"),
        },
      },
    },
    controller.undoLook,
  );

  app.get(
    "/site/courses",
    {
      preHandler: canRead,
      schema: {
        operationId: "listSiteCourseCards",
        tags: TAGS,
        summary: "Published courses as course cards show them",
        description: "For the editor's preview and its course picker.",
        response: {
          200: jsonResponse("Course cards.", siteCourseCardsResponseSchema),
          ...staffErrors,
        },
      },
    },
    controller.listCourseCards,
  );

  app.post(
    "/site/pages",
    {
      preHandler: canEdit,
      schema: {
        operationId: "createSitePage",
        tags: TAGS,
        summary: "Add a page from a ready template",
        body: createSitePageRequestSchema,
        response: {
          201: jsonResponse("The new page.", sitePageResponseSchema),
          400: errorResponse("Invalid page"),
          ...staffErrors,
          409: errorResponse("Another page uses this address"),
        },
      },
    },
    controller.createPage,
  );

  app.get(
    "/site/pages/:pageId",
    {
      preHandler: canRead,
      schema: {
        operationId: "getSitePage",
        tags: TAGS,
        summary: "A page's draft and versions",
        description:
          "The draft as the editor opens it: upgraded to the current shape, " +
          "with any section that can no longer be read listed in " +
          "`unreadable` instead of stopping the page from opening.",
        params: pageParams,
        response: {
          200: jsonResponse("The page.", sitePageResponseSchema),
          ...staffErrors,
          404: errorResponse("No such page"),
        },
      },
    },
    controller.getPage,
  );

  app.patch(
    "/site/pages/:pageId",
    {
      preHandler: canEdit,
      schema: {
        operationId: "updateSitePage",
        tags: TAGS,
        summary: "Rename a page or change its address",
        params: pageParams,
        body: updateSitePageRequestSchema,
        response: {
          200: jsonResponse("The page.", sitePageResponseSchema),
          400: errorResponse("Invalid page"),
          ...staffErrors,
          404: errorResponse("No such page"),
          409: errorResponse("Another page uses this address"),
        },
      },
    },
    controller.updatePage,
  );

  app.put(
    "/site/pages/:pageId/draft",
    {
      preHandler: canEdit,
      bodyLimit: DRAFT_BODY_LIMIT,
      config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
      schema: {
        operationId: "saveSitePageDraft",
        tags: TAGS,
        summary: "Autosave a page's draft",
        description:
          "Words may still be empty: publishing is what needs a complete " +
          "page. Refused with 409 when the draft was saved elsewhere since " +
          "`baseRevision`; read the page again to see the newer draft.",
        params: pageParams,
        body: saveSitePageDraftRequestSchema,
        response: {
          200: jsonResponse("The page.", sitePageResponseSchema),
          400: errorResponse("Invalid page content"),
          ...staffErrors,
          404: errorResponse("No such page"),
          409: errorResponse("Saved elsewhere since"),
          413: errorResponse("The page is too large"),
        },
      },
    },
    controller.saveDraft,
  );

  app.post(
    "/site/pages/:pageId/publish",
    {
      preHandler: canPublish,
      schema: {
        operationId: "publishSitePage",
        tags: TAGS,
        summary: "Publish the draft",
        description:
          "Freezes the draft as a new version (unless it is the live one " +
          "already), renders it to HTML and makes it the live page. 422 " +
          "lists what must be filled in first, as `issues`.",
        params: pageParams,
        body: publishSitePageRequestSchema.optional(),
        response: {
          200: jsonResponse("The page.", sitePageResponseSchema),
          ...staffErrors,
          404: errorResponse("No such page"),
          409: errorResponse("The draft changed"),
          422: errorResponse("The page isn't ready to publish"),
        },
      },
    },
    controller.publishPage,
  );

  app.post(
    "/site/pages/:pageId/versions/:versionId/restore",
    {
      preHandler: canPublish,
      schema: {
        operationId: "restoreSitePageVersion",
        tags: TAGS,
        summary: "Put an earlier version live again",
        description: "The draft is left as it is.",
        params: versionParams,
        response: {
          200: jsonResponse("The page.", sitePageResponseSchema),
          ...staffErrors,
          404: errorResponse("No such page or version"),
        },
      },
    },
    controller.restoreVersion,
  );

  app.post(
    "/site/pages/:pageId/unpublish",
    {
      preHandler: canPublish,
      schema: {
        operationId: "unpublishSitePage",
        tags: TAGS,
        summary: "Take a page off the site",
        description: "Its draft and versions are kept.",
        params: pageParams,
        response: {
          200: jsonResponse("The page.", sitePageResponseSchema),
          ...staffErrors,
          404: errorResponse("No such page"),
        },
      },
    },
    controller.unpublishPage,
  );

  app.delete(
    "/site/pages/:pageId",
    {
      preHandler: canPublish,
      schema: {
        operationId: "deleteSitePage",
        tags: TAGS,
        summary: "Move a page to Recently deleted",
        description:
          "It leaves the site at once and its address is free again. It can be restored for 30 days, then it is deleted with its versions.",
        params: pageParams,
        response: {
          200: jsonResponse("Deleted.", z.object({ deleted: z.literal(true) })),
          ...staffErrors,
          404: errorResponse("No such page"),
        },
      },
    },
    controller.deletePage,
  );

  app.post(
    "/site/pages/:pageId/duplicate",
    {
      preHandler: canEdit,
      schema: {
        operationId: "duplicateSitePage",
        tags: TAGS,
        summary: "Copy a page",
        description:
          'A new draft with the same sections and search settings, named "… copy", at a free address.',
        params: pageParams,
        response: {
          201: jsonResponse("The copy.", sitePageResponseSchema),
          ...staffErrors,
          404: errorResponse("No such page"),
        },
      },
    },
    controller.duplicatePage,
  );

  app.get(
    "/site/deleted-pages",
    {
      preHandler: canPublish,
      schema: {
        operationId: "listDeletedSitePages",
        tags: TAGS,
        summary: "Recently deleted pages",
        response: {
          200: jsonResponse(
            "Pages that can still be restored, newest first.",
            siteDeletedPagesResponseSchema,
          ),
          ...staffErrors,
        },
      },
    },
    controller.listDeletedPages,
  );

  app.post(
    "/site/deleted-pages/:pageId/restore",
    {
      preHandler: canPublish,
      schema: {
        operationId: "restoreDeletedSitePage",
        tags: TAGS,
        summary: "Bring back a deleted page",
        description:
          "It comes back as a draft, at its old address when that is still free, otherwise at the next free one.",
        params: pageParams,
        response: {
          200: jsonResponse("The restored page.", sitePageResponseSchema),
          ...staffErrors,
          404: errorResponse("No such deleted page"),
        },
      },
    },
    controller.restoreDeletedPage,
  );
};

export default siteRoutes;
