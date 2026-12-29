import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import {
  LEGAL_PAGE_LIMITS,
  type LegalPage,
  type LegalPageContent,
  type LegalPageSlug,
} from "@veolms/contracts";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { Button } from "../../components/Button";
import { TimeAgo } from "../../components/TimeAgo";
import { CourseDescriptionEditor } from "../../courses/CourseDescriptionEditor";
import {
  SettingsSection,
  TextField,
  surfaceClass,
} from "../../home-page-settings/homePageSettingsControls";
import { useUnsavedOnPage } from "../../editing/PageUnsaved";
import {
  legalDocumentFromPage,
  parseLegalMarkdown,
} from "../../legal/legalMarkdown";
import { LegalArticle } from "../../legal/LegalPageLayout";
import { getApiError } from "../../lib/api-error";
import {
  legalPagesService,
  useSaveLegalPage,
} from "../../services/legal-pages";
import { askFirst } from "../../shell/askFirst";

type Draft = LegalPageContent;

const FIELDS = [
  "title",
  "description",
  "heading",
  "effective",
  "markdown",
] as const;

function sameDraft(a: Draft, b: Draft) {
  return FIELDS.every((field) => a[field].trim() === b[field].trim());
}

/**
 * One legal page's text: the browser title and meta description, the
 * heading and effective date, and the body in Markdown, written in one tab
 * and read back in the other exactly as the page will show it.
 */
export function LegalPageForm({
  slug,
  name,
  builtIn,
  isGeneral,
  saved,
  unsavedRef,
  setNotice,
}: {
  slug: LegalPageSlug;
  name: string;
  /** What the page says while no text is saved. */
  builtIn: LegalPageContent;
  /** That text is one for any academy, not this site's own. */
  isGeneral: boolean;
  saved: LegalPage | null;
  /** Says whether something typed here is not saved. */
  unsavedRef: RefObject<boolean>;
  setNotice?: (message: string) => void;
}) {
  const savedDraft = useMemo<Draft | null>(
    () =>
      saved
        ? {
            title: saved.title,
            description: saved.description,
            heading: saved.heading,
            effective: saved.effective,
            markdown: saved.markdown,
          }
        : null,
    [saved],
  );

  return (
    <LegalPageDraftForm
      slug={slug}
      name={name}
      start={savedDraft ?? builtIn}
      isGeneral={isGeneral}
      saved={saved}
      unsavedRef={unsavedRef}
      setNotice={setNotice}
    />
  );
}

function LegalPageDraftForm({
  slug,
  name,
  start,
  isGeneral,
  saved,
  unsavedRef,
  setNotice,
}: {
  slug: LegalPageSlug;
  name: string;
  start: Draft;
  isGeneral: boolean;
  saved: LegalPage | null;
  /** Says whether something typed here is not saved. */
  unsavedRef: RefObject<boolean>;
  setNotice?: (message: string) => void;
}) {
  const [draft, setDraft] = useState<Draft>(start);
  const [mode, setMode] = useState<"write" | "preview">("write");
  const [confirmReset, setConfirmReset] = useState(false);
  const save = useSaveLegalPage();

  // A save moves the starting point: what was typed while it ran stays, as
  // unsaved text on top of it. A reset replaces everything. The default text
  // follows the academy's name until something is typed.
  const [draftStart, setDraftStart] = useState(start);
  const [wasSaved, setWasSaved] = useState(saved !== null);
  // When the text this draft was written on was saved: only a save from here
  // moves it on, another admin's does not.
  const [basedOn, setBasedOn] = useState(saved?.updatedAt ?? null);
  const [checking, setChecking] = useState(false);
  const saving = checking || save.isPending;
  if (draftStart !== start) {
    setDraftStart(start);
    setWasSaved(saved !== null);
    if ((wasSaved && !saved) || sameDraft(draft, draftStart)) {
      setDraft(start);
      setBasedOn(saved?.updatedAt ?? null);
    }
  }

  // Only a refusal is cleared: resetting a save still running would lose its
  // answer.
  const clearSaveError = () => {
    if (save.isError) save.reset();
  };

  const isDirty = !sameDraft(draft, start);
  useUnsavedOnPage(isDirty || saving);
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    unsavedRef.current = isDirty;
    return () => {
      unsavedRef.current = false;
    };
  }, [isDirty, unsavedRef]);

  // The preview and the anchor checks follow the text a moment behind the
  // typing, so a long page stays quick to edit.
  const deferredMarkdown = useDeferredValue(draft.markdown);
  const parsed = useMemo(
    () => parseLegalMarkdown(deferredMarkdown),
    [deferredMarkdown],
  );
  const missing = FIELDS.filter(
    (field) => field !== "effective" && !draft[field].trim(),
  );
  const problem =
    missing.length > 0
      ? "Fill in the title, description, heading and text."
      : (parsed.problems[0] ?? null);
  const saveError = save.isError ? getApiError(save.error).message : null;

  const set = (field: keyof Draft) => (value: string) => {
    clearSaveError();
    setConfirmReset(false);
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const publish = () =>
    save.mutate(
      { slug, content: draft },
      {
        onSuccess: ({ page }) => {
          setBasedOn(page?.updatedAt ?? null);
          setNotice?.(
            `${name} saved. The public page shows it once the rebuild below finishes.`,
          );
        },
      },
    );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (problem || !isDirty || saving) return;
    clearSaveError();
    setChecking(true);
    // Only compared, not shown: the typed text stays as it is.
    const latest = await legalPagesService.listPages().then(
      ({ pages }) => pages.find((page) => page.slug === slug) ?? null,
      () => saved,
    );
    if (!mountedRef.current) return;
    setChecking(false);
    if ((latest?.updatedAt ?? null) === basedOn) {
      publish();
      return;
    }
    askFirst(
      {
        title: "Replace their version?",
        description:
          "Someone else changed this page since you opened it. Saving replaces their version with yours.",
        confirmLabel: "Save mine",
      },
      publish,
    );
  };

  const reset = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      return;
    }
    save.mutate(
      { slug, content: null },
      {
        onSuccess: () => {
          setConfirmReset(false);
          setNotice?.(
            `${name} uses the default text again once the rebuild below finishes.`,
          );
        },
      },
    );
  };

  const previewDocument = useMemo(
    () =>
      legalDocumentFromPage(
        { path: `/${slug}` },
        { ...draft, markdown: deferredMarkdown },
        parsed,
      ),
    [slug, draft, deferredMarkdown, parsed],
  );

  const tabClass = (active: boolean) =>
    `flex cursor-pointer items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-[0.82rem] font-bold transition-colors ${
      active
        ? "border-(--accent) text-(--accent-ink,var(--accent))"
        : "border-transparent text-(--muted) hover:text-(--text)"
    }`;

  return (
    <form
      onSubmit={(event) => void submit(event)}
      className="grid gap-4"
      noValidate
    >
      {saved ? (
        <p className="text-sm text-(--muted)">
          Showing the text saved here, changed{" "}
          <TimeAgo value={saved.updatedAt} />.
        </p>
      ) : !isGeneral ? (
        <p className="text-sm text-(--muted)">
          Showing the built-in text. Saving here replaces it.
        </p>
      ) : (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-sm text-(--text)">
          <strong>This page shows a general default text.</strong> It is not
          legal advice. Check every statement, change what does not fit your
          academy, and save your own version.
        </p>
      )}

      <SettingsSection
        id={`platform-legal-${slug}-search-heading`}
        title="Search and browser tab"
        description="What search engines and the browser tab show for this page."
      >
        <TextField
          id={`platform-legal-${slug}-title`}
          label="Page title"
          value={draft.title}
          onChange={set("title")}
          maxLength={LEGAL_PAGE_LIMITS.title}
          required
        />
        <TextField
          id={`platform-legal-${slug}-description`}
          label="Meta description"
          value={draft.description}
          onChange={set("description")}
          maxLength={LEGAL_PAGE_LIMITS.description}
          multiline
          required
          hint="Shown under the title in search results. Around 150 characters reads best."
        />
        <div className="min-w-0 overflow-hidden rounded-xl border border-(--border) p-3.5">
          <p className="text-xs font-medium text-(--muted)">
            Search result preview
          </p>
          <p className="mt-1.5 truncate text-[15px] font-semibold text-(--accent-ink,var(--accent))">
            {draft.title || "Page title"}
          </p>
          <p className="truncate text-xs text-(--muted)">
            {window.location.host}/{slug}
          </p>
          <p className="mt-1 line-clamp-2 text-[13px] text-(--text-secondary)">
            {draft.description}
          </p>
        </div>
      </SettingsSection>

      <SettingsSection
        id={`platform-legal-${slug}-page-heading`}
        title="Page"
        description="The heading at the top of the page and the date under it."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id={`platform-legal-${slug}-heading`}
            label="Heading"
            value={draft.heading}
            onChange={set("heading")}
            maxLength={LEGAL_PAGE_LIMITS.heading}
            required
          />
          <TextField
            id={`platform-legal-${slug}-effective`}
            label="Effective date line"
            value={draft.effective}
            onChange={set("effective")}
            maxLength={LEGAL_PAGE_LIMITS.effective}
            placeholder="Effective date: November 27, 2026"
            hint="Leave empty to show no date."
          />
        </div>
      </SettingsSection>

      <section
        aria-label={`${name} text`}
        className={`${surfaceClass} flex flex-col overflow-hidden`}
      >
        <div
          role="tablist"
          aria-label="Page text"
          className="flex items-center border-b border-(--border) px-3"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "write"}
            onClick={() => setMode("write")}
            className={tabClass(mode === "write")}
          >
            <PencilSimple size={15} weight="bold" />
            <span>Write</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "preview"}
            onClick={() => setMode("preview")}
            className={tabClass(mode === "preview")}
          >
            <Eye size={15} weight="bold" />
            <span>Preview</span>
          </button>
        </div>
        <div className="p-3 sm:p-5">
          {mode === "write" ? (
            <div className="grid gap-2">
              <p className="text-xs leading-5 text-(--muted)">
                Start each section with a line such as{" "}
                <code className="text-(--text)">
                  ## Refund Policy {"{#refund-policy}"}
                </code>
                : the words are its heading and the part in braces is its
                anchor, the address its link in &ldquo;On this page&rdquo; uses.
                Add an old anchor after it, as in{" "}
                <code className="text-(--text)">
                  {"{#refund-policy #refund-and-cancellation-policy}"}
                </code>
                , so links to it still work. Sections are numbered in order.
              </p>
              <CourseDescriptionEditor
                id={`platform-legal-${slug}-markdown`}
                label="Page text"
                value={draft.markdown}
                onChange={set("markdown")}
                maxLength={LEGAL_PAGE_LIMITS.markdown}
                documentTools
                minHeightClassName="min-h-[420px]"
                counter="words"
              />
            </div>
          ) : (
            <div className="min-w-0 rounded-xl bg-(--canvas) p-4 text-(--text-secondary) sm:p-8">
              <LegalArticle document={previewDocument} alwaysShowContents />
            </div>
          )}
        </div>
      </section>

      {problem && isDirty ? (
        <p className="text-xs text-rose-500" role="alert">
          {problem}
        </p>
      ) : null}
      {saveError ? (
        <p className="text-xs text-rose-500" role="alert">
          {saveError}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {saved ? (
          <Button
            variant="danger"
            motion="static"
            className="mr-auto"
            disabled={saving}
            onClick={reset}
          >
            <ArrowCounterClockwise size={16} weight="bold" />
            {confirmReset
              ? "Confirm: use the default text"
              : "Use the default text"}
          </Button>
        ) : null}
        {confirmReset ? (
          <button
            type="button"
            className="h-10 cursor-pointer rounded-xl px-3.5 text-sm font-semibold text-(--muted) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
            onClick={() => setConfirmReset(false)}
          >
            Keep saved text
          </button>
        ) : null}
        {isDirty ? (
          <button
            type="button"
            className="h-10 cursor-pointer rounded-xl px-3.5 text-sm font-semibold text-(--muted) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:opacity-45"
            // What is being saved can no longer be taken back.
            disabled={saving}
            onClick={() => {
              clearSaveError();
              setDraft(start);
              setBasedOn(saved?.updatedAt ?? null);
            }}
          >
            Discard
          </button>
        ) : null}
        <Button
          type="submit"
          motion="static"
          disabled={!isDirty || Boolean(problem) || saving}
        >
          {saving ? <CircleNotch size={16} className="animate-spin" /> : null}
          Save and publish
        </Button>
      </div>
    </form>
  );
}
