import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import {
  marketingAutomationKeySchema,
  type MarketingAutomationKey,
  type MarketingEmail,
} from "@veolms/contracts";
import { EnvelopeSimpleIcon as EnvelopeSimple } from "@phosphor-icons/react/EnvelopeSimple";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { WhatsappLogoIcon as WhatsappLogo } from "@phosphor-icons/react/WhatsappLogo";
import { Button } from "../components/Button";
import { PanelSlotContext } from "../components/PanelSlot";
import { PageHeading } from "../components/PageHeading";
import { PageTabs } from "../components/PageTabs";
import { getApiError } from "../lib/api-error";
import { cn } from "../lib/utils";
import type { NavigateTo } from "../routing/navigation";
import { useCurrentUser } from "../services/auth";
import { useCapabilities } from "../services/authorization";
import {
  useMarketingEmail,
  useOpenMarketingAutomation,
} from "../services/marketing";
import { useAuthStore } from "../store/auth.store";
import { EmailCampaignEditor } from "./campaign/EmailCampaignEditor";
import { MarketingAutomationEditor } from "./MarketingAutomationEditor";
import { MarketingAutomations } from "./MarketingAutomations";
import { MarketingEmailCampaigns } from "./MarketingEmailCampaigns";
import { MarketingLeads } from "./MarketingLeads";
import { MarketingSentEmail } from "./MarketingSentEmail";
import {
  MARKETING_LINKS_PATH,
  MARKETING_PATH,
  marketingViewOf,
  type MarketingChannel,
} from "./marketingHelpers";
import {
  EditorSkeleton,
  ListSkeleton,
  MarketingPageSkeleton,
  RowsSkeleton,
} from "./MarketingSkeletons";
import { dividerClass } from "./marketingUi";
import { EmailTemplateEditor } from "./templates/EmailTemplateEditor";
import { EmailTemplatesList } from "./templates/EmailTemplatesList";
import { WHATSAPP_PATH, whatsAppViewOf } from "./whatsapp/whatsappHelpers";

const WhatsAppMarketing = lazy(() =>
  import("./whatsapp/WhatsAppMarketing").then((module) => ({
    default: module.WhatsAppMarketing,
  })),
);

// It shows WhatsApp's templates too.
const NewCampaign = lazy(() =>
  import("./campaign/NewCampaign").then((module) => ({
    default: module.NewCampaign,
  })),
);

// The charts are a big download.
const MarketingAnalytics = lazy(() =>
  import("./MarketingAnalytics").then((module) => ({
    default: module.MarketingAnalytics,
  })),
);

// The same manager as Settings > Links.
const LinksManager = lazy(() =>
  import("../settings/links/LinksManager").then((module) => ({
    default: module.LinksManager,
  })),
);

const TAB_PATHS: Record<MarketingChannel | "links", string> = {
  email: MARKETING_PATH,
  whatsapp: WHATSAPP_PATH,
  links: MARKETING_LINKS_PATH,
};

export interface MarketingPageProps {
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

function AccessDenied({ onNavigatePage }: { onNavigatePage?: NavigateTo }) {
  return (
    <main className="mx-auto grid w-full max-w-xl place-items-center py-16 text-center">
      <span className="flex size-12 items-center justify-center rounded-2xl bg-(--accent)/10 text-(--accent)">
        <LockSimple size={24} weight="bold" />
      </span>
      <h1 className="mt-4 mb-0 text-xl font-bold text-(--text)">
        Marketing is for the academy’s admins
      </h1>
      <p className="mt-2 mb-0 text-sm leading-6 text-(--muted)">
        Ask an admin for the marketing permission if you need it.
      </p>
      <div className="mt-5">
        <Button variant="quiet" onClick={() => onNavigatePage?.("/")}>
          Go home
        </Button>
      </div>
    </main>
  );
}

function NotFound({
  text,
  onNavigatePage,
}: {
  text: string;
  onNavigatePage?: NavigateTo;
}) {
  return (
    <main className="grid place-items-center py-20 text-center">
      <p className="m-0 text-sm text-(--muted)">{text}</p>
      <div className="mt-4">
        <Button
          variant="quiet"
          onClick={() => onNavigatePage?.(MARKETING_PATH)}
        >
          Back to campaigns
        </Button>
      </div>
    </main>
  );
}

function EmailView({
  id,
  onNavigatePage,
  setNotice,
}: MarketingPageProps & { id: string }) {
  const query = useMarketingEmail(id);
  if (query.isLoading) return <EditorSkeleton label="Loading email" />;
  if (!query.data) {
    return (
      <NotFound
        text="This email was not found. It may have been deleted."
        onNavigatePage={onNavigatePage}
      />
    );
  }
  const email: MarketingEmail = query.data;
  if (email.kind === "broadcast" && email.status === "draft") {
    return (
      <EmailCampaignEditor
        key={email.id}
        email={email}
        onNavigatePage={onNavigatePage}
        setNotice={setNotice}
      />
    );
  }
  if (email.kind === "automation" && email.automationKey) {
    return (
      <AutomationView
        automationKey={email.automationKey}
        step={email.step === 2 ? 2 : 1}
        onNavigatePage={onNavigatePage}
        setNotice={setNotice}
      />
    );
  }
  return (
    <MarketingSentEmail
      email={email}
      onNavigatePage={onNavigatePage}
      setNotice={setNotice}
    />
  );
}

function AutomationView({
  automationKey,
  step = 1,
  onNavigatePage,
  setNotice,
}: MarketingPageProps & {
  automationKey: MarketingAutomationKey;
  step?: 1 | 2;
}) {
  const open = useOpenMarketingAutomation();
  const [emailId, setEmailId] = useState<string | null>(null);
  const requested = useRef<string | null>(null);
  useEffect(() => {
    const wanted = `${automationKey}:${step}`;
    if (requested.current === wanted) return;
    requested.current = wanted;
    setEmailId(null);
    open.mutate(
      { key: automationKey, step },
      { onSuccess: (email) => setEmailId(email.id) },
    );
  }, [automationKey, step, open]);
  const query = useMarketingEmail(emailId);
  if (open.isError) {
    return (
      <main className="grid place-items-center py-20 text-center">
        <p className="m-0 text-sm text-(--muted)">
          {getApiError(open.error).message}
        </p>
      </main>
    );
  }
  if (!query.data) return <EditorSkeleton label="Loading automation" />;
  return (
    <MarketingAutomationEditor
      key={query.data.id}
      email={query.data}
      automationKey={automationKey}
      onNavigatePage={onNavigatePage}
      setNotice={setNotice}
    />
  );
}

/** The address of a new campaign without its step, which changes in place. */
function newCampaignKey(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("step");
  // Changed by the form itself: the form stays.
  params.delete("channel");
  params.delete("templateId");
  return params.toString();
}

/**
 * Marketing, a tab per channel and one for links (`/marketing/links`). Email: campaigns (`/marketing`), automations,
 * templates and leads. WhatsApp (`/marketing/whatsapp`): campaigns, templates
 * and leads. One campaign, automation or template is a page of its own.
 */
export function MarketingPage({
  onNavigatePage,
  setNotice,
}: MarketingPageProps) {
  const { pathname, search } = useLocation();
  const { data: authUser, isFetched } = useCurrentUser();
  const storeUser = useAuthStore((state) => state.user);
  const user = isFetched ? authUser : storeUser;
  const { can, isLoading: capabilitiesLoading } = useCapabilities({
    enabled: Boolean(user),
  });
  const view = marketingViewOf(pathname);
  const [panelSlot, setPanelSlot] = useState<HTMLElement | null>(null);

  if ((!storeUser && !isFetched) || (user && capabilitiesLoading)) {
    return <MarketingPageSkeleton />;
  }
  if (!user || !can("marketing.manage"))
    return <AccessDenied onNavigatePage={onNavigatePage} />;

  if (view.kind === "email") {
    return (
      <EmailView
        id={view.id}
        onNavigatePage={onNavigatePage}
        setNotice={setNotice}
      />
    );
  }
  if (view.kind === "automation") {
    const key = marketingAutomationKeySchema.safeParse(view.key);
    if (!key.success) {
      return (
        <NotFound
          text="This automation was not found."
          onNavigatePage={onNavigatePage}
        />
      );
    }
    return (
      <AutomationView
        automationKey={key.data}
        step={
          key.data === "checkout_reminder" &&
          new URLSearchParams(search).get("step") === "2"
            ? 2
            : 1
        }
        onNavigatePage={onNavigatePage}
        setNotice={setNotice}
      />
    );
  }

  if (view.kind === "template") {
    return (
      <EmailTemplateEditor
        id={view.id}
        onNavigatePage={onNavigatePage}
        setNotice={setNotice}
      />
    );
  }
  if (view.kind === "analytics") {
    return (
      <Suspense fallback={<MarketingPageSkeleton />}>
        <MarketingAnalytics onNavigatePage={onNavigatePage} />
      </Suspense>
    );
  }
  if (view.kind === "new-campaign") {
    return (
      <Suspense fallback={<EditorSkeleton label="Loading" />}>
        {/* Another way in ("Follow up", a template) starts it over. */}
        <NewCampaign
          key={newCampaignKey(search)}
          onNavigatePage={onNavigatePage}
        />
      </Suspense>
    );
  }

  const whatsApp = view.kind === "whatsapp" ? whatsAppViewOf(pathname) : null;
  const whatsAppScreen = whatsApp ? (
    <Suspense
      fallback={
        whatsApp.kind === "messages" || whatsApp.kind === "templates" ? (
          <ListSkeleton results={whatsApp.kind === "messages"} />
        ) : (
          <EditorSkeleton label="Loading WhatsApp" />
        )
      }
    >
      <WhatsAppMarketing
        onNavigatePage={onNavigatePage}
        setNotice={setNotice}
      />
    </Suspense>
  ) : null;
  // One campaign or template is a page of its own, without the tabs.
  if (whatsApp && !["messages", "templates", "leads"].includes(whatsApp.kind)) {
    return whatsAppScreen;
  }
  const channel: MarketingChannel = whatsApp ? "whatsapp" : "email";
  const tab = view.kind === "links" ? "links" : channel;
  const screen = { onNavigatePage, setNotice };

  return (
    <main
      className="mx-auto grid w-full max-w-[1800px] gap-5"
      aria-labelledby="marketing-page-title"
    >
      <header
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 border-b pt-2 pb-4 sm:pt-0",
          dividerClass,
        )}
      >
        <PageHeading id="marketing-page-title" title="Marketing" />
        <PageTabs
          label="Marketing"
          value={tab}
          tabs={[
            { value: "email", label: "Email", Icon: EnvelopeSimple },
            { value: "whatsapp", label: "WhatsApp", Icon: WhatsappLogo },
            ...(can("link.manage")
              ? [
                  {
                    value: "links" as const,
                    label: "Links",
                    Icon: LinkSimple,
                  },
                ]
              : []),
          ]}
          onChange={(next) => onNavigatePage?.(TAB_PATHS[next])}
        />
      </header>
      {view.kind === "links" ? (
        <PanelSlotContext value={panelSlot}>
          <Suspense fallback={<RowsSkeleton label="Loading links" />}>
            <LinksManager isAuthenticated />
          </Suspense>
        </PanelSlotContext>
      ) : view.kind === "leads" || whatsApp?.kind === "leads" ? (
        <MarketingLeads
          key={channel}
          channel={channel}
          onNavigatePage={onNavigatePage}
        />
      ) : whatsAppScreen ? (
        whatsAppScreen
      ) : view.kind === "automations" ? (
        <MarketingAutomations {...screen} />
      ) : view.kind === "templates" ? (
        <EmailTemplatesList {...screen} />
      ) : (
        <MarketingEmailCampaigns {...screen} />
      )}
      <div ref={setPanelSlot} className="contents" />
    </main>
  );
}
