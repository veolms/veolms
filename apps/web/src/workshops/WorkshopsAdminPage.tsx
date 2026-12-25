import { lazy, Suspense, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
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
import { useReturnAddress } from "../routing/sectionReturn";
import { withKeepScroll } from "../shell/applicationScroll";
import { WorkshopsAccessDenied } from "./WorkshopsAccessDenied";
import { WorkshopsAdminList } from "./WorkshopsAdminList";
import { MeetingPanel } from "./MeetingPanel";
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
import { surfaceClass, workshopEditPath } from "./workshopHelpers";

/** Tells an open meeting's panel from a workshop's. */
const MEETING_PREFIX = "meeting:";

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
  // Opening adds a step for Back; moving on and closing replace it.
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // "new" for a new one; a workshop has an address of its own.
  const meeting = openWorkshop ? null : searchParams.get("meeting");
  const workshopId = openWorkshop === "create" ? null : openWorkshop;
  useReturnAddress(
    { meeting: meeting === "new" ? null : meeting },
    { path: workshopId ? workshopEditPath(workshopId) : "/workshops" },
  );
  const show = (path: string) =>
    void navigate(path, {
      replace: Boolean(openWorkshop ?? meeting),
      state: withKeepScroll(null),
    });
  const close = () => show("/workshops");
  const showWorkshop = (id: string) =>
    show(id === "create" ? "/workshops/new" : workshopEditPath(id));
  const showMeeting = (id: string) =>
    show(`/workshops?meeting=${encodeURIComponent(id)}`);
  // A new workshop is made by its first save, while it is typed: from then
  // on it has an address of its own, but its form is still the same one.
  const [madeHere, setMadeHere] = useState<{ id: string | null; n: number }>({
    id: null,
    n: 0,
  });
  const [lastOpen, setLastOpen] = useState(openWorkshop);
  if (openWorkshop !== lastOpen) {
    setLastOpen(openWorkshop);
    if (openWorkshop === "create") setMadeHere({ id: null, n: madeHere.n + 1 });
  }
  const newFormId = `new-${madeHere.n}`;
  const workshopPanelId =
    openWorkshop === "create" || (openWorkshop && openWorkshop === madeHere.id)
      ? newFormId
      : openWorkshop;

  const openNewMeeting = () => {
    setKind("meetings");
    showMeeting("new");
  };
  const openCreate = () => {
    setKind("workshops");
    showWorkshop("create");
  };
  const openItem = (item: WorkshopAdminListItem) =>
    item.kind === "meeting" ? showMeeting(item.id) : showWorkshop(item.id);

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

  const items = list.data?.items ?? [];
  const openIndex = items.findIndex(
    ({ id }) => id === (openWorkshop ?? meeting),
  );
  const stepTo = (index: number) => {
    const item = items[index];
    if (item) openItem(item);
  };
  const showsMeeting = meeting !== null && (canManage || meeting !== "new");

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
                onClick={openNewMeeting}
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
            items={items}
            tab={tab}
            search={search}
            isLoading={list.isLoading}
            canManage={canManage}
            openId={openWorkshop ?? meeting}
            onOpen={openItem}
            onCreate={canManage ? openCreate : undefined}
            onNewMeeting={canManage ? openNewMeeting : undefined}
          />
        )}
      </section>

      <SidePanel
        itemId={showsMeeting ? `${MEETING_PREFIX}${meeting}` : workshopPanelId}
        noun={meeting ? "meeting" : "workshop"}
        storageKey="veolms-live-panel-width"
        wideList
        onClose={close}
        onReopen={(id) =>
          id.startsWith(MEETING_PREFIX)
            ? showMeeting(id.slice(MEETING_PREFIX.length))
            : showWorkshop(id === newFormId ? (madeHere.id ?? "create") : id)
        }
        step={
          openWorkshop === "create" || meeting === "new"
            ? undefined
            : {
                hasPrev: openIndex > 0,
                hasNext: openIndex >= 0 && openIndex < items.length - 1,
                onPrev: () => stepTo(openIndex - 1),
                onNext: () => stepTo(openIndex + 1),
              }
        }
      >
        {showsMeeting ? (
          <MeetingPanel
            key={meeting}
            meetingId={meeting}
            onCreated={(id) => beneathBackEntry(() => showMeeting(id))}
            onCancelled={() => {
              setNotice?.("Meeting cancelled.");
              beneathBackEntry(close);
            }}
          />
        ) : openWorkshop ? (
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
              key={workshopPanelId}
              workshopId={openWorkshop}
              onCreated={(id) => {
                setMadeHere((current) => ({ ...current, id }));
                // It is a draft until it is published: show it in the list.
                setWorkshopTab("drafts");
                beneathBackEntry(() => showWorkshop(id));
              }}
              onDone={() => beneathBackEntry(close)}
              setNotice={setNotice}
            />
          </Suspense>
        ) : null}
      </SidePanel>
    </main>
  );
}
