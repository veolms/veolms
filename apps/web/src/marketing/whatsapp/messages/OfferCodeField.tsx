import type { CouponListItem } from "@veolms/contracts";
import { useState } from "react";

import { formatCouponDiscount } from "../../../coupons/couponHelpers";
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
}: {
  value: string;
  max: number;
  required: boolean;
  onChange: (code: string) => void;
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
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="min-w-0">
        <FieldLabel
          htmlFor="whatsapp-offer-code"
          hint={required ? undefined : "Optional"}
        >
          Offer code
        </FieldLabel>
        <div className={`${fieldClass} flex w-full items-center`}>
          <ThemedSelect
            id="whatsapp-offer-code"
            value={typing ? TYPE_ONE : value}
            onValueChange={(next) => {
              setChosen(next === TYPE_ONE);
              onChange(next === TYPE_ONE ? "" : next);
            }}
            options={[
              ["", required ? "Choose a code" : "No code"],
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
            ariaLabel="Offer code"
            triggerClassName={selectTriggerClass}
          />
        </div>
      </div>
      {typing ? (
        <div className="min-w-0">
          <FieldLabel
            htmlFor="whatsapp-offer-code-typed"
            hint={`${value.length}/${max}`}
          >
            Code
          </FieldLabel>
          <input
            id="whatsapp-offer-code-typed"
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
