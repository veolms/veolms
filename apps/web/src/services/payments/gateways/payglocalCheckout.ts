import type {
  GatewayCheckoutCallbacks,
  GatewayCheckoutRequest,
  StopGatewayCheckout,
} from "./gatewayCheckout";

/**
 * PayGlocal takes payments on a page of its own: the buyer leaves this one
 * and comes back to /payment/<order>, which asks the server how it ended.
 *
 * A buyer who comes back with the browser's Back button can find this page
 * as they left it, kept by the browser. That is answered as closing a
 * payment window: the server keeps the order if a payment for it may still
 * arrive.
 */
export async function openPayGlocalCheckout(
  { gateway }: GatewayCheckoutRequest,
  callbacks: GatewayCheckoutCallbacks,
): Promise<StopGatewayCheckout> {
  const address = gateway.checkoutUrl;
  if (!address || !/^https:\/\//u.test(address)) {
    throw new Error("Payment checkout is unavailable.");
  }

  const onPageShow = (event: PageTransitionEvent) => {
    if (!event.persisted) return;
    stop();
    callbacks.onDismissed();
  };
  const stop = () => window.removeEventListener("pageshow", onPageShow);
  window.addEventListener("pageshow", onPageShow);
  window.location.assign(address);
  return stop;
}
