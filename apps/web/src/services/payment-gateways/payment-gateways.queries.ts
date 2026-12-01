import { useQuery } from "@tanstack/react-query";
import { paymentGatewayKeys } from "./payment-gateways.keys";
import { paymentGatewaysService } from "./payment-gateways.service";

export function usePaymentGatewaySettings() {
  return useQuery({
    queryKey: paymentGatewayKeys.settings(),
    queryFn: paymentGatewaysService.getSettings,
    staleTime: 30_000,
  });
}
