import type { ServerConfig } from "@veolms/config";
import type { PaymentGateway, PaymentGateways } from "@veolms/contracts";
import { AppError } from "@veolms/api-core";
import type { PaymentGatewayPlugin } from "./gateway-plugin.ts";
import { razorpayGatewayPlugin } from "./razorpay/index.ts";
import { dodoGatewayPlugin } from "./dodo/index.ts";
import { cashfreeGatewayPlugin } from "./cashfree/index.ts";

/** Every gateway this server knows how to use, set up or not. */
export const paymentGatewayPlugins: readonly PaymentGatewayPlugin[] = [
  razorpayGatewayPlugin,
  dodoGatewayPlugin,
  cashfreeGatewayPlugin,
];

/**
 * A country a request can name without naming one: Cloudflare sends XX when
 * it does not know. Tor (T1) is not one of them: it is priced as outside
 * India (pricing-region.ts), so it gets the gateway the "*" rule gives every
 * country outside the listed ones, the one that takes those prices.
 */
const UNKNOWN_COUNTRIES = new Set(["XX"]);

/** What an academy set up itself in Platform → Payments. */
export interface AcademyGatewaysSource {
  /** Makes sure it has been read, and is not out of date. */
  ready(): Promise<void>;
  /** The gateways it connected, those kept only for older payments included. */
  gateways(): readonly PaymentGateway[];
  /**
   * The gateway it chose for buyers from a country, by name; null where it
   * has chosen none and the server's own rule stands.
   */
  providerFor(country: string | null | undefined): string | null;
}

/**
 * Kept on `globalThis`: the API's route files, which set it, can be loaded
 * as another copy of this module than the one its services were made with.
 */
const SOURCE = Symbol.for("veolms.payments.academyGatewaysSource");
const holder = globalThis as {
  [SOURCE]?: AcademyGatewaysSource | null;
};

/** Sets (or with null removes) where the academy's own choice is found. */
export function setAcademyGatewaysSource(
  source: AcademyGatewaysSource | null,
): void {
  holder[SOURCE] = source;
}

/**
 * The server's gateways together with those the academy connected, and its
 * choice of gateway per region over the server's rule. With nothing set up
 * by the academy they are the server's, unchanged.
 */
export function withAcademyGateways(
  configured: PaymentGateways,
): PaymentGateways {
  const own = () => holder[SOURCE]?.gateways() ?? [];
  const get = (provider: string) =>
    own().find((gateway) => gateway.providerName === provider) ??
    configured.get(provider);
  return {
    async ready() {
      await configured.ready?.();
      await holder[SOURCE]?.ready();
    },
    get primary() {
      return configured.primary;
    },
    get all() {
      const connected = own();
      return [
        ...configured.all.filter(
          (gateway) =>
            !connected.some((one) => one.providerName === gateway.providerName),
        ),
        ...connected,
      ];
    },
    get,
    defaultForCountry: (country) => configured.forCountry(country),
    forCountry(country) {
      const provider = holder[SOURCE]?.providerFor(country);
      if (!provider) return configured.forCountry(country);
      const gateway = get(provider);
      if (!gateway) {
        throw new AppError(
          503,
          "PAYMENT_GATEWAY_UNAVAILABLE",
          "Payments are not available right now. Please try again later.",
        );
      }
      return gateway;
    },
  };
}

/**
 * The gateways payments are taken through: those the config turns on, and
 * those the academy connected itself.
 */
export function createPaymentGateways(
  config: ServerConfig,
  plugins: readonly PaymentGatewayPlugin[] = paymentGatewayPlugins,
): PaymentGateways {
  return withAcademyGateways(createConfiguredGateways(config, plugins));
}

/**
 * Sets up every gateway the config turns on, and the rule a new checkout
 * picks one by (PAYMENT_GATEWAY_DEFAULT, PAYMENT_GATEWAY_BY_COUNTRY).
 */
function createConfiguredGateways(
  config: ServerConfig,
  plugins: readonly PaymentGatewayPlugin[],
): PaymentGateways {
  const byProvider = new Map<string, PaymentGateway>();
  for (const plugin of plugins) {
    const gateway = plugin.create(config);
    if (gateway) byProvider.set(plugin.provider, gateway);
  }

  const primary = byProvider.get(config.PAYMENT_GATEWAY_DEFAULT);
  if (!primary) {
    throw new Error(
      `PAYMENT_GATEWAY_DEFAULT is "${config.PAYMENT_GATEWAY_DEFAULT}", which is not a payment gateway that is set up ` +
        `(set up: ${[...byProvider.keys()].join(", ") || "none"}).`,
    );
  }

  const known = new Set(plugins.map((plugin) => plugin.provider as string));
  for (const { provider } of config.PAYMENT_GATEWAY_BY_COUNTRY) {
    if (!known.has(provider)) {
      console.warn(
        `[commerce] PAYMENT_GATEWAY_BY_COUNTRY names "${provider}", which is not a payment gateway; that pair is ignored.`,
      );
    }
  }
  // Pairs whose gateway is not set up are left out, so that a country they
  // name falls through to "*" or the default.
  const rules = config.PAYMENT_GATEWAY_BY_COUNTRY.flatMap(
    ({ country, provider }) => {
      const gateway = byProvider.get(provider);
      return gateway ? [{ country, gateway }] : [];
    },
  );

  return {
    primary,
    all: [primary, ...[...byProvider.values()].filter((g) => g !== primary)],
    get: (provider) => byProvider.get(provider),
    forCountry(country) {
      const code = country?.trim().toUpperCase();
      if (!code || UNKNOWN_COUNTRIES.has(code)) return primary;
      return (
        rules.find((rule) => rule.country === code)?.gateway ??
        rules.find((rule) => rule.country === "*")?.gateway ??
        primary
      );
    },
  };
}
