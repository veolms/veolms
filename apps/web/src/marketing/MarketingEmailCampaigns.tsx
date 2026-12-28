import type {
  MarketingEmailStatus,
  MarketingEmailSummary,
} from "@veolms/contracts";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";

import { Button } from "../components/Button";
import { getApiError } from "../lib/api-error";
import type { NavigateTo } from "../routing/navigation";
import {
  useDeleteMarketingEmail,
  useDuplicateMarketingEmail,
  useMarketingEmails,
} from "../services/marketing";
import { CampaignList, type CampaignItem } from "./campaign/CampaignList";
import {
  EMAIL_CAMPAIGN_STATUSES,
  EMAIL_STATUS_TONES,
  EMAIL_STATUS_WORDS,
  formatCount,
  marketingEmailPath,
  newCampaignPath,
  rateOf,
} from "./marketingHelpers";
import { MarketingOverviewCard } from "./MarketingOverviewCard";
import { MarketingToolbar } from "./MarketingToolbar";
import { EmptyState } from "./marketingUi";
import { useAddressFilters } from "../components/useAddressFilters";

const itemOf = ({ stats, ...email }: MarketingEmailSummary): CampaignItem => ({
  id: email.id,
  name: email.name,
  status: email.status,
  detail: email.subject || "No subject yet",
  scheduledAt: email.scheduledAt,
  startedAt: email.startedAt,
  updatedAt: email.updatedAt,
  stats: email.startedAt
    ? [
        ["Sent", formatCount(stats.sent)],
        ["Opened", rateOf(stats.opened, stats)],
        ["Clicked", rateOf(stats.clicked, stats)],
      ]
    : [],
});

const FILTER_KEYS = ["q", "status"] as const;

/** Email's first part: how it is going, and every campaign. */
export function MarketingEmailCampaigns({
  onNavigatePage,
  setNotice,
}: {
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}) {
  const [values, setValues] = useAddressFilters(FILTER_KEYS);
  const list = useMarketingEmails({
    search: values.q || undefined,
    status: (values.status || undefined) as MarketingEmailStatus | undefined,
  });
  const duplicate = useDuplicateMarketingEmail();
  const remove = useDeleteMarketingEmail();
  const campaigns =
    list.data?.pages.flatMap((page) => page.emails.map(itemOf)) ?? [];
  const notify = (error: unknown) => setNotice?.(getApiError(error).message);
  const open = (id: string) => onNavigatePage?.(marketingEmailPath(id));
  const createButton = (
    <Button
      onClick={() => onNavigatePage?.(newCampaignPath({ channel: "email" }))}
    >
      <Plus size={16} weight="bold" />
      Create campaign
    </Button>
  );
  return (
    <>
      <MarketingToolbar
        channel="email"
        section="campaigns"
        onNavigatePage={onNavigatePage}
      >
        {createButton}
      </MarketingToolbar>
      {list.isPending || campaigns.length || values.q || values.status ? (
        <MarketingOverviewCard channel="email" />
      ) : null}
      <CampaignList
        campaigns={campaigns}
        query={list}
        statuses={EMAIL_CAMPAIGN_STATUSES}
        words={EMAIL_STATUS_WORDS}
        tones={EMAIL_STATUS_TONES}
        search={values.q}
        status={values.status}
        onFilter={setValues}
        empty={
          <EmptyState
            icon={EnvelopeSimple}
            title="Send your first email"
            text="Pick a template, choose who gets it, send it now or later."
          >
            {createButton}
          </EmptyState>
        }
        onOpen={open}
        onDuplicate={(id) =>
          duplicate.mutate(id, {
            onSuccess: (copy) => open(copy.id),
            onError: notify,
          })
        }
        onDelete={({ id, name }) =>
          remove.mutate(id, {
            onSuccess: () => setNotice?.(`Deleted “${name}”.`),
            onError: notify,
          })
        }
      />
    </>
  );
}
