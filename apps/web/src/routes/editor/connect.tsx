import { EditorConnectPage } from "../../editor/EditorConnectPage";
import { EDITORS, editorFor } from "../../editor/editorLink";
import { productName } from "../../routing/routeDescriptors";
import type { Route } from "./+types/connect";

export function meta({ location }: Route.MetaArgs) {
  const app = new URLSearchParams(location.search).get("app");
  return [
    {
      title: `Connect ${editorFor(app)?.name ?? EDITORS.map(({ name }) => name).join(" or ")} · ${productName}`,
    },
    { name: "robots", content: "noindex" },
  ];
}

export default function EditorConnectRoute() {
  return <EditorConnectPage />;
}
