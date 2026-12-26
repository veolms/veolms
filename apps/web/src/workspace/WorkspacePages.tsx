import { Suspense } from "react";
import "../styles/features/workspace.css";
import type { CourseRole } from "../courses/catalogue";
import type { NavigateTo } from "../routing/navigation";
import { definePrerenderedBody } from "../routing/prerenderedBodies";

const discussionsWorkspaceBody = definePrerenderedBody(
  () => import("./DiscussionsWorkspace"),
  (module) => module.DiscussionsWorkspace,
);
const DiscussionsWorkspace = discussionsWorkspaceBody.Body;
/**
 * Fetches the Discussions page ahead of a visit. Until it has arrived the
 * page can only show placeholders, heading and filters included; with it,
 * those are there at once and only the list waits for its data.
 */
export const preloadDiscussionsWorkspace = () =>
  discussionsWorkspaceBody.preload().then(() => undefined);

export interface WorkspacePageProps {
  section: string;
  role: CourseRole;
  discussionTab?: string;
  onNavigatePage: NavigateTo;
  setNotice?: (message: string) => void;
  /** See `DiscussionsWorkspace`. */
  sessionPending?: boolean;
}

interface WorkspaceHeaderProps {
  title: string;
  description: string;
}

function WorkspaceHeader({ title, description }: WorkspaceHeaderProps) {
  return (
    <header className="workspace-page__header">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
    </header>
  );
}

export function WorkspacePage({
  section,
  role,
  discussionTab,
  onNavigatePage,
  setNotice,
  sessionPending,
}: WorkspacePageProps) {
  if (section === "Discussions") {
    return (
      // Nothing stands in while the page's code arrives. Placeholders for
      // the list alone used to, at the top of the page where the heading
      // goes, and then jumped down under the heading, tabs and filters when
      // those came. The page shows its own placeholders, in the list.
      <Suspense fallback={null}>
        <DiscussionsWorkspace
          role={role}
          tab={discussionTab}
          onNavigatePage={onNavigatePage}
          setNotice={setNotice}
          sessionPending={sessionPending}
        />
      </Suspense>
    );
  }

  return (
    <div className="workspace-page">
      <WorkspaceHeader
        title="Workspace"
        description="Choose a section from the navigation to continue."
      />
    </div>
  );
}
