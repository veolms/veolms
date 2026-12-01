import {
  checkPaymentGatewayResponseSchema,
  paymentGatewaySettingsSchema,
  type ConnectPayGlocalRequest,
  type PaymentGatewayRouting,
} from "@veolms/contracts";
import { api, getApiBaseUrl } from "../../lib/api-client";

/** The connected gateways and the choice per region (Platform → Payments). */
export const paymentGatewaysService = {
  getSettings: async () =>
    paymentGatewaySettingsSchema.parse(
      await api.get<unknown>("/payments/gateways"),
    ),
  connectPayGlocal: async (
    input: Omit<ConnectPayGlocalRequest, "apiBaseUrl">,
  ) =>
    paymentGatewaySettingsSchema.parse(
      await api.put<unknown>("/payments/gateways/payglocal", {
        ...input,
        // Where PayGlocal sends buyers back to: the API, as this page
        // reaches it.
        apiBaseUrl: new URL(getApiBaseUrl(), window.location.origin).toString(),
      } satisfies ConnectPayGlocalRequest),
    ),
  checkPayGlocal: async () =>
    checkPaymentGatewayResponseSchema.parse(
      await api.post<unknown>("/payments/gateways/payglocal/check", {}),
    ),
  disconnectPayGlocal: async () =>
    paymentGatewaySettingsSchema.parse(
      await api.delete<unknown>("/payments/gateways/payglocal"),
    ),
  saveRouting: async (routing: PaymentGatewayRouting) =>
    paymentGatewaySettingsSchema.parse(
      await api.put<unknown>("/payments/gateway-routing", routing),
    ),
};
