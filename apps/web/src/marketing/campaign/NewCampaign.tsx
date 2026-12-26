import {
  DEFAULT_MARKETING_PERIOD,
  type MarketingAudience,
} from "@veolms/contracts";
import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router";

import { getApiError } from "../../lib/api-error";
import { useDeviceDraft } from "../../lib/autosync";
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
import { RestoredNotice } from "../marketingUi";
import {
  BLANK_TEMPLATE,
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

interface FormState extends CampaignDetails {
  channel: MarketingChannel;
  email: EmailTemplateChoice;
  whatsApp: string | null;
}

/** Whether what was kept on the device can fill this form. */
function isForm(kept: FormState): boolean {
  return (
    typeof kept?.name === "string" &&
    typeof kept.description === "string" &&
    (kept.channel === "email" || kept.channel === "whatsapp") &&
    (kept.email?.type === "ready"
      ? typeof kept.email.key === "string"
      : kept.email?.type === "template" && typeof kept.email.id === "string") &&
    (kept.whatsApp === null || typeof kept.whatsApp === "string")
  );
}

/**
 * Create campaign: its name, how it goes out and its template. Choosing the
 * template makes the draft, and its own page goes on from there.
 */
export function NewCampaign({
  onNavigatePage,
}: {
  onNavigatePage?: NavigateTo;
}) {
  const [params, setParams] = useSearchParams();
  const asked: MarketingChannel =
    params.get("channel") === "whatsapp" ? "whatsapp" : "email";
  // "New campaign" on a template: that one, without asking again.
  const given = params.get("templateId");
  const leads = params.has("leads")
    ? Number(params.get("leads")) || DEFAULT_MARKETING_PERIOD
    : null;

  // What the address says wins over what was kept from before.
  const fromAddress: Partial<FormState> = {
    ...(params.has("channel") ? { channel: asked } : {}),
    ...(given && asked === "email"
      ? { email: { type: "template", id: given } }
      : {}),
    ...(given && asked === "whatsapp" ? { whatsApp: given } : {}),
  };
  // Kept on the device until the campaign is made. A follow-up of leads is
  // its own.
  const kept = useDeviceDraft<FormState>({
    key: {
      entity: "new-campaign",
      entityId: leads === null ? "campaign" : `leads-${leads}`,
      scope: "form",
    },
    initialValue: {
      name: "",
      description: "",
      channel: asked,
      email: BLANK_TEMPLATE,
      whatsApp: null,
      ...fromAddress,
    },
    accept: isForm,
  });
  const form: FormState = { ...kept.value, ...fromAddress };
  const { channel, email, whatsApp } = form;
  const patch = (changes: Partial<FormState>) =>
    kept.setValue((current) => ({ ...current, ...fromAddress, ...changes }));

  const [opened, goTo] = useCampaignStep(() => "details");
  // A step past the name needs a name.
  const step =
    opened === "template" && form.name.trim() ? "template" : "details";

  function changeChannel(next: MarketingChannel) {
    patch({ channel: next });
    // The address follows, so a reload keeps the choice.
    setParams(
      (current) => {
        const changed = new URLSearchParams(current);
        changed.set("channel", next);
        changed.delete("templateId");
        return changed;
      },
      { replace: true, preventScrollReset: true },
    );
  }

  const createEmail = useCreateMarketingEmail();
  const createWhatsApp = useCreateWhatsAppCampaign();
  const failure =
    channel === "email" ? createEmail.error : createWhatsApp.error;
  const content = useEmailTemplateContent(channel === "email" ? email : null);
  const template = useWhatsAppTemplate(
    channel === "whatsapp" ? whatsApp : null,
  );

  const hasTemplate = given !== null && channel === asked;

  // A kept template that has since gone, or can't be sent, is let go.
  const emailGone =
    kept.restored &&
    !hasTemplate &&
    email.type === "template" &&
    content.error?.status === 404;
  const whatsAppGone =
    kept.restored &&
    !hasTemplate &&
    whatsApp !== null &&
    (template.error?.status === 404 ||
      (template.data !== undefined && template.data.status !== "approved"));
  useEffect(() => {
    if (emailGone) patch({ email: BLANK_TEMPLATE });
    if (whatsAppGone) patch({ whatsApp: null });
  });

  // Making it can outlast this screen: the copy is forgotten all the same.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function create() {
    const audience = {
      segment:
        leads === null ? { type: "all" } : { type: "leads", days: leads },
      excludeCourseIds: [],
    } satisfies MarketingAudience;
    const body = {
      name: form.name.trim(),
      description: form.description.trim(),
      audience,
    };
    const made =
      channel === "email"
        ? createEmail.mutateAsync(
            email.type === "ready"
              ? { ...body, template: email.key }
              : { ...body, template: "blank", templateId: email.id },
          )
        : whatsApp
          ? createWhatsApp.mutateAsync({
              ...body,
              templateId: whatsApp,
              variables: { values: {} },
            })
          : null;
    made?.then(
      ({ id }) => {
        kept.forget();
        if (!mounted.current) return;
        onNavigatePage?.(`${campaignPathOf(channel, id)}?step=message`, {
          replace: true,
        });
      },
      // Said on screen by the mutation.
      () => undefined,
    );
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
          ? !form.name.trim()
          : channel === "whatsapp" && !template.data
      }
      nextPending={createEmail.isPending || createWhatsApp.isPending}
      onNext={() =>
        step === "details" && !hasTemplate ? goTo("template") : create()
      }
    >
      {kept.restored ? (
        <div className="mb-5">
          <RestoredNotice
            onStartOver={() => {
              kept.startOver();
              goTo("details");
            }}
          />
        </div>
      ) : null}
      {step === "details" ? (
        <DetailsStep
          value={form}
          onChange={patch}
          channel={channel}
          onChannel={changeChannel}
        />
      ) : channel === "email" ? (
        <TemplateStep
          choices={
            <EmailTemplateChoices
              value={email}
              onChange={(next) => patch({ email: next })}
            />
          }
          preview={content.data ? <MarketingPreview {...content.data} /> : null}
        />
      ) : (
        <TemplateStep
          choices={
            <TemplateChoices
              value={whatsApp}
              onChange={(next) => patch({ whatsApp: next })}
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
