import { EditorFramePage } from "../../editor/EditorFramePage";
import { productName } from "../../routing/routeDescriptors";

export function meta() {
  return [{ title: productName }, { name: "robots", content: "noindex" }];
}

export default function EditorFrameRoute() {
  return <EditorFramePage />;
}
