import { invalidateCache } from "@veolms/api-core";
import type {
  OrderBumpDraftInput,
  OrderBumpOfferView,
  OrderBumpParentType,
  ValidationIssue,
} from "@veolms/contracts";
import type { Database, OrderBumpAuditAction } from "@veolms/database";
import type { Kysely } from "kysely";
import { httpError } from "../../../lib/errors.ts";
import type { AppServices } from "../../../services/index.ts";
import { minimumCardPayment, minorUnitsPerMajor } from "../shared/currency.ts";
import type { Executor } from "../shared/repository.types.ts";
import * as repo from "./order-bump.repository.ts";
import {
  bumpIdOf,
  createOrderBumpViews,
  invalid,
  loadParent,
  loadProduct,
  notFound,
  parentOf,
  type Offer,
} from "./order-bump-views.ts";

export interface OrderBumpServiceOptions {
  database: Kysely<Database>;
  services: Pick<AppServices, "storage">;
}

export function createOrderBumpService(options: OrderBumpServiceOptions) {
  const { database, services } = options;
  const { offerView } = createOrderBumpViews(services);

  /** The rules an offer must meet to be saved or published. */
  async function validate(
    executor: Executor,
    parentType: OrderBumpParentType,
    parentId: string,
    input: {
      bumpType: OrderBumpParentType;
      bumpId: string;
      price: number;
      currency: string;
      intlPrice: number | null;
      intlCurrency: string | null;
      imageMediaId: string | null;
      startsAt: Date | null;
      endsAt: Date | null;
    },
  ): Promise<void> {
    const issues: ValidationIssue[] = [];
    const add = (path: string, message: string) =>
      issues.push({ path: `/${path}`, message });

    const parent = await loadParent(executor, parentType, parentId);
    if (!parent) throw notFound();

    if (input.bumpType === parentType && input.bumpId === parentId) {
      add("bumpId", "The add-on cannot be the product it is offered on.");
    }
    const product = await loadProduct(executor, input.bumpType, input.bumpId);
    if (!product) {
      add("bumpId", "The add-on does not exist.");
    } else if (!issues.length) {
      const overlap = parent.courseIds.some((id) =>
        product.courseIds.includes(id),
      );
      if (overlap) {
        add("bumpId", "The add-on overlaps what the offer is shown on.");
      }
    }

    const currency = input.currency.toUpperCase();
    if (currency !== parent.currency.toUpperCase()) {
      add("currency", `The price must be in ${parent.currency}.`);
    }
    if (input.price < minimumCardPayment(currency)) {
      add("price", "The price is below the smallest card payment.");
    }
    if (input.price % minorUnitsPerMajor(currency) !== 0) {
      add("price", "The price must be a whole amount.");
    }
    if (input.price <= 0) add("price", "The price must be more than zero.");

    if ((input.intlPrice === null) !== (input.intlCurrency === null)) {
      add(
        "intlPrice",
        "Set the international price and its currency together.",
      );
    } else if (input.intlPrice !== null) {
      if (!parent.intlCurrency) {
        add("intlPrice", "The offer's product has no international price.");
      } else if (
        input.intlCurrency?.toUpperCase() !== parent.intlCurrency.toUpperCase()
      ) {
        add("intlCurrency", `The price must be in ${parent.intlCurrency}.`);
      }
      if (input.intlPrice <= 0) {
        add("intlPrice", "The price must be more than zero.");
      }
    }

    if (
      input.startsAt &&
      input.endsAt &&
      input.endsAt.getTime() <= input.startsAt.getTime()
    ) {
      add("endsAt", "The end must be after the start.");
    }
    if (
      input.imageMediaId &&
      !(await repo.findMediaStorageKey(executor, input.imageMediaId))
    ) {
      add("imageMediaId", "The image does not exist.");
    }

    if (issues.length) throw invalid(issues);
  }

  function valuesOf(input: OrderBumpDraftInput): repo.VersionValues {
    return {
      bump_type: input.bumpType,
      bump_course_id: input.bumpType === "course" ? input.bumpId : null,
      bump_bundle_id: input.bumpType === "bundle" ? input.bumpId : null,
      headline: input.headline,
      description: input.description,
      image_media_id: input.imageMediaId,
      price_amount: input.price,
      currency: input.currency.toUpperCase(),
      intl_price_amount: input.intlPrice,
      intl_currency: input.intlCurrency?.toUpperCase() ?? null,
      starts_at: input.startsAt ? new Date(input.startsAt) : null,
      ends_at: input.endsAt ? new Date(input.endsAt) : null,
    };
  }

  const clear = (offer: Offer) => {
    const { type, id } = parentOf(offer);
    invalidateCache([repo.orderBumpTag(type, id)]);
  };

  async function requireOffer(
    executor: Executor,
    offerId: string,
    lock = false,
  ) {
    const offer = await repo.findOfferById(executor, offerId, lock);
    if (!offer) throw notFound();
    return offer;
  }

  return {
    async getByParent(
      parentType: OrderBumpParentType,
      parentId: string,
    ): Promise<OrderBumpOfferView | null> {
      if (!(await loadParent(database, parentType, parentId))) {
        throw notFound();
      }
      const offer = await repo.findLiveOfferByParent(
        database,
        parentType,
        parentId,
      );
      return offer ? await offerView(database, offer) : null;
    },

    async saveDraft(
      parentType: OrderBumpParentType,
      parentId: string,
      input: OrderBumpDraftInput,
      actorUserId: string | null,
    ): Promise<OrderBumpOfferView> {
      const { offer, view } = await database
        .transaction()
        .execute(async (trx) => {
          await validate(trx, parentType, parentId, {
            ...input,
            startsAt: input.startsAt ? new Date(input.startsAt) : null,
            endsAt: input.endsAt ? new Date(input.endsAt) : null,
          });
          // One writer per parent: the first save creates the offer, a
          // concurrent one waits and then edits it.
          await repo.lockParent(trx, parentType, parentId);
          let existing = await repo.findLiveOfferByParent(
            trx,
            parentType,
            parentId,
            true,
          );
          if (!existing) {
            existing = await repo.insertOffer(trx, {
              parentType,
              parentId,
              createdBy: actorUserId,
            });
            await repo.insertAudit(trx, {
              offerId: existing.id,
              versionId: null,
              actorUserId,
              action: "create",
            });
          }
          const version = await repo.upsertDraftVersion(
            trx,
            existing.id,
            valuesOf(input),
          );
          await repo.insertAudit(trx, {
            offerId: existing.id,
            versionId: version.id,
            actorUserId,
            action: "edit",
          });
          return { offer: existing, view: await offerView(trx, existing) };
        });
      clear(offer);
      return view;
    },

    async publish(
      offerId: string,
      actorUserId: string | null,
    ): Promise<OrderBumpOfferView> {
      const offer = await database.transaction().execute(async (trx) => {
        const found = await requireOffer(trx, offerId, true);
        if (found.status === "archived") {
          throw invalid([], "An archived offer cannot be published.");
        }
        const draft = await repo.findDraftVersion(trx, offerId);
        if (!draft) throw invalid([], "There is nothing new to publish.");
        const { type, id } = parentOf(found);
        await validate(trx, type, id, {
          bumpType: draft.bump_type,
          bumpId: bumpIdOf(draft),
          price: draft.price_amount,
          currency: draft.currency,
          intlPrice: draft.intl_price_amount,
          intlCurrency: draft.intl_currency,
          imageMediaId: draft.image_media_id,
          startsAt: draft.starts_at,
          endsAt: draft.ends_at,
        });
        const version = await repo.publishVersion(
          trx,
          draft.id,
          offerId,
          actorUserId,
        );
        await repo.updateOffer(trx, offerId, {
          // A paused offer stays paused: resuming is its own step.
          status: found.status === "paused" ? "paused" : "published",
          current_version_id: version.id,
        });
        await repo.insertAudit(trx, {
          offerId,
          versionId: version.id,
          actorUserId,
          action: "publish",
        });
        return found;
      });
      clear(offer);
      return await offerView(database, await requireOffer(database, offerId));
    },

    async transition(
      offerId: string,
      action: Extract<OrderBumpAuditAction, "pause" | "resume" | "archive">,
      actorUserId: string | null,
    ): Promise<OrderBumpOfferView> {
      const offer = await database.transaction().execute(async (trx) => {
        const found = await requireOffer(trx, offerId, true);
        const allowed =
          action === "pause"
            ? found.status === "published"
            : action === "resume"
              ? found.status === "paused"
              : found.status !== "archived";
        if (!allowed) {
          throw invalid(
            [],
            `A ${found.status} offer cannot be ${action === "archive" ? "archived" : `${action}d`}.`,
          );
        }
        await repo.updateOffer(trx, offerId, {
          status:
            action === "pause"
              ? "paused"
              : action === "resume"
                ? "published"
                : "archived",
        });
        await repo.insertAudit(trx, {
          offerId,
          versionId: found.current_version_id,
          actorUserId,
          action,
        });
        return found;
      });
      clear(offer);
      return await offerView(database, await requireOffer(database, offerId));
    },
  };
}

export type OrderBumpService = ReturnType<typeof createOrderBumpService>;
