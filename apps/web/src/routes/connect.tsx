import { ConsentPage } from "../ai-connections/ConsentPage";
import { productName } from "../routing/routeDescriptors";

export function meta() {
  return [
    { title: `Allow an AI app · ${productName}` },
    { name: "robots", content: "noindex" },
  ];
}

export default function ConnectRoute() {
  return <ConsentPage />;
}
