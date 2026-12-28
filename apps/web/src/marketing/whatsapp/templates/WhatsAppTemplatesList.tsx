import type {
  WhatsAppTemplateCategory,
  WhatsAppTemplateStatus,
} from "@veolms/contracts";
import { ArrowsClockwiseIcon as Refresh } from "@phosphor-icons/react/ArrowsClockwise";
import { ChatTextIcon as ChatText } from "@phosphor-icons/react/ChatText";
import { PlugsIcon as Plugs } from "@phosphor-icons/react/Plugs";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { useEffect, useState } from "react";
import { useLocation } from "react-router";

import { Button } from "../../../components/Button";
import { InfiniteListEnd } from "../../../components/InfiniteListEnd";
import { getApiError } from "../../../lib/api-error";
import { cn } from "../../../lib/utils";
import {
  useSyncWhatsAppTemplates,
  useWhatsAppStatus,
  useWhatsAppTemplates,
} from "../../../services/whatsapp-marketing";
import { surfaceClass } from "../../../workshops/workshopHelpers";
import { useAddressFilters } from "../../../components/useAddressFilters";
import {
  WHATSAPP_NEW_TEMPLATE_PATH,
  formatCount,
  whatsAppTemplateEditPath,
  whatsAppTemplatePath,
} from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import {
  EmptyState,
  LoadFailed,
  NoticeBanner,
  divideClass,
  dividerClass,
} from "../../marketingUi";
import { newCampaignPath } from "../../marketingHelpers";
import { Bone, MoreRowsSkeleton, RowsSkeleton } from "../../MarketingSkeletons";
import { MarketingToolbar } from "../../MarketingToolbar";
import { AccountLine } from "./AccountLine";
import { rememberTemplateFilters } from "./listAddress";
import { TemplateDialogs, type TemplateDialog } from "./TemplateDialogs";
import { TemplateFilters } from "./TemplateFilters";
import { TemplateRow, templateColumnsClass } from "./TemplateRow";

const FILTER_KEYS = ["q", "category", "language", "status"] as const;
const NOT_CONNECTED =
  "The academy’s WhatsApp number and Meta access key need to be set on the server.";

/** WhatsApp's templates, in Meta's columns. */
export function WhatsAppTemplatesList({
  onNavigatePage,
  setNotice,
}: WhatsAppScreenProps) {
  const [values, setValues] = useAddressFilters(FILTER_KEYS);
  const { search } = useLocation();
  const status = useWhatsAppStatus();
  const list = useWhatsAppTemplates({
    search: values.q.trim() || undefined,
    category: (values.category || undefined) as
      WhatsAppTemplateCategory | undefined,
    language: values.language || undefined,
    status: (values.status || undefined) as
      WhatsAppTemplateStatus | "deleted" | undefined,
  });
  const sync = useSyncWhatsAppTemplates();
  const [dialog, setDialog] = useState<TemplateDialog | null>(null);

  useEffect(() => rememberTemplateFilters(search), [search]);

  const templates = list.data?.pages.flatMap((page) => page.templates) ?? [];
  const filtered = FILTER_KEYS.some((key) => values[key]);
  const connected = status.data?.connected;
  const create = () => onNavigatePage?.(WHATSAPP_NEW_TEMPLATE_PATH);

  function refresh() {
    sync.mutate(undefined, {
      onSuccess: ({ added, updated, removed }) =>
        setNotice?.(
          added + updated + removed
            ? `From Meta: ${formatCount(added)} added, ${formatCount(updated)} updated, ${formatCount(removed)} removed.`
            : "Already up to date with Meta.",
        ),
      onError: (error) => setNotice?.(getApiError(error).message),
    });
  }

  const columns = (
    <div
      aria-hidden="true"
      className={cn(
        "hidden border-y pr-16 pl-7 text-xs font-semibold text-(--muted) @4xl:block",
        dividerClass,
      )}
    >
      <div className={`grid gap-4 py-2 ${templateColumnsClass}`}>
        <span>Template name</span>
        <span>Category</span>
        <span>Language</span>
        <span>Status</span>
        <span>Messages sent</span>
        <span>Messages opened</span>
        <span>Last edited</span>
      </div>
    </div>
  );
  return (
    <>
      <MarketingToolbar
        channel="whatsapp"
        section="templates"
        onNavigatePage={onNavigatePage}
      >
        <Button
          variant="quiet"
          onClick={refresh}
          disabled={sync.isPending || connected === false}
          aria-label="Refresh from Meta"
          title="Refresh from Meta"
          className="w-10 px-0!"
        >
          <Refresh
            size={16}
            weight="bold"
            className={sync.isPending ? "animate-spin" : ""}
          />
        </Button>
        <Button onClick={create}>
          <Plus size={16} weight="bold" />
          Create template
        </Button>
      </MarketingToolbar>
      <section
        aria-label="Message templates"
        className={cn(surfaceClass, "@container min-w-0")}
      >
        {connected ? (
          <AccountLine status={status.data!} />
        ) : status.isPending ? (
          <div className={cn("border-b px-4 py-2.5 sm:px-7", dividerClass)}>
            <Bone className="h-5 w-72 max-w-full" />
          </div>
        ) : null}
        {connected === false && templates.length ? (
          <div className="px-4 pt-3 sm:px-7">
            <NoticeBanner>
              WhatsApp isn’t connected. {NOT_CONNECTED}
            </NoticeBanner>
          </div>
        ) : null}

        <TemplateFilters values={values} onChange={setValues} />

        {list.isPending ? (
          <>
            {columns}
            <RowsSkeleton label="Loading templates" />
          </>
        ) : list.isError ? (
          <LoadFailed
            text="The templates couldn’t load."
            onRetry={() => void list.refetch()}
          />
        ) : templates.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={ChatText}
              title="Nothing matches"
              text="Try other words or fewer filters."
            >
              <Button
                variant="quiet"
                onClick={() =>
                  setValues({ q: "", category: "", language: "", status: "" })
                }
              >
                Clear filters
              </Button>
            </EmptyState>
          ) : connected === false ? (
            <EmptyState
              icon={Plugs}
              title="WhatsApp isn’t connected yet"
              text={`${NOT_CONNECTED} You can write drafts meanwhile.`}
            >
              <Button variant="quiet" onClick={create}>
                Write a draft
              </Button>
            </EmptyState>
          ) : (
            <EmptyState
              icon={ChatText}
              title="Create your first template"
              text="Meta checks it, then you can send it."
            >
              <Button onClick={create}>
                <Plus size={16} weight="bold" />
                Create template
              </Button>
            </EmptyState>
          )
        ) : (
          <>
            {columns}
            <ul className={`m-0 list-none p-0 ${divideClass}`}>
              {templates.map((template) => (
                <TemplateRow
                  key={template.id}
                  template={template}
                  onOpen={() =>
                    onNavigatePage?.(
                      whatsAppTemplatePath(
                        template.id,
                        Boolean(template.deletedAt),
                      ),
                    )
                  }
                  onEdit={() =>
                    onNavigatePage?.(whatsAppTemplateEditPath(template.id))
                  }
                  onUse={() =>
                    onNavigatePage?.(
                      newCampaignPath({
                        channel: "whatsapp",
                        templateId: template.id,
                      }),
                    )
                  }
                  onDialog={setDialog}
                />
              ))}
            </ul>
            <InfiniteListEnd
              hasNextPage={list.hasNextPage}
              isFetchingNextPage={list.isFetchingNextPage}
              fetchNextPage={list.fetchNextPage}
              label="templates"
              loading={<MoreRowsSkeleton label="Loading more templates" />}
            />
            {list.hasNextPage ? null : (
              <p
                className={cn(
                  "m-0 border-t px-4 py-3 text-xs text-(--muted) sm:px-7",
                  dividerClass,
                )}
              >
                {formatCount(templates.length)}{" "}
                {templates.length === 1
                  ? "message template"
                  : "message templates"}{" "}
                shown
              </p>
            )}
          </>
        )}

        <TemplateDialogs
          dialog={dialog}
          onClose={() => setDialog(null)}
          onCreated={(id) => onNavigatePage?.(whatsAppTemplateEditPath(id))}
          onDeleted={(message) => setNotice?.(message)}
          onSent={(message) => setNotice?.(message)}
        />
      </section>
    </>
  );
}
