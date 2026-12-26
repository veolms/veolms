import { InPanelSlot } from "../../components/PanelSlot";
import { ChalkboardTeacherIcon as ChalkboardTeacher } from "@phosphor-icons/react/ChalkboardTeacher";
import { ClockCounterClockwiseIcon as ClockCounterClockwise } from "@phosphor-icons/react/ClockCounterClockwise";
import { GearSixIcon as GearSix } from "@phosphor-icons/react/GearSix";
import type { TaAccount } from "@veolms/contracts";
import { useDeferredValue, useState } from "react";
import { useSearchParams } from "react-router";
import { ElevatedCard } from "../../components/ElevatedCard";
import { FilterBar } from "../../components/FilterBar";
import { beneathBackEntry } from "../../navigation/useBackDismiss";
import { useTaAccounts } from "../../services/ta-accounts";
import type { ToastMessage } from "../../ToastNotification";
import { formatLastActive } from "../teamFormat";
import {
  EmptyState,
  ListSkeleton,
  LoadError,
  PersonAvatar,
  RowMenu,
  SearchField,
  StatusChip,
  rowDividerClassName,
  tableHeaderClassName,
} from "../TeamBits";
import { PanelRowButton } from "../../components/PanelRowButton";
import { SidePanel } from "../../components/SidePanel";
import { usePanelItem } from "../../components/usePanelItem";
import { useReturnAddress } from "../../routing/sectionReturn";
import { ManageTaPanel } from "./ManageTaPanel";

const columns =
  "md:grid-cols-[minmax(0,2fr)_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,0.9fr)_2.5rem]";

function accountStatus(account: TaAccount) {
  if (account.status === "suspended") {
    return { tone: "warning" as const, label: "Suspended" };
  }
  if (account.mainState !== "ok") {
    return { tone: "danger" as const, label: "Can't sign in" };
  }
  return { tone: "success" as const, label: "Active" };
}

function matches(account: TaAccount, search: string) {
  if (!search) return true;
  const needle = search.toLowerCase();
  return [
    account.displayName,
    account.email,
    account.main?.displayName,
    account.main?.username,
    account.main?.email,
  ].some((value) => value?.toLowerCase().includes(needle));
}

/**
 * Every TA account in one list: whose chats get its codes, whether it can
 * sign in, and when it last did. A row opens the account (with "Sign in as
 * this TA") or its activity.
 */
export function TaAccountsTab({
  setNotice,
}: {
  setNotice?: (message: ToastMessage) => void;
}) {
  const query = useTaAccounts();
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search.trim());
  // In the address, so that changing it is asked about like any move away
  // from what is being typed: the panel starts afresh only after "Leave".
  const [searchParams] = useSearchParams();
  const firstTab =
    searchParams.get("view") === "activity" ? "activity" : "account";
  useReturnAddress({ view: searchParams.get("view") });
  const accounts = query.data?.accounts ?? [];
  const shown = accounts.filter((account) => matches(account, deferredSearch));
  const panel = usePanelItem(
    "account",
    shown,
    (account) => account.userId,
    accounts,
  );
  const open = (userId: string, tab: "account" | "activity") =>
    panel.open(userId, { view: tab === "activity" ? tab : null });

  return (
    <div>
      <FilterBar className="mb-6">
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder="Search by TA or learner..."
            label="Search TA accounts"
            shortcut
            className="min-w-56"
          />
        </div>
      </FilterBar>

      {query.isPending ? (
        <ListSkeleton />
      ) : query.isError ? (
        <LoadError
          icon={ChalkboardTeacher}
          title="Unable to load TA accounts"
          message={query.error.message}
          onRetry={() => void query.refetch()}
        />
      ) : accounts.length === 0 ? (
        <EmptyState icon={ChalkboardTeacher} title="No TA accounts yet">
          Make one from a learner&apos;s page under Students.
        </EmptyState>
      ) : (
        <ElevatedCard as="div" className="overflow-hidden">
          <div
            className={`hidden gap-4 px-5 py-3 md:grid ${columns} ${tableHeaderClassName}`}
          >
            <span>TA account</span>
            <span>Codes go to</span>
            <span>Status</span>
            <span>Last sign-in</span>
            <span className="sr-only">Actions</span>
          </div>
          {shown.length === 0 ? (
            <p className="px-5 py-10 text-center text-sm text-(--muted)">
              Nobody matches this search.
            </p>
          ) : (
            <ul className="m-0 list-none p-0">
              {shown.map((account) => {
                const status = accountStatus(account);
                return (
                  <li
                    key={account.userId}
                    data-open={panel.item === account ? "" : undefined}
                    className={`item-look relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-5 py-3.5 md:gap-4 ${columns} ${rowDividerClassName}`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <PersonAvatar
                        name={account.displayName}
                        email={account.email}
                        avatarUrl={account.avatarUrl}
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-bold text-(--text)">
                          <PanelRowButton
                            open={panel.item === account}
                            onOpen={() => open(account.userId, "account")}
                          >
                            {account.displayName}
                          </PanelRowButton>
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-xs text-(--muted)">
                          {account.email}
                        </span>
                      </span>
                    </div>

                    <span className="col-span-2 row-start-2 min-w-0 text-sm text-(--text-secondary) md:col-span-1 md:row-start-auto">
                      {account.main && account.mainState === "ok" ? (
                        <>
                          <span className="mb-0.5 block text-[11px] font-bold tracking-wider text-(--muted) uppercase md:hidden">
                            Codes go to
                          </span>
                          <span className="block truncate">
                            {account.main.displayName}
                          </span>
                          <span className="block truncate text-xs text-(--muted)">
                            @{account.main.username}
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-(--muted)">
                          No learner linked
                        </span>
                      )}
                    </span>

                    <span className="col-span-2 row-start-3 md:col-span-1 md:row-start-auto">
                      <StatusChip tone={status.tone}>{status.label}</StatusChip>
                    </span>

                    <span className="hidden text-sm text-(--text-secondary) md:block">
                      {formatLastActive(account.lastSignInAt)}
                    </span>

                    <div className="relative col-start-2 row-start-1 flex justify-end md:col-start-auto md:row-start-auto">
                      <RowMenu
                        label={`Actions for ${account.displayName}`}
                        title={account.email}
                        items={[
                          {
                            label: "Manage and sign in",
                            icon: GearSix,
                            onSelect: () => open(account.userId, "account"),
                          },
                          {
                            label: "Activity",
                            icon: ClockCounterClockwise,
                            onSelect: () => open(account.userId, "activity"),
                          },
                        ]}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </ElevatedCard>
      )}

      <InPanelSlot>
        <SidePanel
          noun="account"
          storageKey="veolms-team-panel-width"
          wideList
          {...panel.props}
        >
          {panel.item ? (
            <ManageTaPanel
              key={`${panel.item.userId}:${firstTab}`}
              userId={panel.item.userId}
              initialTab={firstTab}
              onClose={() => beneathBackEntry(panel.close)}
              setNotice={setNotice}
            />
          ) : null}
        </SidePanel>
      </InPanelSlot>
    </div>
  );
}
