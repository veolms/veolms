import { useState } from "react";
import type {
  WorkshopAdminListItem,
  WorkshopAdminTab,
} from "@veolms/contracts";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { VideoConferenceIcon as VideoConference } from "@phosphor-icons/react/VideoConference";
import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { useCurrentUser } from "../services/auth";
import { useCapabilities } from "../services/authorization";
import { useWorkshopsAdminList } from "../services/workshops";
import { useAuthStore } from "../store/auth.store";
import type { NavigateTo } from "../routing/navigation";
import { WorkshopsAccessDenied } from "./WorkshopsAccessDenied";
import { WorkshopsAdminList } from "./WorkshopsAdminList";
import { MeetingDialog } from "./MeetingDialog";
import { PageTopWorkshopStrip } from "../home/learner/LearnerWorkshopStrip";
import { WorkshopsAdminTabs } from "./WorkshopsAdminTabs";
import {
  LIVE_PAGE_CLASS,
  ListCardHeader,
  LiveKindTabs,
  LivePageHeader,
  LiveSearch,
  LiveToolbar,
  type LiveKind,
} from "./LivePageParts";
import { surfaceClass } from "./workshopHelpers";

export const WORKSHOPS_ADMIN_PATH = "/workshops";

/** The editor of one workshop. */
export function workshopEditPath(workshopId: string): string {
  return `/workshops/${workshopId}/edit`;
}

export interface WorkshopsAdminPageProps {
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

export function WorkshopsAdminPage({
  onNavigatePage,
}: WorkshopsAdminPageProps) {
  const { data: authUser, isFetched: authUserFetched } = useCurrentUser();
  const storeUser = useAuthStore((state) => state.user);
  const isAuthReady = Boolean(storeUser) || authUserFetched;
  const user = authUserFetched ? authUser : storeUser;
  const { can } = useCapabilities({ enabled: Boolean(user) });
  const canRead = Boolean(
    user && (can("workshop.read") || can("workshop.manage")),
  );
  const canManage = Boolean(user && can("workshop.manage"));

  const [kind, setKind] = useState<LiveKind>("meetings");
  const [workshopTab, setWorkshopTab] =
    useState<Exclude<WorkshopAdminTab, "meetings">>("upcoming");
  const tab: WorkshopAdminTab = kind === "meetings" ? "meetings" : workshopTab;
  const [search, setSearch] = useState("");
  const list = useWorkshopsAdminList({ tab, search, enabled: canRead });
  // null: closed; "new": a new meeting; otherwise the meeting shown.
  const [meeting, setMeeting] = useState<string | null>(null);

  const openCreate = () => onNavigatePage?.("/workshops/new");
  const openWorkshop = (workshop: WorkshopAdminListItem) =>
    workshop.kind === "meeting"
      ? setMeeting(workshop.id)
      : onNavigatePage?.(workshopEditPath(workshop.id));

  if (!isAuthReady) {
    return (
      <main className="mx-auto w-full max-w-[1320px]">
        <CenteredLoadingSpinner
          label="Loading workshops"
          className="min-h-52 py-24"
        />
      </main>
    );
  }

  if (!canRead) {
    return <WorkshopsAccessDenied onNavigatePage={onNavigatePage} />;
  }

  return (
    <main className={LIVE_PAGE_CLASS} aria-labelledby="workshops-page-title">
      {onNavigatePage ? (
        <PageTopWorkshopStrip onNavigatePage={onNavigatePage} />
      ) : null}
      <LivePageHeader
        id="workshops-page-title"
        title="Live"
        description="Meetings with your team and learners, and the workshops you run. Start one, schedule one, join from here."
        actions={
          canManage ? (
            <>
              <Button
                variant={kind === "meetings" ? "primary" : "quiet"}
                onClick={() => setMeeting("new")}
              >
                <VideoCamera size={16} weight="bold" />
                New meeting
              </Button>
              <Button
                variant={kind === "workshops" ? "primary" : "quiet"}
                onClick={openCreate}
              >
                <Plus size={16} weight="bold" />
                Create workshop
              </Button>
            </>
          ) : undefined
        }
      />

      <LiveToolbar
        tabs={
          <LiveKindTabs
            value={kind}
            onChange={setKind}
            meetings={list.data?.counts.meetings}
            workshops={list.data?.counts.upcoming}
          />
        }
        search={
          <LiveSearch
            value={search}
            onChange={setSearch}
            label={kind === "meetings" ? "Search meetings" : "Search workshops"}
          />
        }
      />

      <section
        className={surfaceClass}
        aria-label={kind === "meetings" ? "Meetings" : "Workshops"}
      >
        <ListCardHeader
          title={kind === "meetings" ? "Meetings" : "Workshops"}
          description={
            kind === "meetings"
              ? "Quick calls: open one now or for later, and share the link."
              : "Scheduled live classes, with sign-ups, reminders and recordings."
          }
        />

        <WorkshopsAdminTabs
          activeTab={tab}
          onTabChange={(next) => {
            if (next !== "meetings") setWorkshopTab(next);
          }}
          counts={list.data?.counts}
          tabIds={
            kind === "meetings"
              ? ["meetings"]
              : ["upcoming", "past", "drafts", "cancelled"]
          }
        />

        {list.isError ? (
          <div className="grid place-items-center p-6 text-center sm:p-12">
            <span className="flex size-10 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500">
              <VideoConference size={22} weight="bold" />
            </span>
            <h3 className="mt-3 text-sm font-semibold">
              Could not load workshops
            </h3>
            <p className="mt-1 max-w-sm text-xs leading-5 text-(--muted)">
              {list.error?.message || "Try again in a moment."}
            </p>
            <div className="mt-4">
              <Button onClick={() => void list.refetch()}>Retry</Button>
            </div>
          </div>
        ) : (
          <WorkshopsAdminList
            items={list.data?.items ?? []}
            tab={tab}
            isLoading={list.isLoading}
            canManage={canManage}
            onOpen={openWorkshop}
            onCreate={canManage ? openCreate : undefined}
            onNewMeeting={canManage ? () => setMeeting("new") : undefined}
          />
        )}
      </section>

      <MeetingDialog
        open={meeting !== null}
        meetingId={meeting === "new" ? null : meeting}
        onClose={() => setMeeting(null)}
      />
    </main>
  );
}
