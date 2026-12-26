import {
  MARKETING_TEMPLATE_SORTS,
  type MarketingEmailTemplateSummary,
  type MarketingTemplateSort,
} from "@veolms/contracts";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { DotsThreeIcon as Dots } from "@phosphor-icons/react/DotsThree";
import { LayoutIcon as Layout } from "@phosphor-icons/react/Layout";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { PencilSimpleIcon as Pencil } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useState } from "react";

import { Button } from "../../components/Button";
import {
  FilterBar,
  filterControlClasses,
  filterSelectTriggerClasses,
} from "../../components/FilterBar";
import { InfiniteListEnd } from "../../components/InfiniteListEnd";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { getApiError } from "../../lib/api-error";
import { cn } from "../../lib/utils";
import type { NavigateTo } from "../../routing/navigation";
import {
  useCreateEmailTemplate,
  useEmailTemplates,
} from "../../services/marketing";
import { ThemedSelect } from "../../ThemedSelect";
import { surfaceClass } from "../../workshops/workshopHelpers";
import {
  TEMPLATE_CHOICES,
  emailTemplatePath,
  formatWhen,
  newCampaignPath,
} from "../marketingHelpers";
import { MoreRowsSkeleton, RowsSkeleton } from "../MarketingSkeletons";
import { MarketingToolbar } from "../MarketingToolbar";
import { EmptyState, LoadFailed, divideClass } from "../marketingUi";
import { SearchField } from "../SearchField";
import { useAddressFilters } from "../../components/useAddressFilters";
import { EmailTemplateDialog } from "./EmailTemplateDialog";
import { TemplateThumb } from "./TemplateThumb";
import { useTemplateActions } from "./useTemplateActions";

const SORT_LABELS: Record<MarketingTemplateSort, string> = {
  updated: "Last edited",
  newest: "Newest",
  name: "Name",
};

function Row({
  template,
  onOpen,
  onUse,
  onDuplicate,
  onDelete,
}: {
  template: MarketingEmailTemplateSummary;
  onOpen: () => void;
  onUse: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  return (
    <li className="flex items-center gap-1 pr-2 sm:pr-4">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 border-none bg-transparent py-3 pr-1 pl-4 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) sm:gap-4 sm:pl-7"
      >
        <TemplateThumb theme={template.theme} />
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold break-words text-(--text) sm:text-[15px]">
            {template.name}
          </span>
          <span className="mt-0.5 block truncate text-xs text-(--muted)">
            {template.subject || "No subject yet"}
          </span>
          <span className="mt-0.5 block text-xs text-(--muted) sm:hidden">
            Edited {formatWhen(template.updatedAt)}
          </span>
        </span>
        <span className="hidden shrink-0 text-xs text-(--muted) sm:block">
          Edited {formatWhen(template.updatedAt)}
        </span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`Actions for ${template.name}`}
          className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-none bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          <Dots size={20} weight="bold" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem dismissBeforeClick onClick={onOpen}>
            <Pencil />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem dismissBeforeClick onClick={onDuplicate}>
            <Copy />
            Duplicate
          </DropdownMenuItem>
          <DropdownMenuItem dismissBeforeClick onClick={onUse}>
            <Send />
            New campaign
          </DropdownMenuItem>
          <DropdownMenuItem
            dismissBeforeClick
            onClick={onDelete}
            className="text-rose-500 data-highlighted:text-rose-500"
          >
            <Trash />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

const FILTER_KEYS = ["q", "sort"] as const;

/** The academy's own email templates: search, edit, copy, delete. */
export function EmailTemplatesList({
  onNavigatePage,
  setNotice,
}: {
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}) {
  const [values, setValues] = useAddressFilters(FILTER_KEYS);
  const sort =
    MARKETING_TEMPLATE_SORTS.find((option) => option === values.sort) ??
    "updated";
  const list = useEmailTemplates(values.q, sort);
  const create = useCreateEmailTemplate();
  const actions = useTemplateActions({ onNavigatePage, setNotice });
  const [choosing, setChoosing] = useState(false);
  const templates = list.data?.pages.flatMap((page) => page.templates) ?? [];
  const open = (id: string) => onNavigatePage?.(emailTemplatePath(id));
  const nothingYet = list.isSuccess && !templates.length && !values.q;

  const createButton = (
    <Button onClick={() => setChoosing(true)}>
      <Plus size={16} weight="bold" />
      Create template
    </Button>
  );
  return (
    <>
      <MarketingToolbar
        channel="email"
        section="templates"
        onNavigatePage={onNavigatePage}
      >
        {createButton}
      </MarketingToolbar>
      <section
        aria-label="Email templates"
        className={cn(surfaceClass, "min-w-0")}
      >
        {nothingYet ? null : (
          <FilterBar className="flex-row! gap-2 px-4 py-3 sm:px-7">
            <SearchField
              label="Search templates"
              value={values.q}
              onSearch={(q) => setValues({ q })}
            />
            <div className={cn(filterControlClasses, "w-36 shrink-0 sm:w-44")}>
              <ThemedSelect
                value={sort}
                onValueChange={(next) =>
                  setValues({ sort: next === "updated" ? "" : next })
                }
                options={MARKETING_TEMPLATE_SORTS.map(
                  (option) => [option, SORT_LABELS[option]] as const,
                )}
                ariaLabel="Sort by"
                triggerClassName={`${filterSelectTriggerClasses} w-full`}
              />
            </div>
          </FilterBar>
        )}
        {list.isPending ? (
          <RowsSkeleton
            label="Loading templates"
            thumb
            rowClassName="px-4 py-3 sm:px-7"
          />
        ) : list.isError ? (
          <LoadFailed
            text="The templates couldn’t load."
            onRetry={() => void list.refetch()}
          />
        ) : nothingYet ? (
          <EmptyState
            icon={Layout}
            title="Create your first template"
            text="Write it once, use it in any campaign or automation."
          >
            {createButton}
          </EmptyState>
        ) : templates.length === 0 ? (
          <EmptyState
            icon={Layout}
            title="Nothing matches"
            text="Try other words."
          >
            <Button variant="quiet" onClick={() => setValues({ q: "" })}>
              Clear search
            </Button>
          </EmptyState>
        ) : (
          <>
            <ul className={`m-0 list-none p-0 ${divideClass}`}>
              {templates.map((template) => (
                <Row
                  key={template.id}
                  template={template}
                  onOpen={() => open(template.id)}
                  onUse={() =>
                    onNavigatePage?.(
                      newCampaignPath({
                        channel: "email",
                        templateId: template.id,
                      }),
                    )
                  }
                  onDuplicate={() => actions.duplicate(template)}
                  onDelete={() => actions.askDelete(template)}
                />
              ))}
            </ul>
            <InfiniteListEnd
              hasNextPage={list.hasNextPage}
              isFetchingNextPage={list.isFetchingNextPage}
              fetchNextPage={list.fetchNextPage}
              label="templates"
              loading={
                <MoreRowsSkeleton
                  label="Loading more templates"
                  thumb
                  rowClassName="px-4 py-3 sm:px-7"
                />
              }
            />
          </>
        )}
      </section>
      {choosing ? (
        <EmailTemplateDialog
          title="Create template"
          description="Pick a starting point."
          confirmLabel="Start writing"
          isPending={create.isPending}
          onClose={() => setChoosing(false)}
          onPick={(from) =>
            create.mutate(
              {
                from,
                name:
                  from.type === "ready"
                    ? from.key === "blank"
                      ? "New template"
                      : TEMPLATE_CHOICES.find(({ key }) => key === from.key)
                          ?.title
                    : undefined,
              },
              {
                onSuccess: (template) => {
                  setChoosing(false);
                  // After the dialog's Back entry is gone.
                  window.setTimeout(() => open(template.id), 50);
                },
                onError: (error) => setNotice?.(getApiError(error).message),
              },
            )
          }
        />
      ) : null}
      {actions.dialogs}
    </>
  );
}
