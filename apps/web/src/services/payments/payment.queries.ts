import { useQuery } from "@tanstack/react-query";
import { paymentKeys } from "./payment.keys";
import { paymentService } from "./payment.service";

/**
 * The EMI plans for an amount in paise. Only an offer beside the price: a
 * failure shows nothing and is not retried.
 */
export const useEmiPlans = (amount: number | null, currency: string) =>
  useQuery({
    queryKey: paymentKeys.emiPlans(amount ?? 0, currency),
    queryFn: () =>
      paymentService.emiPlans({ amount: amount as number, currency }),
    enabled: amount !== null,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
