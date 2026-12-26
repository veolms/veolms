import type {
  SupportTeamMember,
  SupportTicketCategory,
} from "@veolms/contracts";
import { useEffect, useState } from "react";

import { MultiSelectFilter } from "../../components/MultiSelectFilter";
import { SlideOverPanel } from "../../components/SlideOverPanel";
import { useBackDismiss } from "../../navigation/useBackDismiss";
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

const GROUPS = [
  { title: "Problems", categories: PROBLEM_CATEGORY_ORDER },
  { title: "Feedback", categories: FEEDBACK_CATEGORY_ORDER },
] as const;

/** Who new tickets of each category go to. Each pick is saved on its own. */
export function AutoAssignPanel({ onClose }: { onClose: () => void }) {
  const team = useSupportTeam();
  const routes = useSupportRoutes();
  const [error, setError] = useState<string | null>(null);
  // The panel covers the page, so Back and Esc close it.
  useBackDismiss({ open: true, onDismiss: onClose });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Esc in an open picker closes the picker only.
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const failed = routes.error ?? team.error;
  return (
    <>
      <SlideOverPanel
        label="Auto-assign"
        title="Auto-assign"
        closeLabel="Close auto-assign"
        onClose={onClose}
      >
        <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-5 sm:p-6">
          <p className="m-0 text-sm text-(--muted)">
            New tickets go to the people you pick here. If you pick several,
            they take turns. A category with nobody picked stays unassigned.
          </p>
          {failed ? (
            <p role="alert" className="m-0 text-sm text-rose-500">
              {failed.message}
            </p>
          ) : (
            GROUPS.map((group) => (
              <section key={group.title} aria-label={group.title}>
                <h3 className="m-0 mb-2 text-[0.6875rem] font-bold tracking-wider text-(--muted) uppercase">
                  {group.title}
                </h3>
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {group.categories.map((category) => (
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
              </section>
            ))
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
        buttonLabel={
          loading ? "Loading…" : names.join(", ") || "Nobody (unassigned)"
        }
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
        triggerClassName="w-full"
      />
    </li>
  );
}
