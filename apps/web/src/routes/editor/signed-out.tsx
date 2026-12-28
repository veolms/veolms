import { academyName } from "../../store/academyBrand";
import { EditorSignedOutPage } from "../../editor/EditorSignedOutPage";

export function meta() {
  return [
    { title: `Signed out · ${academyName()}` },
    { name: "robots", content: "noindex" },
  ];
}

export default function EditorSignedOutRoute() {
  return <EditorSignedOutPage />;
}
