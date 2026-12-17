import { productName } from "../routing/routeDescriptors";
import { EditorCard } from "./EditorCard";

/**
 * What the editor's panel shows when its sign-in to the site has ended. No
 * sign-in form here: inside the editor's frame a cookie it set would not
 * stay, so the learner signs in again from the extension.
 */
export function EditorSignedOutPage() {
  return (
    <EditorCard
      title="You are signed out"
      note={`You are signed out of ${productName} in the editor. Please sign in again from the VeoLMS panel in VS Code.`}
    />
  );
}
