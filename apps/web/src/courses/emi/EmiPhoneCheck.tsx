import { lazy, Suspense } from "react";
import type { useCourseUpgradePurchase } from "../../learning/upgrade/useCourseUpgradePurchase";

const PhoneVerificationDialog = lazy(
  () => import("../../auth/PhoneVerificationDialog"),
);

/** Where paying an EMI needs a verified number first: asks, then goes on. */
export function EmiPhoneCheck({
  payment,
}: {
  payment: ReturnType<typeof useCourseUpgradePurchase>;
}) {
  return payment.needsPhone ? (
    <Suspense fallback={null}>
      <PhoneVerificationDialog
        purpose="pay"
        savedPhoneNo={payment.savedPhoneNo}
        onClose={payment.closePhoneCheck}
        onVerified={payment.payAfterPhoneCheck}
      />
    </Suspense>
  ) : null;
}
