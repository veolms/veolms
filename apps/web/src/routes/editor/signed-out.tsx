import { EditorSignedOutPage } from "../../editor/EditorSignedOutPage";
import { productName } from "../../routing/routeDescriptors";

export function meta() {
  return [
    { title: `Signed out · ${productName}` },
    { name: "robots", content: "noindex" },
  ];
}

export default function EditorSignedOutRoute() {
  return <EditorSignedOutPage />;
}
