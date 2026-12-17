import { EditorConnectPage } from "../../editor/EditorConnectPage";
import { productName } from "../../routing/routeDescriptors";

export function meta() {
  return [
    { title: `Connect VS Code · ${productName}` },
    { name: "robots", content: "noindex" },
  ];
}

export default function EditorConnectRoute() {
  return <EditorConnectPage />;
}
