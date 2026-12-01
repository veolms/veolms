export const paymentGatewayKeys = {
  all: ["payment-gateways"] as const,
  settings: () => [...paymentGatewayKeys.all, "settings"] as const,
};
