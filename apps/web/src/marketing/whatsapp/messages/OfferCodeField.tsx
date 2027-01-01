import type { CouponListItem } from "@veolms/contracts";
import { useState } from "react";

import { formatCouponDiscount } from "../../../coupons/couponHelpers";
import { cn } from "../../../lib/utils";
import { useCouponsList } from "../../../services/coupons";
import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { FieldLabel } from "../../marketingUi";
import { useCouponCheck } from "../../useCouponCheck";

/** No code is written like this: they are in capitals. */
const TYPE_ONE = "#type";

const usable = (coupon: CouponListItem, max: number) =>
  coupon.isActive &&
  coupon.code.length <= max &&
  new Date(coupon.expiresAt).getTime() > Date.now();

/** One of the academy's coupons, or a code typed by hand. */
export function OfferCodeField({
  value,
  max,
  required,
  onChange,
  id = "whatsapp-offer-code",
  label = "Offer code",
  noneLabel = "No code",
  className = "sm:grid-cols-2",
}: {
  value: string;
  max: number;
  required: boolean;
  onChange: (code: string) => void;
  id?: string;
  label?: string;
  /** The choice of no code, when one isn't required. */
  noneLabel?: string;
  /** The columns of the choice and the typed code. */
  className?: string;
}) {
  const list = useCouponsList({ limit: 100 });
  const coupons = (list.data?.pages.flatMap((page) => page.items) ?? []).filter(
    (coupon) => usable(coupon, max),
  );
  const listed = coupons.some((coupon) => coupon.code === value);
  const problem = useCouponCheck()(value);
  const [chosen, setChosen] = useState(false);
  const typing = chosen || (value !== "" && !listed && list.isSuccess);
  return (
    <div className={cn("grid min-w-0 gap-3", className)}>
      <div className="min-w-0">
        <FieldLabel htmlFor={id} hint={required ? undefined : "Optional"}>
          {label}
        </FieldLabel>
        <div className={`${fieldClass} flex w-full items-center`}>
          <ThemedSelect
            id={id}
            value={typing ? TYPE_ONE : value}
            onValueChange={(next) => {
              setChosen(next === TYPE_ONE);
              onChange(next === TYPE_ONE ? "" : next);
            }}
            options={[
              ["", required ? "Choose a code" : noneLabel],
              ...coupons.map(
                (coupon) =>
                  [
                    coupon.code,
                    `${coupon.code} · ${formatCouponDiscount(coupon)}`,
                  ] as const,
              ),
              [TYPE_ONE, "Type a code"],
            ]}
            searchable={coupons.length > 8}
            searchPlaceholder="Search codes"
            ariaLabel={label}
            triggerClassName={selectTriggerClass}
          />
        </div>
      </div>
      {typing ? (
        <div className="min-w-0">
          <FieldLabel htmlFor={`${id}-typed`} hint={`${value.length}/${max}`}>
            Code
          </FieldLabel>
          <input
            id={`${id}-typed`}
            value={value}
            maxLength={max}
            onChange={(event) => onChange(event.target.value)}
            className={`${fieldClass} w-full`}
          />
          {problem ? (
            <p className="mt-1 mb-0 text-[12px] text-amber-500">{problem}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
