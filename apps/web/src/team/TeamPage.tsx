import { PaperPlaneTiltIcon as PaperPlaneTilt } from "@phosphor-icons/react/PaperPlaneTilt";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { ShieldWarningIcon as ShieldWarning } from "@phosphor-icons/react/ShieldWarning";
import { UserPlusIcon as UserPlus } from "@phosphor-icons/react/UserPlus";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { Button } from "../components/Button";
import { ElevatedCard } from "../components/ElevatedCard";
import { PageHeading } from "../components/PageHeading";
import { StatusBarBand } from "../components/StatusBarBand";
import { SwipeableTabPanel } from "../navigation/SwipeableTabPanel";
import type { NavigateTo } from "../routing/navigation";
import { useTeamRoles } from "../services/team";
import { SettingsTabBar } from "../settings/SettingsTabBar";
import { AcademyPageFallback } from "../shell/academyPageFallbacks";
import type { ToastMessage } from "../ToastNotification";
import { InvitationsTab } from "./invitations/InvitationsTab";
import { PanelSlotContext } from "../components/PanelSlot";
import { useItemNavigate } from "../navigation/useItemNavigate";
import { withKeepScroll } from "../shell/applicationScroll";
import { NEW_ITEM } from "./useNewItem";
import { MembersTab } from "./members/MembersTab";
import { RolesTab } from "./roles/RolesTab";
import {
  TEAM_TAB_DEFINITIONS,
  TEAM_TABS,
  isTeamTab,
  teamTabFromPath,
  type TeamTab,
} from "./teamTabs";
import { TaAccountsTab } from "./ta/TaAccountsTab";
import { useTeamAccess } from "./useTeamAccess";
import "../styles/features/settings/foundation.css";
import "../styles/features/settings/preferences-responsive.css";

export interface TeamPageProps {
  tab?: string;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: ToastMessage) => void;
}

function AccessDenied({ onNavigatePage }: { onNavigatePage?: NavigateTo }) {
  return (
    <div className="settings-page">
      <ElevatedCard
        as="div"
        className="mx-auto mt-6 grid max-w-xl place-items-center p-10 text-center"
      >
        <span className="flex size-11 items-center justify-center rounded-xl bg-(--accent)/10 text-(--accent-ink,var(--accent))">
          <ShieldWarning size={24} weight="bold" />
        </span>
        <h1 className="mt-3 text-lg font-semibold">Access denied</h1>
        <p className="mt-1 max-w-md text-sm text-(--muted)">
          Your roles do not include viewing the team.
        </p>
        <div className="mt-4">
          <Button
            elevation="flat"
            motion="static"
            onClick={() => onNavigatePage?.("/")}
          >
            Return home
          </Button>
        </div>
      </ElevatedCard>
    </div>
  );
}

/**
 * Who works on the academy and what each person may do: members and their
 * roles, the roles themselves, and invitations waiting to be accepted.
 */
export function TeamPage({ tab, onNavigatePage, setNotice }: TeamPageProps) {
  const access = useTeamAccess();
  if (access.isLoading) return <AcademyPageFallback />;
  if (!access.canViewPage) {
    return <AccessDenied onNavigatePage={onNavigatePage} />;
  }
  return (
    <TeamWorkspace
      tab={tab}
      onNavigatePage={onNavigatePage}
      setNotice={setNotice}
    />
  );
}

/** Members and invitations need team.read; roles need role.read. */
const TAB_PERMISSION: Record<TeamTab, "team.read" | "role.read"> = {
  members: "team.read",
  "ta-accounts": "team.read",
  roles: "role.read",
  invitations: "team.read",
};

function TeamWorkspace({ tab, onNavigatePage, setNotice }: TeamPageProps) {
  const location = useLocation();
  const { pathname } = location;
  const navigate = useNavigate();
  const { can } = useTeamAccess();
  const tabListRef = useRef<HTMLElement>(null);
  const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);
  // Whom "View member" on an invitation asked to see. It travels with that
  // move, so a move the person cancels asks for nobody.
  const [viewEmail, setViewEmail] = useState<string | null>(null);
  const arrivedFor = (location.state as { viewEmail?: string } | null)
    ?.viewEmail;
  useEffect(() => {
    if (!arrivedFor) return;
    setViewEmail(arrivedFor);
    void navigate(location, {
      replace: true,
      state: withKeepScroll({ ...location.state, viewEmail: undefined }),
    });
  }, [arrivedFor, location, navigate]);

  const visibleTabs = useMemo(
    () => TEAM_TABS.filter((id) => can(TAB_PERMISSION[id])),
    [can],
  );
  const requested: TeamTab = isTeamTab(tab) ? tab : teamTabFromPath(pathname);
  const activeTab = visibleTabs.includes(requested)
    ? requested
    : (visibleTabs[0] ?? requested);

  const roles = useTeamRoles({ enabled: can("role.read") });
  const customRolesEnabled = roles.data?.customRolesEnabled ?? false;

  const navigateTab = useCallback(
    (id: TeamTab) => onNavigatePage?.(`/team/${id}`, { resetScroll: true }),
    [onNavigatePage],
  );

  // The open tab's own panel shows it (`NEW_ITEM`).
  const [searchParams] = useSearchParams();
  const navigateItem = useItemNavigate();
  const openNew = (param: string) => {
    const next = new URLSearchParams(window.location.search);
    next.set(param, NEW_ITEM);
    navigateItem(`?${next}`, {
      open: searchParams.has(param),
      closes: false,
      own: [param],
    });
  };

  const action =
    activeTab === "members" && can("role.assign")
      ? { label: "Add member", icon: UserPlus, param: "person" }
      : activeTab === "roles" && customRolesEnabled && can("role.create")
        ? { label: "New role", icon: Plus, param: "role" }
        : activeTab === "invitations" && can("team.invite")
          ? {
              label: "Invite people",
              icon: PaperPlaneTilt,
              param: "invitation",
            }
          : null;

  return (
    <div className="settings-page" aria-labelledby="team-page-title">
      <StatusBarBand />
      {/* As on Platform, only the tabs stay pinned; the heading scrolls
          away, so the header takes no box of its own. */}
      <header className="settings-page__topbar contents!">
        <div className="settings-page__heading mb-2 items-end!">
          <PageHeading
            id="team-page-title"
            title="Team"
            description="Who works on the academy and what each person may do."
            copyClassName="settings-page__heading-copy"
          />
          {action ? (
            <Button
              elevation="flat"
              motion="static"
              className="shrink-0"
              onClick={() => openNew(action.param)}
            >
              <action.icon size={17} weight="bold" />
              {action.label}
            </Button>
          ) : null}
        </div>

        <SettingsTabBar
          tabs={TEAM_TAB_DEFINITIONS.filter(({ id }) =>
            visibleTabs.includes(id),
          )}
          activeTab={activeTab}
          idPrefix="team-tab"
          panelId="team-tab-panel"
          label="Team sections"
          navRef={tabListRef}
          onPrepare={() => undefined}
          onSelect={navigateTab}
        />
      </header>

      <PanelSlotContext value={panelSlot}>
        <SwipeableTabPanel
          tabs={visibleTabs}
          activeTab={activeTab}
          onTabChange={navigateTab}
          tabListRef={tabListRef}
          id="team-tab-panel"
          className="settings-tab-content pt-2 pb-10"
          stateAttribute="data-team-tab"
          labelledBy={`team-tab-${activeTab}`}
          nativeOnFinePointer
          focusable={false}
        >
          {(panelTab) =>
            panelTab !== activeTab ? null : panelTab === "members" ? (
              <MembersTab
                setNotice={setNotice}
                onAddMember={() => openNew("person")}
                viewEmail={viewEmail}
                onViewed={() => setViewEmail(null)}
              />
            ) : panelTab === "ta-accounts" ? (
              <TaAccountsTab setNotice={setNotice} />
            ) : panelTab === "roles" ? (
              <RolesTab setNotice={setNotice} />
            ) : (
              <InvitationsTab
                setNotice={setNotice}
                onInvite={() => openNew("invitation")}
                onViewMember={(email) =>
                  void navigate("/team/members", {
                    state: { viewEmail: email },
                  })
                }
              />
            )
          }
        </SwipeableTabPanel>
      </PanelSlotContext>
      <div ref={setPanelSlot} className="contents" />
    </div>
  );
}
