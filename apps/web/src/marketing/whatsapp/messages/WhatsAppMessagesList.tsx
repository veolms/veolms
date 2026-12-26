import {
  WHATSAPP_CAMPAIGN_STATUSES,
  type WhatsAppCampaign,
  type WhatsAppCampaignStatus,
} from "@veolms/contracts";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";

import { Button } from "../../../components/Button";
import { getApiError } from "../../../lib/api-error";
import {
  useDeleteWhatsAppCampaign,
  useDuplicateWhatsAppCampaign,
  useWhatsAppCampaigns,
  useWhatsAppStatus,
} from "../../../services/whatsapp-marketing";
import { CampaignList, type CampaignItem } from "../../campaign/CampaignList";
import { newCampaignPath } from "../../marketingHelpers";
import { MarketingOverviewCard } from "../../MarketingOverviewCard";
import { MarketingToolbar } from "../../MarketingToolbar";
import { NoticeBanner } from "../../marketingUi";
import { useAddressFilters } from "../../../components/useAddressFilters";
import {
  CAMPAIGN_STATUS_TONES,
  CAMPAIGN_STATUS_WORDS,
  formatCount,
  whatsAppMessagePath,
} from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import { WhatsAppEasyStart } from "./WhatsAppEasyStart";

const itemOf = ({ counts, ...campaign }: WhatsAppCampaign): CampaignItem => ({
  id: campaign.id,
  name: campaign.name,
  status: campaign.status,
  detail: campaign.templateName,
  scheduledAt: campaign.scheduledAt,
  startedAt: campaign.startedAt,
  updatedAt: campaign.updatedAt,
  stats: campaign.startedAt
    ? [
        ["Sent", formatCount(counts.sent)],
        ["Delivered", formatCount(counts.delivered)],
        ["Read", formatCount(counts.read)],
        ["Clicked", formatCount(counts.clicked)],
      ]
    : [],
});

const FILTER_KEYS = ["q", "status"] as const;

/** WhatsApp's first part: how it is going, and every campaign. */
export function WhatsAppMessagesList({
  onNavigatePage,
  setNotice,
}: WhatsAppScreenProps) {
  const [values, setValues] = useAddressFilters(FILTER_KEYS);
  const status = useWhatsAppStatus();
  const list = useWhatsAppCampaigns({
    search: values.q || undefined,
    status: (values.status || undefined) as WhatsAppCampaignStatus | undefined,
  });
  const duplicate = useDuplicateWhatsAppCampaign();
  const remove = useDeleteWhatsAppCampaign();
  const campaigns =
    list.data?.pages.flatMap((page) => page.campaigns.map(itemOf)) ?? [];
  const notify = (error: unknown) => setNotice?.(getApiError(error).message);
  const open = (id: string) => onNavigatePage?.(whatsAppMessagePath(id));
  const create = () =>
    onNavigatePage?.(newCampaignPath({ channel: "whatsapp" }));
  return (
    <>
      <MarketingToolbar
        channel="whatsapp"
        section="campaigns"
        onNavigatePage={onNavigatePage}
      >
        <Button onClick={create}>
          <Plus size={16} weight="bold" />
          Create campaign
        </Button>
      </MarketingToolbar>
      {status.data && !status.data.sendingEnabled ? (
        <NoticeBanner>
          Sending is switched off. You can still write drafts.
        </NoticeBanner>
      ) : null}
      {list.isPending || campaigns.length || values.q || values.status ? (
        <MarketingOverviewCard channel="whatsapp" />
      ) : null}
      <CampaignList
        campaigns={campaigns}
        query={list}
        statuses={WHATSAPP_CAMPAIGN_STATUSES}
        words={CAMPAIGN_STATUS_WORDS}
        tones={CAMPAIGN_STATUS_TONES}
        search={values.q}
        status={values.status}
        onFilter={setValues}
        empty={
          <WhatsAppEasyStart onStart={create} onNavigatePage={onNavigatePage} />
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
