import {
  DEFAULT_MARKETING_PERIOD,
  type MarketingAudience,
} from "@veolms/contracts";
import { useState } from "react";
import { useSearchParams } from "react-router";

import { getApiError } from "../../lib/api-error";
import type { NavigateTo } from "../../routing/navigation";
import { useCreateMarketingEmail } from "../../services/marketing";
import {
  useCreateWhatsAppCampaign,
  useWhatsAppTemplate,
} from "../../services/whatsapp-marketing";
import {
  campaignPathOf,
  campaignsPathOf,
  type MarketingChannel,
} from "../marketingHelpers";
import { MarketingPreview } from "../MarketingPreview";
import {
  EmailTemplateChoices,
  useEmailTemplateContent,
  type EmailTemplateChoice,
} from "../templates/EmailTemplateChoices";
import { previewDraftOf } from "../whatsapp/editor/templateDraft";
import { TemplateChoices } from "../whatsapp/messages/TemplateChoices";
import { WhatsAppPreview } from "../whatsapp/preview/WhatsAppPreview";
import { CampaignFrame, useCampaignStep } from "./CampaignFrame";
import { DetailsStep, type CampaignDetails } from "./DetailsStep";
import { TemplateStep } from "./TemplateStep";

const NOTHING_MISSING: ReadonlySet<never> = new Set();

/**
 * Create campaign: its name, how it goes out and its template. Choosing the
 * template makes the draft, and its own page goes on from there.
 */
export function NewCampaign({
  onNavigatePage,
}: {
  onNavigatePage?: NavigateTo;
}) {
  const [params] = useSearchParams();
  const asked: MarketingChannel =
    params.get("channel") === "whatsapp" ? "whatsapp" : "email";
  // "New campaign" on a template: that one, without asking again.
  const given = params.get("templateId");
  const leads = params.has("leads")
    ? Number(params.get("leads")) || DEFAULT_MARKETING_PERIOD
    : null;

  const [details, setDetails] = useState<CampaignDetails>({
    name: "",
    description: "",
  });
  const [channel, setChannel] = useState(asked);
  const [email, setEmail] = useState<EmailTemplateChoice>(
    given && asked === "email"
      ? { type: "template", id: given }
      : { type: "ready", key: "blank" },
  );
  const [whatsApp, setWhatsApp] = useState(asked === "whatsapp" ? given : null);
  const [opened, goTo] = useCampaignStep(() => "details");
  // A reload forgets the name: ask for it again.
  const step =
    opened === "template" && details.name.trim() ? "template" : "details";

  const createEmail = useCreateMarketingEmail();
  const createWhatsApp = useCreateWhatsAppCampaign();
  const failure =
    channel === "email" ? createEmail.error : createWhatsApp.error;
  const content = useEmailTemplateContent(channel === "email" ? email : null);
  const template = useWhatsAppTemplate(
    channel === "whatsapp" ? whatsApp : null,
  );

  const hasTemplate = given !== null && channel === asked;

  function create() {
    const audience = {
      segment:
        leads === null ? { type: "all" } : { type: "leads", days: leads },
      excludeCourseIds: [],
    } satisfies MarketingAudience;
    const body = {
      name: details.name.trim(),
      description: details.description.trim(),
      audience,
    };
    const open = ({ id }: { id: string }) =>
      onNavigatePage?.(`${campaignPathOf(channel, id)}?step=message`, {
        replace: true,
      });
    if (channel === "email") {
      createEmail.mutate(
        email.type === "ready"
          ? { ...body, template: email.key }
          : { ...body, template: "blank", templateId: email.id },
        { onSuccess: open },
      );
    } else if (whatsApp) {
      createWhatsApp.mutate(
        { ...body, templateId: whatsApp, variables: { values: {} } },
        { onSuccess: open },
      );
    }
  }

  return (
    <CampaignFrame
      title={leads === null ? "Create campaign" : "Follow up your leads"}
      step={step}
      unfinished={NOTHING_MISSING}
      lastStep={step}
      onStep={goTo}
      onLeave={() => onNavigatePage?.(campaignsPathOf(channel))}
      error={failure ? getApiError(failure).message : undefined}
      nextDisabled={
        step === "details"
          ? !details.name.trim()
          : channel === "whatsapp" && !template.data
      }
      nextPending={createEmail.isPending || createWhatsApp.isPending}
      onNext={() =>
        step === "details" && !hasTemplate ? goTo("template") : create()
      }
    >
      {step === "details" ? (
        <DetailsStep
          value={details}
          onChange={(changes) =>
            setDetails((current) => ({ ...current, ...changes }))
          }
          channel={channel}
          onChannel={setChannel}
        />
      ) : channel === "email" ? (
        <TemplateStep
          choices={<EmailTemplateChoices value={email} onChange={setEmail} />}
          preview={content.data ? <MarketingPreview {...content.data} /> : null}
        />
      ) : (
        <TemplateStep
          choices={
            <TemplateChoices
              value={whatsApp}
              onChange={setWhatsApp}
              onNavigatePage={onNavigatePage}
            />
          }
          preview={
            template.data ? (
              <WhatsAppPreview
                draft={previewDraftOf(template.data)}
                headerUrl={template.data.headerMediaUrl}
                className="mx-auto"
              />
            ) : null
          }
        />
      )}
    </CampaignFrame>
  );
}
