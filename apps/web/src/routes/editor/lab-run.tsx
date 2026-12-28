import { academyName } from "../../store/academyBrand";
import { LabRunPage } from "../../editor/lab-run/LabRunPage";

export function meta() {
  return [
    { title: `Lab · ${academyName()}` },
    { name: "robots", content: "noindex" },
  ];
}

export default function EditorLabRunRoute() {
  return <LabRunPage />;
}
