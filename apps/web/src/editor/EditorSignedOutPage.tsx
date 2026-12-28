import { useBrand } from "../store/academyBrand";
import { EditorCard } from "./EditorCard";
import { editorExtensionFor } from "./editorLink";

/**
 * What the editor's panel shows when its sign-in to the site has ended. No
 * sign-in form here: inside the editor's frame a cookie it set would not
 * stay, so the learner signs in again from the extension.
 */
export function EditorSignedOutPage() {
  const { name: academy } = useBrand();
  const extensionName = editorExtensionFor(window.location.origin).name;
  return (
    <EditorCard
      title="You are signed out"
      note={`You are signed out of ${academy} in the editor. Please sign in again from the ${extensionName} panel in your editor.`}
    />
  );
}
