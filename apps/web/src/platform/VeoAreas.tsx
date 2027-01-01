import type {
  SupportRoutesResponse,
  SupportTeamMember,
  SupportTicketCategory,
} from "@veolms/contracts";
import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

import { MultiSelectFilter } from "../components/MultiSelectFilter";
import { getApiError } from "../lib/api-error";
import {
  useSetSupportAway,
  useSetSupportRoute,
  useSupportRoutes,
  useSupportTeam,
} from "../services/support";
import { SettingsToggle } from "../settings/SettingsControls";
import { AssigneeAvatar } from "../support/inbox/supportQueueCatalog";
import {
  FEEDBACK_CATEGORY_ORDER,
  PROBLEM_CATEGORY_ORDER,
  SUPPORT_CATEGORIES,
} from "../support/supportCatalog";
import { ThemedSelect } from "../ThemedSelect";
import { PlatformSettingsStatus } from "./PlatformSettingsStatus";

export const VEO_AREAS_ID = "veo-areas";

const GROUPS = [
  { title: "Problems", categories: PROBLEM_CATEGORY_ORDER },
  { title: "Feedback", categories: FEEDBACK_CATEGORY_ORDER },
] as const;
const HEADING =
  "m-0 text-[0.6875rem] font-bold tracking-wider text-(--muted) uppercase";
const COLUMNS =
  "grid grid-cols-1 items-center gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)] sm:gap-3";
const NOBODY = "";
/** A phone has no column headings: each field says what it is. */
const FIELD = "flex min-w-0 items-center gap-3 *:last:min-w-0 *:last:flex-1";
const CAPTION = "w-14 shrink-0 text-xs text-(--muted) sm:hidden";

type Notify = ((message: string) => void) | undefined;

/**
 * Platform → AI: who new tickets of each area go to, who takes over while
 * they are away, and who is away. Each pick is saved on its own.
 */
export function VeoAreas({ setNotice }: { setNotice: Notify }) {
  const team = useSupportTeam();
  const routes = useSupportRoutes();
  const { hash } = useLocation();
  const section = useRef<HTMLDivElement>(null);
  const ready = Boolean(team.data && routes.data);
  // Support links here; the page above it loads first.
  useEffect(() => {
    if (ready && hash === `#${VEO_AREAS_ID}`) {
      section.current?.scrollIntoView({ block: "start" });
    }
  }, [ready, hash]);
  const members = team.data?.members ?? [];
  return (
    <div ref={section} id={VEO_AREAS_ID} className="mt-6 scroll-mt-4">
      <h4 className="m-0 text-sm font-semibold text-(--text)">
        Areas and owners
      </h4>
      <p className="mt-1 mb-3 text-sm text-(--muted)">
        A new ticket goes to its area&rsquo;s owner; if you pick several, they
        take turns. While they are away or no longer on the support team, it
        goes to the backup. With nobody there it stays unassigned and the team
        is told.
      </p>
      {ready ? (
        <>
          {GROUPS.map((group) => (
            <section key={group.title} aria-label={group.title}>
              <div className={`${COLUMNS} mb-2`}>
                <h5 className={HEADING}>{group.title}</h5>
                <span className={`${HEADING} max-sm:hidden`}>Owner</span>
                <span className={`${HEADING} max-sm:hidden`}>Backup</span>
              </div>
              <ul className="m-0 mb-5 flex list-none flex-col gap-4 p-0 sm:gap-2">
                {group.categories.map((category) => (
                  <Area
                    key={category}
                    category={category}
                    members={members}
                    route={routes.data!.routes.find(
                      (route) => route.category === category,
                    )}
                    setNotice={setNotice}
                  />
                ))}
              </ul>
            </section>
          ))}
          <section aria-label="Away">
            <h5 className={HEADING}>Away</h5>
            <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0">
              {members.map((member) => (
                <Person
                  key={member.id}
                  member={member}
                  away={routes.data!.awayIds?.includes(member.id) ?? false}
                  setNotice={setNotice}
                />
              ))}
            </ul>
          </section>
        </>
      ) : (
        <PlatformSettingsStatus
          isError={team.isError || routes.isError}
          onRetry={() => {
            void team.refetch();
            void routes.refetch();
          }}
        />
      )}
    </div>
  );
}

function Area({
  category,
  members,
  route,
  setNotice,
}: {
  category: SupportTicketCategory;
  members: readonly SupportTeamMember[];
  route: SupportRoutesResponse["routes"][number] | undefined;
  setNotice: Notify;
}) {
  const save = useSetSupportRoute(category);
  const info = SUPPORT_CATEGORIES[category];
  const Glyph = info.icon;
  const shown = save.isPending ? save.variables : undefined;
  const owners = shown?.userIds ?? route?.userIds ?? [];
  const backup =
    shown?.backupId === undefined ? route?.backupId : shown.backupId;
  const names = members
    .filter((member) => owners.includes(member.id))
    .map((member) => member.name);
  const change = (userIds: string[], backupId: string | null) =>
    save.mutate(
      {
        userIds,
        backupId,
        seen: { userIds: owners, backupId: backup ?? null },
      },
      { onError: (error) => setNotice?.(getApiError(error).message) },
    );
  return (
    <li className={COLUMNS}>
      <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-(--text)">
        <Glyph
          size={17}
          weight="duotone"
          aria-hidden="true"
          className="shrink-0"
          style={{ color: info.color }}
        />
        {info.label}
      </span>
      <div className={FIELD}>
        <span aria-hidden="true" className={CAPTION}>
          Owner
        </span>
        <MultiSelectFilter
          name={`${info.label}: owner`}
          buttonLabel={names.join(", ") || "Nobody"}
          noun="people"
          groups={[
            {
              id: "team",
              options: members.map((member) => ({
                id: member.id,
                label: member.name,
                leading: <AssigneeAvatar person={member} size={20} />,
              })),
            },
          ]}
          value={{ selected: owners, mode: "include" }}
          defaultValue={{ selected: [], mode: "include" }}
          onChange={({ selected }) =>
            // An owner is not the backup too.
            change(
              [...selected],
              backup && !selected.includes(backup) ? backup : null,
            )
          }
          allowExclude={false}
          triggerClassName="w-full not-data-open:not-hover:bg-(--surface-strong)! not-data-open:border-[color-mix(in_srgb,var(--text)_10%,transparent)]!"
        />
      </div>
      <div className={FIELD}>
        <span aria-hidden="true" className={CAPTION}>
          Backup
        </span>
        <ThemedSelect
          ariaLabel={`${info.label}: backup`}
          triggerClassName="min-h-11! w-full! rounded-xl! border! border-[color-mix(in_srgb,var(--text)_10%,transparent)]! bg-(--surface-strong)! px-3.5! text-sm! hover:bg-(--hover)!"
          value={backup ?? NOBODY}
          disabled={save.isPending}
          options={[
            [NOBODY, "No backup"],
            ...members
              .filter((member) => !owners.includes(member.id))
              .map((member) => [member.id, member.name] as const),
          ]}
          onValueChange={(next) => change([...owners], next || null)}
        />
      </div>
    </li>
  );
}

function Person({
  member,
  away,
  setNotice,
}: {
  member: SupportTeamMember;
  away: boolean;
  setNotice: Notify;
}) {
  const save = useSetSupportAway();
  return (
    <li className="flex items-center gap-2.5 text-sm text-(--text)">
      <AssigneeAvatar person={member} size={22} />
      <span className="min-w-0 flex-1 truncate">{member.name}</span>
      <SettingsToggle
        label={`${member.name} is away`}
        checked={save.isPending ? save.variables.away : away}
        disabled={save.isPending}
        onChange={(next) =>
          save.mutate(
            { userId: member.id, away: next },
            {
              onSuccess: () =>
                setNotice?.(
                  next
                    ? `${member.name} is away. New tickets go to the backup.`
                    : `${member.name} is back.`,
                ),
              onError: (error) => setNotice?.(getApiError(error).message),
            },
          )
        }
      />
    </li>
  );
}
