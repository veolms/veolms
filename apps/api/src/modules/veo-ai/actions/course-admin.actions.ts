/** What a course costs, who gets it, and the lists around the courses. */
import {
  createPartialAccessRequestSchema,
  createShortLinkRequestSchema,
  normalizeShortLinkPath,
  updateCoursePricingRequestSchema,
  updatePartialAccessRequestSchema,
  updateShortLinkRequestSchema,
  accessDurationTypeSchema,
  accessTypeSchema,
  type Category,
  type DeletedCoursesListResponse,
  type LinkedCoursesListResponse,
  type MyCoursesListResponse,
  type PartialAccessListResponse,
  type ShortLinkListResponse,
} from "@veolms/contracts";
import { z } from "zod";
import { config } from "../../../config.ts";
import { AppError } from "../../../lib/errors.ts";
import { defineAction, type LookContext } from "./action.ts";
import {
  EXAMPLE,
  id,
  inCourse,
  isOpen,
  named,
  ofCourse,
  readCourse,
  sameFields,
  sectionsIn,
  titles,
} from "./course-looks.ts";

const door = "courses_change";
const notFound = (what: string) =>
  new AppError(404, "NOT_FOUND", `There is no ${what} with that id.`);

/** Money and access: always a Confirm, with a fresh code or passkey. */
const priced = {
  door,
  permission: "course.pricing.update",
  mode: "confirm",
  proof: true,
} as const;

const { pricingType: _derived, ...priceFields } =
  updateCoursePricingRequestSchema.shape;

const setPrice = defineAction({
  ...priced,
  action: "set_price",
  does: "Set a course's price: salePrice is what a learner pays (0 is free), price the marked price it is struck from. Whole rupees. What is left out stays as it is.",
  example: { courseId: EXAMPLE, price: 1999, salePrice: 999, currency: "INR" },
  input: z
    .strictObject({ ...ofCourse, ...priceFields })
    .refine((input) => input.salePrice <= input.price, {
      message: "salePrice cannot exceed price",
      path: ["salePrice"],
    }),
  look: async (context, { courseId, ...price }) => {
    const now = await readCourse(context, courseId);
    const was = now.pricing;
    // What the route makes of it: the page must say what really happens.
    const linkedOnly = price.linkedOnly ?? was?.linkedOnly ?? false;
    const after = {
      ...price,
      linkedOnly,
      ...(linkedOnly ? { price: 0, salePrice: 0 } : {}),
      showDiscountBadge:
        !linkedOnly &&
        price.price > price.salePrice &&
        (price.showDiscountBadge ?? was?.showDiscountBadge ?? false),
    };
    const warnings = [
      linkedOnly && !was?.linkedOnly
        ? "It is no longer sold on its own: only who has a course it comes with gets it."
        : null,
      !linkedOnly && was?.linkedOnly
        ? "Everyone may join it again, not only through another course."
        : null,
      after.salePrice > 0 &&
      price.currency === "INR" &&
      (price.internationalAuto ??
        (price.international === undefined && (was?.internationalAuto ?? true)))
        ? "The price for buyers outside India follows this one at the day's rate."
        : null,
    ].filter((line) => line !== null);
    return {
      says: linkedOnly
        ? `Give the course "${now.course.title}" only together with other courses, with no price of its own.`
        : `Sell the course "${now.course.title}" for ${price.currency} ${price.salePrice} (marked price ${price.price}).`,
      live: isOpen(now),
      before: sameFields(was ?? {}, after),
      after,
      ...(warnings.length ? { warning: warnings.join(" ") } : {}),
    };
  },
  calls: ({ courseId }, { after }) => [
    { method: "PUT", path: `/courses/${courseId}/pricing`, body: after! },
  ],
});

const setAccessRules = defineAction({
  ...priced,
  permission: "course.details.update",
  action: "set_access_rules",
  does: "Set who may join a course and for how long: durationDays with fixed_duration.",
  example: {
    courseId: EXAMPLE,
    accessType: "everyone" as const,
    durationType: "lifetime" as const,
  },
  input: z
    .strictObject({
      ...ofCourse,
      accessType: accessTypeSchema,
      durationType: accessDurationTypeSchema,
      durationDays: z.number().int().positive().nullable().optional(),
    })
    .refine(
      (input) => input.durationType !== "fixed_duration" || input.durationDays,
      "durationDays is required when durationType is fixed_duration",
    ),
  look: async (context, { courseId, ...rules }) => {
    const now = await readCourse(context, courseId);
    return {
      says: `Change who may join the course "${now.course.title}", and for how long.`,
      live: isOpen(now),
      before: sameFields(now.accessRules ?? {}, rules),
    };
  },
  calls: ({ courseId, ...rules }) => [
    { method: "PUT", path: `/courses/${courseId}/access-rules`, body: rules },
  ],
});

const partsPath = (courseId: string) => `/courses/${courseId}/partial-access`;
async function partNow(
  { api }: LookContext,
  { courseId, partialCourseId }: { courseId: string; partialCourseId: string },
) {
  const { items } = (await api.get(
    partsPath(courseId),
  )) as PartialAccessListResponse;
  const part = items.find((one) => one.courseId === partialCourseId);
  if (!part) throw notFound("part of this course");
  return part;
}

const addPartialOffer = defineAction({
  ...priced,
  action: "add_partial_offer",
  does: "Sell some sections of a course on their own.",
  example: {
    courseId: EXAMPLE,
    title: "Only the basics",
    salePrice: 299,
    sectionIds: [EXAMPLE],
  },
  input: z.strictObject({
    ...ofCourse,
    ...createPartialAccessRequestSchema.shape,
  }),
  look: async (context, { courseId, title, salePrice, sectionIds }) => {
    const now = await readCourse(context, courseId);
    return {
      says: `Sell a part of the course "${now.course.title}" as "${title}" for ${salePrice}: ${named("section", sectionsIn(now, sectionIds))}.`,
      live: isOpen(now),
    };
  },
  calls: ({ courseId, ...part }) => [
    { method: "POST", path: partsPath(courseId), body: part },
  ],
});

const editPartialOffer = defineAction({
  ...priced,
  action: "edit_partial_offer",
  does: "Change a part sold on its own: name, price, sections, or on sale.",
  example: { courseId: EXAMPLE, partialCourseId: EXAMPLE, salePrice: 199 },
  input: z.strictObject({
    ...ofCourse,
    partialCourseId: id,
    ...updatePartialAccessRequestSchema.shape,
  }),
  look: async (context, input) => {
    const { courseId, partialCourseId: _part, sectionIds, ...rest } = input;
    const now = await readCourse(context, courseId);
    const part = await partNow(context, input);
    return {
      says: `Change "${part.title}", a part sold of the course "${now.course.title}".`,
      live: part.onSale,
      before: {
        ...sameFields(part, rest),
        ...(sectionIds
          ? { sections: titles(sectionsIn(now, part.sectionIds)) }
          : {}),
      },
      after: {
        ...rest,
        ...(sectionIds
          ? { sections: titles(sectionsIn(now, sectionIds)) }
          : {}),
      },
    };
  },
  calls: ({ courseId, partialCourseId, ...change }) => [
    {
      method: "PATCH",
      path: `${partsPath(courseId)}/${partialCourseId}`,
      body: change,
    },
  ],
});

const deletePartialOffer = defineAction({
  ...priced,
  action: "delete_partial_offer",
  does: "Delete a part sold on its own.",
  example: { courseId: EXAMPLE, partialCourseId: EXAMPLE },
  input: z.strictObject({ ...ofCourse, partialCourseId: id }),
  look: async (context, input) => {
    const now = await readCourse(context, input.courseId);
    const part = await partNow(context, input);
    if (part.learnerCount > 0 || part.orderCount > 0)
      throw new AppError(
        409,
        "PARTIAL_ACCESS_IN_USE",
        "Learners have this part or ordered it, so it cannot be deleted. Take it off sale with edit_partial_offer.",
      );
    return {
      says: `Delete "${part.title}", a part sold of the course "${now.course.title}". This cannot be undone here.`,
      live: part.onSale,
      before: {
        title: part.title,
        salePrice: part.salePrice,
        learners: part.learnerCount,
      },
    };
  },
  calls: ({ courseId, partialCourseId }) => [
    { method: "DELETE", path: `${partsPath(courseId)}/${partialCourseId}` },
  ],
});

const linksPath = (courseId: string) => `/courses/${courseId}/linked-courses`;
const linkedNow = async ({ api }: LookContext, courseId: string) =>
  ((await api.get(linksPath(courseId))) as LinkedCoursesListResponse).items;

const addLinkedCourse = defineAction({
  ...priced,
  action: "add_linked_course",
  does: "Give a second course free with this one.",
  example: { courseId: EXAMPLE, linkedCourseId: EXAMPLE },
  input: z.strictObject({ ...ofCourse, linkedCourseId: id }),
  look: async (context, { courseId, linkedCourseId }) => {
    const now = await readCourse(context, courseId);
    // Read as the person: a course they may not manage is not named here.
    const other = await readCourse(context, linkedCourseId);
    const linked = titles(await linkedNow(context, courseId));
    return {
      says: `Give "${other.course.title}" free with the course "${now.course.title}".`,
      live: isOpen(now),
      warning: `Everyone who has "${now.course.title}" gets it too.`,
      before: { linkedCourses: linked },
      after: { linkedCourses: [...linked, other.course.title] },
    };
  },
  calls: ({ courseId, linkedCourseId }) => [
    { method: "POST", path: linksPath(courseId), body: { linkedCourseId } },
  ],
});

const removeLinkedCourse = defineAction({
  ...priced,
  action: "remove_linked_course",
  does: "Stop giving a second course free with this one.",
  example: { courseId: EXAMPLE, linkedCourseId: EXAMPLE },
  input: z.strictObject({ ...ofCourse, linkedCourseId: id }),
  look: async (context, { courseId, linkedCourseId }) => {
    const now = await readCourse(context, courseId);
    const linked = await linkedNow(context, courseId);
    const other = linked.find((one) => one.courseId === linkedCourseId);
    if (!other) throw notFound("linked course");
    return {
      says: `Stop giving "${other.title}" free with the course "${now.course.title}".`,
      live: isOpen(now),
      before: { linkedCourses: titles(linked) },
      after: { linkedCourses: titles(linked.filter((one) => one !== other)) },
    };
  },
  calls: ({ courseId, linkedCourseId }) => [
    { method: "DELETE", path: `${linksPath(courseId)}/${linkedCourseId}` },
  ],
});

const addCategory = defineAction({
  door,
  action: "add_category",
  does: "Add a category courses can be put in.",
  example: { name: "Backend" },
  input: z.strictObject({ name: z.string().trim().min(1).max(100) }),
  permission: "course.create",
  mode: "change",
  look: async (_context, { name }) => ({ says: `Add the category "${name}".` }),
  calls: (category) => [
    { method: "POST", path: "/categories", body: category },
  ],
});

const deleteCategory = defineAction({
  door,
  action: "delete_category",
  does: "Delete a category.",
  example: { categoryId: EXAMPLE },
  input: z.strictObject({ categoryId: id }),
  permission: "category.manage",
  platformWide: true,
  mode: "confirm",
  proof: true,
  look: async ({ api }, { categoryId }) => {
    const all = (await api.get("/categories")) as Category[];
    const category = all.find((one) => one.id === categoryId);
    if (!category) throw notFound("category");
    return {
      says: `Delete the category "${category.name}". This cannot be undone.`,
      live: true,
      before: { name: category.name },
    };
  },
  calls: ({ categoryId }) => [
    { method: "DELETE", path: `/categories/${categoryId}` },
  ],
});

const setCourseOrder = defineAction({
  door,
  action: "set_course_order",
  does: "Put courses in a new order on the pages that list them; list every course once.",
  example: { orderedCourseIds: [EXAMPLE] },
  input: z.strictObject({
    orderedCourseIds: z
      .array(id)
      .min(1)
      .max(1000)
      .refine((ids) => new Set(ids).size === ids.length, "The same id twice."),
  }),
  permission: "course.details.update",
  platformWide: true,
  mode: "confirm",
  look: async ({ api }, { orderedCourseIds }) => {
    const { courses } = (await api.get(
      "/courses/mine",
    )) as MyCoursesListResponse;
    if (orderedCourseIds.length !== courses.length)
      throw new AppError(
        400,
        "LIST_EVERY_COURSE",
        `List every course once: there are ${courses.length}.`,
      );
    const wanted = orderedCourseIds.map((one) => {
      const course = courses.find((item) => item.id === one);
      if (!course) throw notFound("course");
      return course;
    });
    return {
      says: "Change the order courses are listed in.",
      live: true,
      before: {
        order: titles(courses),
      },
      after: { order: titles(wanted) },
    };
  },
  calls: ({ orderedCourseIds }) => [
    {
      method: "PUT",
      path: "/courses/order",
      body: { courseIds: orderedCourseIds },
    },
  ],
});

const restoreFromBin = defineAction({
  door,
  action: "restore_from_bin",
  does: "Bring a deleted course back from the bin.",
  example: { deletedCourseId: EXAMPLE },
  // Not `courseId`: a deleted course is no course the registry can check.
  input: z.strictObject({ deletedCourseId: id }),
  permission: "course.restore",
  platformWide: true,
  mode: "confirm",
  look: async ({ api }, { deletedCourseId }) => {
    let cursor: string | null = null;
    do {
      const page: DeletedCoursesListResponse = (await api.get(
        `/bin/courses?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
      )) as DeletedCoursesListResponse;
      const course = page.courses.find((one) => one.id === deletedCourseId);
      if (course)
        return {
          says: `Bring the course "${course.title}" back from the bin.`,
          live: course.status !== "draft",
          before: { inBin: true, title: course.title },
          after: { inBin: false },
        };
      cursor = page.nextCursor;
    } while (cursor);
    throw notFound("course in the bin");
  },
  calls: ({ deletedCourseId }) => [
    { method: "POST", path: `/bin/courses/${deletedCourseId}/restore` },
  ],
});

const shortLinks = {
  door,
  permission: "link.manage",
  platformWide: true,
} as const;
const linkNow = async ({ api }: LookContext, linkId: string) => {
  const { links } = (await api.get("/links")) as ShortLinkListResponse;
  const link = links.find((one) => one.id === linkId);
  if (!link) throw notFound("short link");
  return link;
};
/** A page of our own site; anything else may lead a learner elsewhere. */
export const isOurs = (destination: string): boolean => {
  const site = new URL(config.WEB_URL).origin;
  const target = URL.parse(destination, site);
  return target?.origin === site;
};

const addShortLink = defineAction({
  ...shortLinks,
  action: "add_short_link",
  does: "Make a short address on this site, such as /nodejs. One that leads to another site waits for a Confirm.",
  example: {
    path: "/nodejs",
    destination: "/courses/nodejs/overview",
    mode: "redirect" as const,
    redirectStatus: 302 as const,
    keepStorage: false,
  },
  input: z.strictObject(createShortLinkRequestSchema.shape),
  mode: "live",
  look: async (_context, { path, destination }) => ({
    says: `Make the short link ${(path && normalizeShortLinkPath(path)) ?? "(a free path)"} to ${destination}.`,
    live: !isOurs(destination),
  }),
  calls: (link) => [{ method: "POST", path: "/links", body: link }],
});

const editShortLink = defineAction({
  ...shortLinks,
  action: "edit_short_link",
  does: "Change a short link, or turn it off.",
  example: { linkId: EXAMPLE, isActive: false },
  input: z.strictObject({
    linkId: id,
    ...updateShortLinkRequestSchema.shape,
  }),
  mode: "confirm",
  look: async (context, { linkId, ...change }) => {
    const link = await linkNow(context, linkId);
    return {
      says: `Change the short link ${link.path}: ${Object.keys(change).join(", ")}.`,
      live: true,
      before: sameFields(link, change),
    };
  },
  calls: ({ linkId, ...change }) => [
    { method: "PATCH", path: `/links/${linkId}`, body: change },
  ],
});

const deleteShortLink = defineAction({
  ...shortLinks,
  action: "delete_short_link",
  does: "Delete a short link.",
  example: { linkId: EXAMPLE },
  input: z.strictObject({ linkId: id }),
  mode: "confirm",
  proof: true,
  look: async (context, { linkId }) => {
    const { path, destination } = await linkNow(context, linkId);
    return {
      says: `Delete the short link ${path}. This cannot be undone.`,
      live: true,
      before: { path, destination },
    };
  },
  calls: ({ linkId }) => [{ method: "DELETE", path: `/links/${linkId}` }],
});

export const COURSE_ADMIN_ACTIONS = [
  setPrice,
  setAccessRules,
  addPartialOffer,
  editPartialOffer,
  deletePartialOffer,
  addLinkedCourse,
  removeLinkedCourse,
  addCategory,
  deleteCategory,
  setCourseOrder,
  restoreFromBin,
  addShortLink,
  editShortLink,
  deleteShortLink,
];
