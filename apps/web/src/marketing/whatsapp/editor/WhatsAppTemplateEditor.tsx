import {
  whatsAppTemplateProblems,
  type WhatsAppTemplateDetail,
  type WhatsAppTemplateDraft,
} from "@veolms/contracts";
import { ArrowSquareOutIcon as External } from "@phosphor-icons/react/ArrowSquareOut";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";

import { Button, buttonClassName } from "../../../components/Button";
import { PageHeading } from "../../../components/PageHeading";
import { getApiError } from "../../../lib/api-error";
import { cn } from "../../../lib/utils";
import {
  useDeleteWhatsAppTemplate,
  useWhatsAppTemplate,
} from "../../../services/whatsapp-marketing";
import { ConfirmActionModal } from "../../../shell/ConfirmActionModal";
import { WorkshopSaveStatus } from "../../../workshops/WorkshopSaveStatus";
import { PreviewCard } from "../preview/PreviewCard";
import { PreviewSheet } from "../preview/PreviewSheet";
import { templatesListPath } from "../templates/listAddress";
import {
  WHATSAPP_NEW_TEMPLATE_PATH,
  rejectionText,
  whatsAppTemplateEditPath,
} from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";
import { newCampaignPath } from "../../marketingHelpers";
import {
  EditorCard,
  ErrorBanner,
  NoticeBanner,
  RestoredNotice,
  dividerClass,
} from "../../marketingUi";
import { StepBar } from "../../StepBar";
import { StepLine } from "../../StepLine";
import { AuthenticationCard } from "./AuthenticationCard";
import { ButtonList } from "./ButtonList";
import { CarouselCard } from "./CarouselCard";
import { ContentCard } from "./ContentCard";
import { IdentityCard } from "./IdentityCard";
import { TemplateSlotsContext } from "./mediaSlots";
import { NameLanguageCard } from "./NameLanguageCard";
import { OfferCard } from "./OfferCard";
import { ProblemsContext, focusField } from "./problems";
import { SetUpStep } from "./SetUpStep";
import { SubmitStep } from "./SubmitStep";
import { fromExample } from "./templateDraft";
import {
  TEMPLATE_TYPES,
  WHATSAPP_MANAGER_URL,
  exampleDraft,
  type TemplateType,
} from "./templateTypes";
import { useTemplateForm } from "./useTemplateForm";
import { ValidityCard } from "./ValidityCard";

type EditorStep = 1 | 2 | 3;

const STEPS = [
  { id: 1, label: "Set up template" },
  { id: 2, label: "Edit template" },
  { id: 3, label: "Submit for Review" },
] as const;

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
  const [, setParams] = useSearchParams();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // A new template's address takes its draft's id, so a reload opens it.
  const form = useTemplateForm(template, step > 1, (id) => {
    // Not after leaving: that would bring the person back here.
    if (!mounted.current) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set("draft", id);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  });
  const { draft, setDraft } = form;
  /** A type that is made in Meta only, while it is the one chosen. */
  const [elsewhere, setElsewhere] = useState<TemplateType | null>(null);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const [card, setCard] = useState<number | null>(0);
  const [failure, setFailure] = useState("");
  const [discarding, setDiscarding] = useState(false);
  /** Counts "Start over": the fields then start afresh. */
  const [restarts, setRestarts] = useState(0);
  const [sentId, setSentId] = useState<string | null>(null);
  // Follows Meta's decision while it is awaited.
  const sent = useWhatsAppTemplate(sentId);
  const remove = useDeleteWhatsAppTemplate();

  const nameTaken = form.isNameTaken();
  const problems = useMemo(() => {
    const found = whatsAppTemplateProblems(draft);
    return nameTaken
      ? [
          ...found,
          {
            field: "name",
            severity: "error" as const,
            message: "Another template has this name in this language.",
          },
        ]
      : found;
  }, [draft, nameTaken]);
  const errors = problems.filter((problem) => problem.severity === "error");
  const context = useMemo(
    () => ({
      problems,
      // Said at once: until it changes, nothing here can be saved.
      touched: nameTaken ? new Set(touched).add("name") : touched,
      showAll,
      touch: (field: string) =>
        setTouched((current) =>
          current.has(field) ? current : new Set(current).add(field),
        ),
    }),
    [problems, touched, showAll, nameTaken],
  );

  const patch = (changes: Partial<WhatsAppTemplateDraft>) =>
    setDraft({ ...draft, ...changes });
  const cardProps = { draft, onChange: patch };
  const type =
    elsewhere ??
    TEMPLATE_TYPES[draft.category].find((item) => item.kind === draft.kind)!;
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

  function showProblem(field: string) {
    setShowAll(true);
    const cardIndex = /^(?:cards|samples\.card)\.(\d+)/u.exec(field)?.[1];
    if (cardIndex) setCard(Number(cardIndex));
    requestAnimationFrame(() => requestAnimationFrame(() => focusField(field)));
  }

  async function submit() {
    setFailure("");
    if (errors[0]) {
      showProblem(errors[0].field);
      return;
    }
    try {
      const saved = await form.send();
      setSentId(saved.id);
      goTo(3);
    } catch (error) {
      if (form.isNameTaken()) showProblem("name");
      else setFailure(getApiError(error).message);
    }
  }

  const toList = () => onNavigatePage?.(templatesListPath());

  /** Saves what is still waiting before the editor goes. */
  function leave() {
    void form.flush().catch(() => undefined);
    toList();
  }

  function leaveUnsaved() {
    form.discard();
    toList();
  }

  async function discard() {
    if (!form.isDraft) {
      form.forgetEdits();
      toList();
      return;
    }
    try {
      // A save on its way would bring the draft back.
      await form.flush().catch(() => undefined);
      form.discard();
      const id = form.savedId();
      if (id) await remove.mutateAsync({ id, allLanguages: false });
      toList();
    } catch (error) {
      setDiscarding(false);
      setFailure(getApiError(error).message);
    }
  }

  const result = sent.data;
  const title = template ? "Edit template" : "Create template";
  return (
    <ProblemsContext.Provider value={context}>
      <TemplateSlotsContext.Provider value={form.fileSlots}>
        <main
          className="mx-auto grid w-full max-w-[1800px] gap-5"
          aria-labelledby="whatsapp-editor-title"
        >
          <header className={cn("grid gap-3 border-b pb-4", dividerClass)}>
            <PageHeading
              id="whatsapp-editor-title"
              title={title}
              onNavigateBack={leave}
            />
            <div className="flex min-h-10 flex-wrap items-center justify-between gap-3">
              <StepLine<EditorStep>
                current={step}
                onStep={goTo}
                steps={STEPS.map((item) => ({
                  ...item,
                  state: item.id < step || step === 3 ? "done" : "todo",
                  // Only back, and not after submitting.
                  open: item.id < step && step < 3,
                }))}
              />
              <div className="flex flex-wrap items-center gap-3">
                {form.isDraft && step === 2 ? (
                  <WorkshopSaveStatus status={form.status} error={form.error} />
                ) : step === 2 && form.hasKeptEdits ? (
                  <p className="m-0 text-[13px] text-(--muted)">
                    Kept on this device until you submit
                  </p>
                ) : null}
                {step === 2 ? (
                  <PreviewSheet draft={draft} activeCard={card} />
                ) : null}
              </div>
            </div>
          </header>

          {step < 3 && form.restoredEdits ? (
            <RestoredNotice
              onStartOver={() => {
                form.forgetEdits();
                setRestarts((count) => count + 1);
              }}
            >
              {form.changedSince
                ? "Your unsaved changes are back. The template has changed since."
                : "Your unsaved changes are back."}
            </RestoredNotice>
          ) : null}

          {step < 3 && editsLeft ? (
            <NoticeBanner>
              {noEditsLeft
                ? "This template has no edits left for now. Meta allows 1 a day and 10 in 30 days."
                : `Edits left: ${editsLeft.today} today, ${editsLeft.month} in these 30 days.`}
              {template?.inUse
                ? ` ${template.inUse === 1 ? "1 campaign uses" : `${template.inUse} campaigns use`} it and will wait while Meta checks your changes.`
                : ""}
            </NoticeBanner>
          ) : null}
          {step < 3 &&
          template?.status === "rejected" &&
          template.rejectionReason ? (
            <ErrorBanner>{rejectionText(template.rejectionReason)}</ErrorBanner>
          ) : null}

          <div className="grid w-full min-w-0 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_22.5rem] xl:gap-9">
            {/* The margins keep a focused field clear of the bottom bar. */}
            <div
              key={restarts}
              className="grid min-w-0 gap-4 [&_:is(input,textarea,button)]:scroll-my-36"
            >
              {step === 1 ? (
                <SetUpStep
                  draft={draft}
                  type={type}
                  locked={!form.isDraft}
                  onChange={setDraft}
                  onType={(next) => setElsewhere(next.kind ? null : next)}
                  onExample={(example) => {
                    setDraft({
                      ...fromExample(example),
                      name: draft.name || example.name,
                      language: draft.language,
                    });
                    setElsewhere(null);
                    goTo(2);
                  }}
                />
              ) : step === 2 ? (
                <>
                  <IdentityCard draft={draft} />
                  <NameLanguageCard {...cardProps} locked={!form.isDraft} />
                  {draft.category === "authentication" ? (
                    <AuthenticationCard {...cardProps} />
                  ) : (
                    <>
                      <ContentCard {...cardProps} />
                      {draft.kind === "limited_time_offer" ? (
                        <OfferCard {...cardProps} />
                      ) : null}
                      {draft.kind === "carousel" ? (
                        <CarouselCard
                          {...cardProps}
                          active={card}
                          onActive={setCard}
                        />
                      ) : (
                        <EditorCard
                          title="Buttons"
                          optional={draft.kind === "standard"}
                          description={
                            draft.kind === "standard"
                              ? "Up to ten. More than three show as a list."
                              : undefined
                          }
                        >
                          <ButtonList
                            kind={draft.kind}
                            path="buttons"
                            buttons={draft.buttons}
                            onChange={(buttons) => patch({ buttons })}
                          />
                        </EditorCard>
                      )}
                    </>
                  )}
                  {draft.category === "marketing" ? null : (
                    <ValidityCard {...cardProps} />
                  )}
                </>
              ) : result ? (
                <SubmitStep draft={draft} template={result} />
              ) : null}
            </div>
            {step === 1 ? (
              <PreviewCard
                draft={exampleDraft(draft.category, type)}
                className="xl:sticky xl:top-4"
              >
                <PreviewNote title="This template is good for">
                  {type.goodFor}
                </PreviewNote>
                <PreviewNote title="Template areas that you can customise">
                  {type.areas}
                </PreviewNote>
              </PreviewCard>
            ) : (
              <PreviewCard
                draft={draft}
                activeCard={card}
                className={cn(
                  "xl:sticky xl:top-4",
                  step === 2 && "hidden xl:block",
                )}
              />
            )}
          </div>

          <StepBar error={failure}>
            {step === 3 ? (
              <>
                <Button
                  variant="quiet"
                  className="mr-auto"
                  onClick={() =>
                    result?.status === "rejected" && sentId
                      ? onNavigatePage?.(whatsAppTemplateEditPath(sentId))
                      : onNavigatePage?.(
                          `${WHATSAPP_NEW_TEMPLATE_PATH}?again=${sentId}`,
                        )
                  }
                >
                  {result?.status === "rejected"
                    ? "Edit template"
                    : "Create another"}
                </Button>
                {result?.status === "approved" ? (
                  <Button
                    variant="helper"
                    onClick={() =>
                      onNavigatePage?.(
                        newCampaignPath({
                          channel: "whatsapp",
                          templateId: result.id,
                        }),
                      )
                    }
                  >
                    Use in a campaign
                  </Button>
                ) : null}
                <Button onClick={toList}>Done</Button>
              </>
            ) : (
              <>
                <Button
                  variant="quiet"
                  className="mr-auto"
                  onClick={() =>
                    form.isSaved || !form.isDraft
                      ? setDiscarding(true)
                      : leaveUnsaved()
                  }
                >
                  Discard
                </Button>
                {step === 2 ? (
                  <>
                    <Button variant="quiet" onClick={() => goTo(1)}>
                      Previous
                    </Button>
                    <Button
                      onClick={() => void submit()}
                      disabled={form.isSending || noEditsLeft}
                      aria-busy={form.isSending}
                    >
                      {form.isSending ? "Submitting…" : "Submit for Review"}
                    </Button>
                  </>
                ) : elsewhere ? (
                  <a
                    href={WHATSAPP_MANAGER_URL}
                    target="_blank"
                    rel="noreferrer"
                    className={buttonClassName()}
                  >
                    Open WhatsApp Manager
                    <External size={16} weight="bold" aria-hidden="true" />
                  </a>
                ) : (
                  <Button onClick={() => goTo(2)}>Next</Button>
                )}
              </>
            )}
          </StepBar>

          <ConfirmActionModal
            id="whatsapp-template-discard"
            isOpen={discarding}
            isPending={remove.isPending}
            onClose={() => setDiscarding(false)}
            onConfirm={() => void discard()}
            icon={Trash}
            tone="danger"
            title={form.isDraft ? "Discard this template?" : "Discard changes?"}
            description={
              form.isDraft
                ? "Everything you wrote in it is deleted."
                : "The template stays as it is in Meta."
            }
            cancelLabel="Keep editing"
            confirmLabel="Discard"
            pendingLabel="Discarding…"
          />
        </main>
      </TemplateSlotsContext.Provider>
    </ProblemsContext.Provider>
  );
}

function PreviewNote({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <h3 className="m-0 text-[15px] leading-5 font-bold text-(--text)">
        {title}
      </h3>
      <p className="mt-2 mb-0 text-sm leading-5 text-(--text)">{children}</p>
    </div>
  );
}
