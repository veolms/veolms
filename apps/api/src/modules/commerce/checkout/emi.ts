import type {
  EmiPlan,
  EmiPlansQuery,
  EmiPlansResponse,
  GatewayEmiBank,
  PaymentGateway,
} from "@veolms/contracts";

/**
 * A month's instalment in paise on a reducing balance:
 * P × R × (1+R)^N / ((1+R)^N − 1), R the monthly rate. Rounded up to a whole
 * paisa, so the instalments never add up to less than the price.
 */
export function emiInstalment(
  principal: number,
  annualRate: number,
  months: number,
): number {
  const rate = annualRate / 12 / 100;
  const exact =
    rate === 0
      ? principal / months
      : (principal * rate * (1 + rate) ** months) / ((1 + rate) ** months - 1);
  // The small subtraction keeps floating point noise from adding a paisa.
  return Math.ceil(exact - 1e-6);
}

/** The plans open to `amount` paise, with what each costs. */
export function emiPlansFor(
  banks: GatewayEmiBank[],
  amount: number,
): EmiPlansResponse["banks"] {
  return banks
    .flatMap((bank) => {
      const plans: EmiPlan[] = bank.plans
        .filter((plan) => amount >= plan.minAmount)
        .map(({ months, annualRate, fee }) => {
          const monthlyInstalment = emiInstalment(amount, annualRate, months);
          const totalPayable = monthlyInstalment * months;
          return {
            months,
            annualRate,
            monthlyInstalment,
            totalInterest: totalPayable - amount,
            totalPayable,
            processingFee:
              fee?.fixed ??
              (fee?.percentage === undefined
                ? null
                : Math.round((amount * fee.percentage) / 100)),
          };
        });
      return plans.length
        ? [{ code: bank.code, name: bank.name, type: bank.type, plans }]
        : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The EMI plans to show for an amount. Rupees only, through a gateway that
 * has EMI. A gateway that does not answer means no plans, never an error:
 * the normal purchase must not notice.
 */
export async function listEmiPlans(
  gateway: PaymentGateway,
  { amount, currency }: EmiPlansQuery,
  onError: (error: unknown) => void,
): Promise<EmiPlansResponse> {
  if (currency.toUpperCase() !== "INR" || !gateway.listEmiPlans) {
    return { banks: [] };
  }
  try {
    return { banks: emiPlansFor(await gateway.listEmiPlans(), amount) };
  } catch (error) {
    onError(error);
    return { banks: [] };
  }
}
