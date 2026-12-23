import { DEFAULT_MARKETING_PERIOD } from "@veolms/contracts";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";

/**
 * "Follow up" on the leads opens the campaigns with `?leads=30`: a new one
 * starts for the leads of those days. The address is cleaned first, so Back
 * and a reload don't ask again.
 */
export function useFollowUp() {
  const [params, setParams] = useSearchParams();
  const asked = params.get("leads");
  const [days, setDays] = useState<number | null>(null);
  useEffect(() => {
    if (!asked) return;
    setDays(Number(asked) || DEFAULT_MARKETING_PERIOD);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("leads");
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  }, [asked, setParams]);
  return { days: asked ? null : days, clear: () => setDays(null) };
}
