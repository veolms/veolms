import { Suspense } from "react";
import { lazyPart, PartNotLoadedDialog } from "../lib/lazy-part";
import { closeProfilePreview, useProfilePreview } from "./profilePreviewStore";

// The preview's code and the profile styles load with the first one opened.
const ProfilePreviewPanel = lazyPart<{
  username: string;
  anchor: HTMLElement | null;
}>(
  () =>
    import("./ProfilePreviewPanel").then(
      (module) => module.ProfilePreviewPanel,
    ),
  () => <PartNotLoadedDialog onClose={closeProfilePreview} />,
);

/** Shows the profile preview a name or picture opened. Mounted once. */
export function ProfilePreviewHost() {
  const preview = useProfilePreview();
  if (!preview) return null;
  return (
    <Suspense fallback={null}>
      <ProfilePreviewPanel
        key={preview.username}
        username={preview.username}
        anchor={preview.anchor}
      />
    </Suspense>
  );
}
