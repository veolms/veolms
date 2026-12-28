import { academyName } from "../../store/academyBrand";
import { EditorFramePage } from "../../editor/EditorFramePage";

export function meta() {
  return [{ title: academyName() }, { name: "robots", content: "noindex" }];
}

export default function EditorFrameRoute() {
  return <EditorFramePage />;
}
