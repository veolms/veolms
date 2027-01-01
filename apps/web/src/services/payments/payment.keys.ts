export const paymentKeys = {
  all: ["payments"] as const,
  emiPlans: (amount: number, currency: string) =>
    [...paymentKeys.all, "emi-plans", currency, amount] as const,
};
