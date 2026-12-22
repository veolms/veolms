import { lazy, Suspense, useState } from "react";
import { useNavigate } from "react-router";
import type {
  WorkshopAdminListItem,
  WorkshopAdminTab,
} from "@veolms/contracts";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { VideoConferenceIcon as VideoConference } from "@phosphor-icons/react/VideoConference";
import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { SidePanel, SidePanelHeader } from "../components/SidePanel";
import { beneathBackEntry } from "../navigation/useBackDismiss";
import { useCurrentUser } from "../services/auth";
import { useCapabilities } from "../services/authorization";
import { useWorkshopsAdminList } from "../services/workshops";
import { useAuthStore } from "../store/auth.store";
import type { NavigateTo } from "../routing/navigation";
import { withKeepScroll } from "../shell/applicationScroll";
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

/** One workshop, open in the panel beside the list. */
export function workshopEditPath(workshopId: string): string {
  return `/workshops/${workshopId}/edit`;
}

// The form brings the text editor; learners share this page's code.
const WorkshopForm = lazy(() =>
  import("./WorkshopForm").then((module) => ({ default: module.WorkshopForm })),
);

export interface WorkshopsAdminPageProps {
  /** The workshop open in the panel, "create" for a new one. */
  openWorkshop?: string | null;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

export function WorkshopsAdminPage({
  openWorkshop = null,
  onNavigatePage,
  setNotice,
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

  const [kind, setKind] = useState<LiveKind>(
    openWorkshop ? "workshops" : "meetings",
  );
  const [workshopTab, setWorkshopTab] =
    useState<Exclude<WorkshopAdminTab, "meetings">>("upcoming");
  const tab: WorkshopAdminTab = kind === "meetings" ? "meetings" : workshopTab;
  const [search, setSearch] = useState("");
  const list = useWorkshopsAdminList({ tab, search, enabled: canRead });
  // null: closed; "new": a new meeting; otherwise the meeting shown.
  const [meeting, setMeeting] = useState<string | null>(null);

  // Opening adds a step for Back; moving on and closing replace it.
  const navigate = useNavigate();
  const showWorkshop = (id: string | null) =>
    void navigate(
      id === null
        ? "/workshops"
        : id === "create"
          ? "/workshops/new"
          : workshopEditPath(id),
      { replace: openWorkshop !== null, state: withKeepScroll(null) },
    );
  // A new workshop is made by its first save, while it is typed: from then
  // on it has an address of its own, but its form is still the same one.
  const [madeHere, setMadeHere] = useState<{ id: string | null; n: number }>({
    id: null,
    n: 0,
  });
  if (openWorkshop === "create" && madeHere.id !== null)
    setMadeHere({ id: null, n: madeHere.n + 1 });
  const newFormId = `new-${madeHere.n}`;
  const panelId =
    openWorkshop === "create" || (openWorkshop && openWorkshop === madeHere.id)
      ? newFormId
      : openWorkshop;

  const openCreate = () => {
    setKind("workshops");
    showWorkshop("create");
  };
  const openItem = (workshop: WorkshopAdminListItem) =>
    workshop.kind === "meeting"
      ? setMeeting(workshop.id)
      : showWorkshop(workshop.id);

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

  if (!canRead || (openWorkshop === "create" && !canManage)) {
    return <WorkshopsAccessDenied onNavigatePage={onNavigatePage} />;
  }

  const workshops = kind === "workshops" && list.data ? list.data.items : [];
  const openIndex = workshops.findIndex(({ id }) => id === openWorkshop);
  const stepTo = (index: number) => {
    const workshop = workshops[index];
    if (workshop) showWorkshop(workshop.id);
  };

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
            openId={openWorkshop}
            onOpen={openItem}
            onCreate={canManage ? openCreate : undefined}
            onNewMeeting={canManage ? () => setMeeting("new") : undefined}
          />
        )}
      </section>

      <SidePanel
        itemId={panelId}
        noun="workshop"
        storageKey="veolms-live-panel-width"
        onClose={() => showWorkshop(null)}
        onReopen={(id) =>
          showWorkshop(id === newFormId ? (madeHere.id ?? "create") : id)
        }
        step={
          openWorkshop === "create"
            ? undefined
            : {
                hasPrev: openIndex > 0,
                hasNext: openIndex >= 0 && openIndex < workshops.length - 1,
                onPrev: () => stepTo(openIndex - 1),
                onNext: () => stepTo(openIndex + 1),
              }
        }
      >
        {openWorkshop ? (
          <Suspense
            fallback={
              <>
                <SidePanelHeader />
                <CenteredLoadingSpinner
                  label="Loading workshop"
                  className="py-24"
                />
              </>
            }
          >
            <WorkshopForm
              key={panelId}
              workshopId={openWorkshop}
              onCreated={(id) => {
                setMadeHere((current) => ({ ...current, id }));
                // It is a draft until it is published: show it in the list.
                setWorkshopTab("drafts");
                beneathBackEntry(() => showWorkshop(id));
              }}
              onDone={() => beneathBackEntry(() => showWorkshop(null))}
              setNotice={setNotice}
            />
          </Suspense>
        ) : null}
      </SidePanel>

      <MeetingDialog
        open={meeting !== null}
        meetingId={meeting === "new" ? null : meeting}
        onClose={() => setMeeting(null)}
      />
    </main>
  );
}
