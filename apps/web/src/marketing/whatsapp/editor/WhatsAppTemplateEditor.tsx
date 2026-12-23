import {
  whatsAppTemplateProblems,
  type WhatsAppTemplateDetail,
  type WhatsAppTemplateDraft,
} from "@veolms/contracts";
import { useMemo, useState } from "react";

import { Button } from "../../../components/Button";
import { PageHeading } from "../../../components/PageHeading";
import { getApiError } from "../../../lib/api-error";
import { cn } from "../../../lib/utils";
import { WorkshopSaveStatus } from "../../../workshops/WorkshopSaveStatus";
import { PreviewSheet } from "../preview/PreviewSheet";
import { WhatsAppPreview } from "../preview/WhatsAppPreview";
import { templatesListPath } from "../templates/listAddress";
import { rejectionText } from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import {
  EditorCard,
  ErrorBanner,
  NoticeBanner,
  dividerClass,
} from "../whatsappUi";
import { AuthenticationCard } from "./AuthenticationCard";
import { ButtonList } from "./ButtonList";
import { CarouselCard } from "./CarouselCard";
import { ContentCard } from "./ContentCard";
import { NameLanguageCard } from "./NameLanguageCard";
import { OfferCard } from "./OfferCard";
import { ProblemsContext, focusField } from "./problems";
import { SamplesCard } from "./SamplesCard";
import { SetUpStep } from "./SetUpStep";
import { StepLine, type EditorStep } from "./StepLine";
import { SubmitStep } from "./SubmitStep";
import { useTemplateForm } from "./useTemplateForm";
import { ValidityCard } from "./ValidityCard";

/** Create or edit a template, in Meta's three steps. */
export function WhatsAppTemplateEditor({
  template,
  onNavigatePage,
  setNotice,
}: WhatsAppScreenProps & {
  /** Null for a new template. */
  template: WhatsAppTemplateDetail | null;
}) {
  const [step, setStep] = useState<EditorStep>(template ? 2 : 1);
  const form = useTemplateForm(template, step > 1);
  const { draft, setDraft } = form;
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const [card, setCard] = useState(0);
  const [failure, setFailure] = useState("");
  const [rejection, setRejection] = useState<string | null>(null);
  const problems = useMemo(() => whatsAppTemplateProblems(draft), [draft]);
  const errors = problems.filter((problem) => problem.severity === "error");
  const context = useMemo(
    () => ({
      problems,
      touched,
      showAll,
      touch: (field: string) =>
        setTouched((current) =>
          current.has(field) ? current : new Set(current).add(field),
        ),
    }),
    [problems, touched, showAll],
  );

  const patch = (changes: Partial<WhatsAppTemplateDraft>) =>
    setDraft({ ...draft, ...changes });
  const cardProps = { draft, onChange: patch };
  const authentication = draft.category === "authentication";
  const editsLeft = template?.editsLeft ?? null;
  const noEditsLeft = editsLeft
    ? editsLeft.today < 1 || editsLeft.month < 1
    : false;

  function goTo(next: EditorStep) {
    setStep(next);
    setFailure("");
    // The page scrolls inside its frame, not the window.
    document.getElementById("courses-main-scrollport")?.scrollTo({ top: 0 });
    // The draft is made as soon as step 2 opens.
    if (next === 2) requestAnimationFrame(() => void form.flush());
  }

  function showFirstProblem() {
    const first = errors[0];
    if (!first) return;
    setShowAll(true);
    const cardIndex = /^cards\.(\d+)/u.exec(first.field)?.[1];
    if (cardIndex) setCard(Number(cardIndex));
    requestAnimationFrame(() =>
      requestAnimationFrame(() => focusField(first.field)),
    );
  }

  function next() {
    if (step === 1) goTo(2);
    else if (errors.length) showFirstProblem();
    else {
      void form.flush().catch(() => undefined);
      goTo(3);
    }
  }

  async function submit() {
    setFailure("");
    setRejection(null);
    if (errors.length) {
      setStep(2);
      showFirstProblem();
      return;
    }
    try {
      const saved = await form.send();
      if (saved.status === "rejected") {
        setRejection(saved.rejectionReason ?? "");
        return;
      }
      setNotice?.("Sent to Meta for review.");
      onNavigatePage?.(templatesListPath());
    } catch (error) {
      setFailure(getApiError(error).message);
    }
  }

  /** Saves what is still waiting before the editor goes. */
  function leave() {
    void form.flush().catch(() => undefined);
    onNavigatePage?.(templatesListPath());
  }

  function back() {
    if (step > 1) goTo((step - 1) as EditorStep);
    else if (form.isSaved) leave();
    else {
      form.discard();
      onNavigatePage?.(templatesListPath());
    }
  }

  return (
    <ProblemsContext.Provider value={context}>
      <main
        className="mx-auto grid w-full max-w-[1800px] gap-5"
        aria-labelledby="whatsapp-editor-title"
      >
        <header className={cn("grid gap-4 border-b pb-4", dividerClass)}>
          <PageHeading
            id="whatsapp-editor-title"
            title={template ? "Edit template" : "Create template"}
            description="Write your message, then send it to Meta to be checked."
            onNavigateBack={leave}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <StepLine step={step} onStep={goTo} />
            <div className="flex flex-wrap items-center gap-3">
              {form.isDraft && step > 1 ? (
                <WorkshopSaveStatus status={form.status} error={form.error} />
              ) : null}
              {step === 3 ? null : <PreviewSheet draft={draft} />}
            </div>
          </div>
        </header>

        {editsLeft ? (
          <NoticeBanner>
            {noEditsLeft
              ? "This template has no edits left for now. Meta allows 1 a day and 10 in 30 days."
              : `Edits left: ${editsLeft.today} today, ${editsLeft.month} in these 30 days. Changes are sent only when you submit.`}
          </NoticeBanner>
        ) : null}
        {template?.status === "rejected" && template.rejectionReason ? (
          <ErrorBanner>{rejectionText(template.rejectionReason)}</ErrorBanner>
        ) : null}

        <div className="grid w-full min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(360px,0.6fr)]">
          <div className="grid min-w-0 gap-5">
            {step === 1 ? (
              <SetUpStep
                draft={draft}
                locked={!form.isDraft}
                onChange={setDraft}
                onExample={(example) => {
                  setDraft({
                    ...example,
                    name: draft.name || example.name,
                    language: draft.language,
                  });
                  goTo(2);
                }}
              />
            ) : step === 2 ? (
              <>
                <NameLanguageCard {...cardProps} locked={!form.isDraft} />
                {authentication ? (
                  <AuthenticationCard {...cardProps} />
                ) : (
                  <>
                    <ContentCard {...cardProps} />
                    <SamplesCard {...cardProps} />
                    {draft.kind === "carousel" ? (
                      <CarouselCard
                        {...cardProps}
                        active={card}
                        onActive={setCard}
                      />
                    ) : (
                      <EditorCard
                        title="Buttons"
                        description="Optional. Let people reply or take an action."
                      >
                        <ButtonList
                          kind={draft.kind}
                          format={draft.parameterFormat}
                          path="buttons"
                          buttons={draft.buttons}
                          onChange={(buttons) => patch({ buttons })}
                        />
                      </EditorCard>
                    )}
                    {draft.kind === "limited_time_offer" ? (
                      <OfferCard {...cardProps} />
                    ) : null}
                  </>
                )}
                {draft.category === "marketing" ? null : (
                  <ValidityCard {...cardProps} />
                )}
              </>
            ) : (
              <SubmitStep draft={draft} rejection={rejection} />
            )}
          </div>
          {step === 3 ? null : (
            <aside
              aria-label="Preview"
              className="hidden min-w-0 justify-items-center gap-2 xl:sticky xl:top-4 xl:grid"
            >
              <h2 className="m-0 text-sm font-bold text-(--text)">
                Template preview
              </h2>
              <WhatsAppPreview draft={draft} />
            </aside>
          )}
        </div>

        {failure ? <ErrorBanner>{failure}</ErrorBanner> : null}
        <footer
          className={cn(
            "sticky bottom-[calc(0.625rem-var(--application-page-block-end,0px))] z-10 flex items-center justify-between gap-3 rounded-xl border bg-(--card-surface,var(--surface)) px-3 py-3 shadow-(--card-shadow) sm:px-5",
            dividerClass,
          )}
        >
          <Button variant="quiet" onClick={back}>
            {step > 1 || form.isSaved ? "Back" : "Discard"}
          </Button>
          {step === 3 ? (
            <Button
              onClick={() => void submit()}
              disabled={form.isSending || noEditsLeft}
              aria-busy={form.isSending}
            >
              {form.isSending ? "Submitting…" : "Submit for review"}
            </Button>
          ) : (
            <Button onClick={next}>Next</Button>
          )}
        </footer>
      </main>
    </ProblemsContext.Provider>
  );
}
