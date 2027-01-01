import { TagIcon as Tag } from "@phosphor-icons/react/Tag";
import { useCapabilities } from "../../../services/authorization";
import { useLinkedCourses } from "../../../services/courses";
import { useCourseQuizPricing } from "../../../services/quizzes";
import { CourseCardPricing } from "../../CourseCardActionParts";
import { CourseThumbnailPlaceholder } from "../../CourseThumbnailPlaceholder";
import { formatPriceWithCurrency } from "../../overview/coursePriceFormat";
import {
  dollarsToCents,
  type PricingFormState,
} from "../../course-editor/pricingState";
import { cardPricing } from "./CourseCardPanel";

/** The Pricing part's right panel: its name and tile. */
export const BUYER_PRICE_PANEL = {
  title: "What buyers see",
  tile: { colour: "green", icon: Tag },
} as const;

/** A price as the list shows it, or what stands in for one. */
function priceWords(form: PricingFormState): string {
  if (form.linkedOnly) return "Not for sale on its own";
  const sell = form.sellingPrice.trim();
  if (!sell) return "No price yet";
  const amount = Number(sell);
  if (amount === 0) return "Free";
  return formatPriceWithCurrency(amount, form.currency || "INR");
}

/** What buyers outside India pay, from the form. */
function internationalWords(form: PricingFormState): string {
  if (form.linkedOnly) return "Not for sale";
  const cents = dollarsToCents(form.internationalSellingPrice);
  if (cents !== null) return formatPriceWithCurrency(cents / 100, "USD");
  return form.internationalAuto
    ? "Worked out after saving"
    : `Same price in ${form.currency || "INR"}`;
}

/** The facts under the card, each a name and its value. */
function FactRows({ rows }: { rows: { name: string; value: string }[] }) {
  return (
    <dl className="le-card m-0 rounded-xl bg-(--surface) px-3.5 py-1">
      {rows.map(({ name, value }) => (
        <div
          key={name}
          className="flex items-center justify-between gap-3 border-t border-[color-mix(in_srgb,var(--text)_9%,transparent)] py-2 text-[calc(0.8125rem*var(--le-scale,1))] first:border-t-0"
        >
          <dt className="text-(--le-text-2)">{name}</dt>
          <dd className="m-0 text-right font-semibold text-(--text)">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The Pricing part's right panel (spec §9): the course card with the price
 * as buyers will see it, worked out from the form as it is typed, and under
 * it what is saved now. "Not saved yet" while the two differ.
 */
export function BuyerPricePanel({
  courseId,
  title,
  thumbnail,
  pricing,
  saved,
  unsaved,
  isPublished,
  readsSellRows = true,
}: {
  courseId: string | null;
  title: string;
  thumbnail: string | null;
  /** The form as it is now. */
  pricing: PricingFormState;
  /** What the server has. */
  saved: PricingFormState;
  /** The form differs from what is saved. */
  unsaved: boolean;
  isPublished: boolean;
  /** The person may change the price: only then are linked courses read. */
  readsSellRows?: boolean;
}) {
  const readsQuizPricing = useCapabilities().can("quiz.settings.update");
  const quizPricing = useCourseQuizPricing(readsQuizPricing ? courseId : null);
  const linked = useLinkedCourses(courseId, { enabled: readsSellRows });
  const listPricing = cardPricing(pricing);
  const linkedCount = linked.data?.items.length ?? 0;
  const quiz = quizPricing.data;
  const rows = [
    {
      name: isPublished ? "Live now" : "Saved price",
      value: priceWords(saved),
    },
    { name: "Outside India", value: internationalWords(pricing) },
    ...(readsQuizPricing && quiz
      ? [
          {
            name: "Course quizzes",
            value:
              quiz.pricingType === "paid"
                ? `${formatPriceWithCurrency(
                    quiz.salePrice && quiz.salePrice > 0
                      ? quiz.salePrice
                      : quiz.price,
                    pricing.currency || "INR",
                  )} quiz pass`
                : "Included",
          },
        ]
      : []),
    ...(linkedCount > 0
      ? [
          {
            name: "Comes with",
            value: `${linkedCount} more ${linkedCount === 1 ? "course" : "courses"}`,
          },
        ]
      : []),
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <p className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-3)">
          {unsaved ? "After you save" : "In the course list"}
        </p>
        {unsaved ? (
          <span className="rounded-md bg-[color-mix(in_srgb,var(--status-changes)_16%,transparent)] px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-(--status-changes)">
            Not saved yet
          </span>
        ) : null}
      </div>
      <div className="le-card overflow-hidden rounded-xl bg-(--surface)">
        <div className="aspect-video w-full overflow-hidden bg-(--le-field)">
          {thumbnail ? (
            <img
              src={thumbnail}
              alt=""
              className="block h-full w-full object-cover"
            />
          ) : (
            <CourseThumbnailPlaceholder />
          )}
        </div>
        <div className="flex flex-col gap-2 px-3.5 pt-3 pb-3.5">
          <p className="m-0 text-[calc(0.9375rem*var(--le-scale,1))] leading-snug font-bold break-words text-(--text)">
            {title.trim() || "Course Title"}
          </p>
          {listPricing ? (
            <CourseCardPricing pricing={listPricing} studentHome={false} />
          ) : (
            <p className="m-0 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-3)">
              {priceWords(pricing)}
            </p>
          )}
        </div>
      </div>
      <FactRows rows={rows} />
    </div>
  );
}
