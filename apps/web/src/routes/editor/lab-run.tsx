import { LabRunPage } from "../../editor/lab-run/LabRunPage";
import { productName } from "../../routing/routeDescriptors";

export function meta() {
  return [
    { title: `Lab · ${productName}` },
    { name: "robots", content: "noindex" },
  ];
}

export default function EditorLabRunRoute() {
  return <LabRunPage />;
}
