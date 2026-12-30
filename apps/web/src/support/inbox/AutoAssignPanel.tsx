import type {
  SupportTeamMember,
  SupportTicketCategory,
  SupportTicketKind,
} from "@veolms/contracts";
import { useState } from "react";

import { MultiSelectFilter } from "../../components/MultiSelectFilter";
import { SlideOverPanel } from "../../components/SlideOverPanel";
import {
  useSetSupportRoute,
  useSupportRoutes,
  useSupportTeam,
} from "../../services/support";
import { ToastNotification } from "../../ToastNotification";
import {
  FEEDBACK_CATEGORY_ORDER,
  PROBLEM_CATEGORY_ORDER,
  SUPPORT_CATEGORIES,
} from "../supportCatalog";
import { AssigneeAvatar } from "./supportQueueCatalog";

/** Who new reports of each category go to. Each pick is saved on its own. */
export function AutoAssignPanel({
  kind,
  onClose,
}: {
  kind: SupportTicketKind;
  onClose: () => void;
}) {
  const team = useSupportTeam();
  const routes = useSupportRoutes();
  const [error, setError] = useState<string | null>(null);
  // The panel covers the page, so Back and Esc close it.
  const failed = routes.error ?? team.error;
  return (
    <>
      <SlideOverPanel
        label="Auto-assign"
        title="Auto-assign"
        closeLabel="Close auto-assign"
        onClose={onClose}
        className="max-w-[480px] max-[780px]:max-h-[86dvh] max-[780px]:h-auto! max-[780px]:max-w-none! max-[780px]:self-end max-[780px]:overflow-hidden max-[780px]:rounded-t-2xl"
      >
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5 sm:p-6">
          <p className="m-0 text-sm text-(--muted)">
            {kind === "problem" ? "New reports go" : "New feedback goes"} to the
            people you pick here. If you pick several, they take turns. With
            nobody picked, it is not assigned.
          </p>
          {failed ? (
            <p role="alert" className="m-0 text-sm text-rose-500">
              {failed.message}
            </p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {(kind === "problem"
                ? PROBLEM_CATEGORY_ORDER
                : FEEDBACK_CATEGORY_ORDER
              ).map((category) => (
                <RouteRow
                  key={category}
                  category={category}
                  members={team.data?.members ?? []}
                  userIds={
                    routes.data?.routes.find(
                      (route) => route.category === category,
                    )?.userIds ?? []
                  }
                  loading={routes.isPending || team.isPending}
                  onError={setError}
                />
              ))}
            </ul>
          )}
        </div>
      </SlideOverPanel>
      <ToastNotification
        message={error}
        type="error"
        onDismiss={() => setError(null)}
      />
    </>
  );
}

function RouteRow({
  category,
  members,
  userIds,
  loading,
  onError,
}: {
  category: SupportTicketCategory;
  members: readonly SupportTeamMember[];
  userIds: readonly string[];
  loading: boolean;
  onError: (message: string) => void;
}) {
  const save = useSetSupportRoute(category);
  const info = SUPPORT_CATEGORIES[category];
  const CategoryGlyph = info.icon;
  const selected = save.isPending ? save.variables : userIds;
  const names = members
    .filter((member) => selected.includes(member.id))
    .map((member) => member.name);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3">
      <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-(--text)">
        <CategoryGlyph
          size={17}
          weight="duotone"
          aria-hidden="true"
          className="shrink-0"
          style={{ color: info.color }}
        />
        {info.label}
      </span>
      <MultiSelectFilter
        name={info.label}
        buttonLabel={loading ? "Loading…" : names.join(", ") || "Nobody"}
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
        value={{ selected, mode: "include" }}
        defaultValue={{ selected: [], mode: "include" }}
        onChange={(value) =>
          save.mutate([...value.selected], {
            onError: (failure) => onError(failure.message),
          })
        }
        allowExclude={false}
        isLoading={loading}
        triggerClassName="w-full not-data-open:not-hover:bg-(--surface-strong)! not-data-open:border-[color-mix(in_srgb,var(--text)_10%,transparent)]!"
      />
    </li>
  );
}
