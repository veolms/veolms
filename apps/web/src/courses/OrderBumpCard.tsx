import { useMemo, useState } from "react";
import type {
  OrderBumpOfferView,
  OrderBumpParentType,
} from "@veolms/contracts";
import { formatMoney } from "@veolms/contracts/commerce/money";
import { Button } from "../components/Button";
import { getApiError, type ApiError } from "../lib/api-error";
import { ThemedSelect, type ThemedSelectOption } from "../ThemedSelect";
import { useCapabilities } from "../services/authorization";
import { useManagedBundles } from "../services/bundles";
import { useMyCourses } from "../services/courses";
import {
  useOrderBump,
  useOrderBumpTransition,
  useSaveOrderBumpDraft,
} from "../services/orderBumps";
import { OrderBumpImageField } from "./OrderBumpImageField";
import {
  DESCRIPTION_MAX,
  HEADLINE_MAX,
  type OrderBumpFormState,
  formErrors,
  fromView,
  isoToLocalInput,
  localInputToIso,
  statsLine,
  toDraftInput,
} from "./orderBumpForm";

const fieldClasses =
  "w-full rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] px-3.5 py-2.5 text-[0.9rem] font-semibold text-(--text) outline-none transition-[border-color] duration-150 focus:border-(--accent) disabled:opacity-60";
const labelClasses = "text-[0.84rem] font-semibold text-(--text-secondary)";
const selectTriggerClasses =
  "!w-full !h-11 !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !rounded-[10px] !px-3.5 !py-0 !text-(--text) !bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] !text-[0.88rem] !font-medium disabled:!opacity-60 disabled:!cursor-not-allowed";

const WARNINGS: Record<OrderBumpOfferView["warnings"][number], string> = {
  bump_unavailable:
    "The add-on is not on sale right now, so it is not shown at checkout.",
  price_not_below_normal:
    "The add-on's price is not below its normal price, so it offers no saving.",
  currency_mismatch:
    "The add-on is priced in another currency than the offer, so buyers may not see it.",
  overlap:
    "The add-on shares a course with this one, so it is not shown at checkout.",
};

const ISSUE_FIELDS: Record<string, keyof OrderBumpFormState> = {
  bumpId: "bumpId",
  bumpType: "bumpId",
  headline: "headline",
  description: "description",
  imageMediaId: "imageMediaId",
  price: "price",
  currency: "price",
  intlPrice: "intlPrice",
  intlCurrency: "intlPrice",
  startsAt: "startsAt",
  endsAt: "endsAt",
};

/** Field messages from an ORDER_BUMP_INVALID answer, by form field. */
function serverFieldErrors(error: ApiError) {
  const issues =
    (
      error.details as {
        error?: { issues?: { path: string; message: string }[] };
      } | null
    )?.error?.issues ?? [];
  const fields: Partial<Record<keyof OrderBumpFormState, string>> = {};
  for (const issue of issues) {
    const key = ISSUE_FIELDS[issue.path.replace(/^\//u, "")];
    if (key && !fields[key]) fields[key] = issue.message;
  }
  return fields;
}

const sameForm = (a: OrderBumpFormState, b: OrderBumpFormState) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * The add-on a course or bundle offers on its checkout (order-bump): what,
 * the pitch, the price, when, and how it is doing. Edited as a draft and
 * published as a version; a paused offer stays paused when republished.
 */
export function OrderBumpCard({
  parentType,
  parentId,
  currency = "INR",
  intlCurrency = null,
}: {
  parentType: OrderBumpParentType;
  parentId: string | null;
  /** The parent's currency, as its editor shows it. */
  currency?: string;
  /** The parent's international price currency; null when it has none. */
  intlCurrency?: string | null;
}) {
  const { can } = useCapabilities();
  const canRead = can("order_bump.read");
  const canManage = can("order_bump.manage");
  const offerQuery = useOrderBump(parentType, parentId, { enabled: canRead });
  const coursesQuery = useMyCourses({ enabled: canRead && Boolean(parentId) });
  const bundlesQuery = useManagedBundles({
    enabled: canRead && Boolean(parentId),
  });
  const save = useSaveOrderBumpDraft(parentType, parentId ?? "");
  const transition = useOrderBumpTransition(parentType, parentId ?? "");

  const [edited, setEdited] = useState<OrderBumpFormState | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [problem, setProblem] = useState<ApiError | null>(null);

  const view = offerQuery.data ?? null;
  const saved = useMemo(() => fromView(view), [view]);
  const form = edited ?? saved;
  const dirty = edited !== null && !sameForm(edited, saved);
  const change = (patch: Partial<OrderBumpFormState>) =>
    setEdited({ ...form, ...patch });

  const options = useMemo(() => {
    const courses = (coursesQuery.data?.courses ?? [])
      .filter((course) => !(parentType === "course" && course.id === parentId))
      .map(
        (course) =>
          [
            `course:${course.id}`,
            course.title,
            { subtitle: "Course" },
          ] as const,
      );
    const bundles = (bundlesQuery.data ?? [])
      .filter(
        (bundle) =>
          bundle.status !== "archived" &&
          !(parentType === "bundle" && bundle.id === parentId),
      )
      .map(
        (bundle) =>
          [
            `bundle:${bundle.id}`,
            bundle.title,
            { subtitle: "Bundle" },
          ] as const,
      );
    return [
      ["", "Choose what to offer"] as const,
      ...courses,
      ...bundles,
    ] as readonly ThemedSelectOption[];
  }, [coursesQuery.data, bundlesQuery.data, parentType, parentId]);

  if (!canRead) return null;

  const disabled = !canManage || save.isPending || transition.isPending;
  const localErrors = showErrors ? formErrors(form) : {};
  const serverErrors =
    problem?.code === "ORDER_BUMP_INVALID" ? serverFieldErrors(problem) : {};
  const errors = { ...serverErrors, ...localErrors };
  const featureOff =
    offerQuery.error?.code === "FEATURE_DISABLED" ||
    problem?.code === "FEATURE_DISABLED";
  const conflict = problem?.status === 409 || problem?.code === "CONFLICT";

  function reload() {
    setEdited(null);
    setProblem(null);
    void offerQuery.refetch();
  }

  async function saveDraft(): Promise<OrderBumpOfferView | null> {
    setShowErrors(true);
    setProblem(null);
    if (Object.keys(formErrors(form)).length > 0) return null;
    try {
      const next = await save.mutateAsync(
        toDraftInput(form, currency, intlCurrency),
      );
      setEdited(null);
      setShowErrors(false);
      return next;
    } catch (error) {
      setProblem(getApiError(error));
      return null;
    }
  }

  async function run(action: "publish" | "pause" | "resume") {
    if (!view) return;
    setProblem(null);
    try {
      await transition.mutateAsync({ offerId: view.id, action });
    } catch (error) {
      setProblem(getApiError(error));
    }
  }

  const pick = form.bumpId ? `${form.bumpType}:${form.bumpId}` : "";
  const message = (key: keyof OrderBumpFormState) =>
    errors[key] ? (
      <p className="m-0 text-[0.78rem] text-red-400">{errors[key]}</p>
    ) : null;

  return (
    <div className="flex flex-col border border-[color-mix(in_srgb,var(--text)_8%,transparent)] rounded-[14px] p-5 pb-6 bg-(--surface) shadow-(--card-shadow)">
      <div className="mb-4.5">
        <h3 className="m-0 mb-1 flex items-center gap-2 text-(--text) text-[1.05rem] font-bold">
          Order bump
          {view ? (
            <span className="rounded-full bg-(--accent)/10 px-2 py-0.5 text-[0.7rem] font-semibold capitalize text-(--accent)">
              {view.status}
            </span>
          ) : null}
        </h3>
        <p className="m-0 text-(--muted) text-[0.83rem]">
          Offer one more course or bundle as a one-click add-on at checkout.
        </p>
      </div>

      {!parentId ? (
        <div className="rounded-xl border border-dashed border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_30%,var(--surface))] p-5 text-center text-xs text-(--muted)">
          Save {parentType === "course" ? "course basics" : "the bundle"} first
          to add an order bump.
        </div>
      ) : featureOff ? (
        <p className="m-0 text-sm text-(--muted)">
          Order bumps are turned off for this academy.
        </p>
      ) : offerQuery.isError ? (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-sm text-red-400">
            Unable to load the order bump. {offerQuery.error.message}
          </p>
          <Button type="button" onClick={reload} className="w-fit">
            Retry
          </Button>
        </div>
      ) : offerQuery.isPending ? (
        <p className="m-0 text-sm text-(--muted)">Loading…</p>
      ) : (
        <div className="flex flex-col gap-4">
          {view ? (
            <p className="m-0 text-[0.85rem] font-semibold text-(--text-secondary)">
              {statsLine(view.stats, formatMoney)}
            </p>
          ) : null}
          {view?.warnings.map((warning) => (
            <p
              key={warning}
              className="m-0 rounded-lg bg-amber-500/10 px-3 py-2 text-[0.8rem] text-amber-500"
            >
              {WARNINGS[warning]}
            </p>
          ))}

          <div className="flex flex-col gap-1.5">
            <span className={labelClasses}>Add-on</span>
            <ThemedSelect
              value={pick}
              onValueChange={(value) => {
                const [type, id] = value.split(":");
                change({
                  bumpType: type === "bundle" ? "bundle" : "course",
                  bumpId: id ?? "",
                });
              }}
              options={options}
              disabled={disabled}
              ariaLabel="Add-on"
              searchable
              searchPlaceholder="Search courses and bundles..."
              triggerClassName={selectTriggerClasses}
            />
            {message("bumpId")}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="bump-headline" className={labelClasses}>
              Headline
            </label>
            <input
              id="bump-headline"
              className={fieldClasses}
              value={form.headline}
              maxLength={HEADLINE_MAX + 20}
              disabled={disabled}
              placeholder="Add the workbook for ₹499"
              onChange={(event) => change({ headline: event.target.value })}
            />
            {message("headline")}
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="bump-description" className={labelClasses}>
              Description (optional)
            </label>
            <textarea
              id="bump-description"
              className={`${fieldClasses} min-h-20 resize-y`}
              value={form.description}
              maxLength={DESCRIPTION_MAX + 50}
              disabled={disabled}
              onChange={(event) => change({ description: event.target.value })}
            />
            {message("description")}
          </div>

          <OrderBumpImageField
            imageUrl={form.imageUrl}
            disabled={disabled}
            onChange={(image) =>
              change({
                imageMediaId: image?.mediaId ?? null,
                imageUrl: image?.url ?? null,
              })
            }
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="bump-price" className={labelClasses}>
                Bump price ({currency})
              </label>
              <input
                id="bump-price"
                className={fieldClasses}
                inputMode="numeric"
                value={form.price}
                disabled={disabled}
                onChange={(event) => change({ price: event.target.value })}
              />
              {message("price")}
            </div>
            {intlCurrency ? (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="bump-intl-price" className={labelClasses}>
                  International price ({intlCurrency}, optional)
                </label>
                <input
                  id="bump-intl-price"
                  className={fieldClasses}
                  inputMode="numeric"
                  value={form.intlPrice}
                  disabled={disabled}
                  onChange={(event) =>
                    change({ intlPrice: event.target.value })
                  }
                />
                {message("intlPrice")}
              </div>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="bump-starts" className={labelClasses}>
                Starts (optional)
              </label>
              <input
                id="bump-starts"
                type="datetime-local"
                className={fieldClasses}
                value={form.startsAt ? isoToLocalInput(form.startsAt) : ""}
                disabled={disabled}
                onChange={(event) =>
                  change({ startsAt: localInputToIso(event.target.value) })
                }
              />
              {message("startsAt")}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="bump-ends" className={labelClasses}>
                Ends (optional)
              </label>
              <input
                id="bump-ends"
                type="datetime-local"
                className={fieldClasses}
                value={form.endsAt ? isoToLocalInput(form.endsAt) : ""}
                disabled={disabled}
                onChange={(event) =>
                  change({ endsAt: localInputToIso(event.target.value) })
                }
              />
              {message("endsAt")}
            </div>
          </div>

          {problem && !featureOff ? (
            <div className="flex items-center gap-3 text-[0.82rem] text-red-400">
              <span>
                {conflict
                  ? "Someone else changed this offer. Reload to see their changes."
                  : problem.code === "ORDER_BUMP_INVALID"
                    ? "Fix the highlighted fields."
                    : problem.message}
              </span>
              {conflict || problem.code === "ORDER_BUMP_NOT_FOUND" ? (
                <Button type="button" variant="quiet" onClick={reload}>
                  Reload
                </Button>
              ) : null}
            </div>
          ) : null}

          {canManage ? (
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                variant={view?.draft ? "quiet" : "primary"}
                disabled={disabled || (!dirty && view !== null)}
                onClick={() => void saveDraft()}
              >
                {save.isPending ? "Saving…" : "Save draft"}
              </Button>
              {view?.draft ? (
                <Button
                  type="button"
                  disabled={disabled || dirty}
                  onClick={() => void run("publish")}
                >
                  Publish
                </Button>
              ) : null}
              {view?.status === "published" ? (
                <Button
                  type="button"
                  variant="quiet"
                  disabled={disabled}
                  onClick={() => void run("pause")}
                >
                  Pause
                </Button>
              ) : null}
              {view?.status === "paused" ? (
                <Button
                  type="button"
                  variant="quiet"
                  disabled={disabled}
                  onClick={() => void run("resume")}
                >
                  Resume
                </Button>
              ) : null}
              {dirty && view?.draft ? (
                <span className="text-[0.78rem] text-(--muted)">
                  Save the draft before publishing.
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
