import type { Route } from "./+types/result";
import { getRouteMeta } from "../../routing/routeDescriptors";
import { PaymentResultPage } from "../../payment-result/PaymentResultPage";

export function meta({ location, matches, params }: Route.MetaArgs) {
  return Object.entries(
    getRouteMeta(matches.at(-1)?.id, params, location.pathname),
  ).map(([name, content]) =>
    name === "title" ? { title: content } : { name, content },
  );
}

export default function PaymentResultRoute({ params }: Route.ComponentProps) {
  return <PaymentResultPage orderId={params.orderId} />;
}
