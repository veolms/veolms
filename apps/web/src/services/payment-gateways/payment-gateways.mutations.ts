import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { PaymentGatewaySettings } from "@veolms/contracts";
import type { ApiError } from "../../lib/api-error";
import { paymentGatewayKeys } from "./payment-gateways.keys";
import { paymentGatewaysService } from "./payment-gateways.service";

/** Every change answers with the new settings: show them at once. */
function useSettingsMutation<T>(
  mutationFn: (payload: T) => Promise<PaymentGatewaySettings>,
) {
  const queryClient = useQueryClient();
  return useMutation<PaymentGatewaySettings, ApiError, T>({
    mutationFn,
    onSuccess: (data) =>
      queryClient.setQueryData(paymentGatewayKeys.settings(), data),
  });
}

export const useConnectPayGlocal = () =>
  useSettingsMutation(paymentGatewaysService.connectPayGlocal);

export const useDisconnectPayGlocal = () =>
  useSettingsMutation((_: void) =>
    paymentGatewaysService.disconnectPayGlocal(),
  );

export const useSavePaymentRouting = () =>
  useSettingsMutation(paymentGatewaysService.saveRouting);

export const useCheckPayGlocal = () =>
  useMutation({ mutationFn: paymentGatewaysService.checkPayGlocal });
