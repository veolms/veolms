import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import type {
  HomePageFestiveTheme,
  HomePageSettings,
  HomePageSettingsResponse,
} from "@veolms/contracts";
import {
  HOME_PAGE_FESTIVE_MAX_YEAR,
  HOME_PAGE_FESTIVE_MIN_YEAR,
  HOME_PAGE_SEARCH_LIMITS,
} from "@veolms/contracts/home-page-defaults";
import { useRef, useState, type FormEvent } from "react";
import { homePageDefaults } from "../home/homePageDefaults";
import { useBrand } from "../store/academyBrand";
import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { getFestiveTheme } from "../festive/festiveThemes";
import { comingYear } from "../festive/newYear";
import { useUnsavedOnPage } from "../editing/PageUnsaved";
import { getApiError } from "../lib/api-error";
import {
  useHomePageSettings,
  useHomePageSettingsOptions,
  useUpdateHomePageSettings,
} from "../services/home";
import { CourseSectionEditor } from "./CourseSectionEditor";
import { DiscussionsEditor } from "./DiscussionsEditor";
import { HeroVideoEditor } from "./HeroVideoEditor";
import {
  ChoiceCards,
  SettingsSection,
  TextField,
  surfaceClass,
} from "./homePageSettingsControls";

const NO_SEARCH = { title: "", description: "" };

const isFestiveYear = (year: number | null) =>
  year === null ||
  (year >= HOME_PAGE_FESTIVE_MIN_YEAR && year <= HOME_PAGE_FESTIVE_MAX_YEAR);

/**
 * Choosing a festival brings its greeting along, unless the admin has
 * written one of their own. A year left half typed goes: its field is only
 * there for New Year.
 */
function withFestival(
  festive: HomePageSettings["festive"],
  theme: HomePageFestiveTheme,
): HomePageSettings["festive"] {
  const written = festive.greeting.trim();
  const isTheirs =
    written !== "" && written !== getFestiveTheme(festive).greeting;
  return {
    ...festive,
    theme,
    year: isFestiveYear(festive.year) ? festive.year : null,
    greeting: isTheirs ? festive.greeting : getFestiveTheme({ theme }).greeting,
  };
}

/** Why the settings cannot be saved yet, or null when they can. */
function getBlockingProblem(settings: HomePageSettings): string | null {
  const required: [string, string][] = [
    ["Hero headline", settings.hero.headline],
    ["Main button label", settings.hero.primaryActionLabel],
    ["Popular courses heading", settings.popularCourses.title],
    ["Free courses heading", settings.freeCourses.title],
    ["Discussions heading", settings.discussions.title],
    ...settings.highlights.items.map((item, index): [string, string] => [
      `Highlight ${index + 1} title`,
      item.title,
    ]),
  ];
  if (settings.festive.enabled) {
    required.push(["Festive greeting", settings.festive.greeting]);
  }
  const missing = required.find(([, value]) => value.trim().length === 0);
  if (missing) return `${missing[0]} is required.`;

  if (!isFestiveYear(settings.festive.year)) {
    return `The year must be between ${HOME_PAGE_FESTIVE_MIN_YEAR} and ${HOME_PAGE_FESTIVE_MAX_YEAR}.`;
  }

  for (const [name, section] of [
    ["Popular courses", settings.popularCourses],
    ["Free courses", settings.freeCourses],
  ] as const) {
    if (section.selection === "manual" && section.courseIds.length === 0) {
      return `${name}: choose at least one course, or switch to automatic.`;
    }
  }
  return null;
}

function formatSavedAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

function HomePageSettingsForm({
  saved,
  savedAt,
  readFailed,
  reload,
  setNotice,
}: {
  saved: HomePageSettings;
  savedAt: string | null;
  /** The last read failed: `saved` can be out of date. */
  readFailed: boolean;
  /** Reads what is saved now. */
  reload: () => Promise<HomePageSettingsResponse | undefined>;
  setNotice?: (message: string) => void;
}) {
  const [draft, setDraft] = useState(saved);
  // A newer saved copy (saved in another tab, say) replaces a draft with no
  // edits of its own; a draft with edits is kept, and shows as unsaved.
  const [draftBase, setDraftBase] = useState(saved);
  // When the copy the draft started from was saved: a save of an older one is
  // refused.
  const [draftAt, setDraftAt] = useState(savedAt);
  if (draftBase !== saved) {
    setDraftBase(saved);
    if (JSON.stringify(draft) === JSON.stringify(draftBase)) setDraft(saved);
  }
  if (draftAt !== savedAt && JSON.stringify(draft) === JSON.stringify(saved)) {
    setDraftAt(savedAt);
  }
  const optionsQuery = useHomePageSettingsOptions();
  const updateSettings = useUpdateHomePageSettings();
  const saveHeroVideo = useUpdateHomePageSettings();

  const courses = optionsQuery.data?.courses ?? [];
  const isDirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const problem = getBlockingProblem(draft);
  const saving = updateSettings.isPending || saveHeroVideo.isPending;
  useUnsavedOnPage(isDirty || saving);
  const saveError = updateSettings.isError
    ? getApiError(updateSettings.error).code === "HOME_PAGE_CHANGED"
      ? `${getApiError(updateSettings.error).message} Copy what you need, then press Discard to see the saved page.`
      : getApiError(updateSettings.error).message
    : saveHeroVideo.isError
      ? `The laptop video could not be saved: ${getApiError(saveHeroVideo.error).message} Save changes to try again.`
      : readFailed
        ? "The home page settings could not be loaded."
        : null;

  // Only a refusal is cleared: resetting a save still running would lose its
  // answer, and the next save would be refused as out of date.
  const clearSaveErrors = () => {
    if (updateSettings.isError) updateSettings.reset();
    if (saveHeroVideo.isError) saveHeroVideo.reset();
  };

  // Which laptop video was chosen last: an earlier one still waiting to be
  // saved on its own is no longer wanted.
  const videoChoice = useRef(0);
  const update = <Key extends keyof HomePageSettings>(
    key: Key,
    value: HomePageSettings[Key],
  ) => {
    clearSaveErrors();
    if (key === "heroVideo") videoChoice.current += 1;
    setDraft((current) => ({ ...current, [key]: value }));
  };

  const search = draft.search ?? NO_SEARCH;
  // Empty again and nothing saved: absent, as it is saved.
  const updateSearch = (next: typeof search) =>
    update(
      "search",
      next.title || next.description || saved.search ? next : undefined,
    );
  // A save without `search` keeps the saved one, so clearing it is said.
  const unsaved = homePageDefaults(useBrand());
  const defaults: HomePageSettings = saved.search
    ? { ...unsaved, search: NO_SEARCH }
    : unsaved;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (problem || saving) return;
    updateSettings.mutate(
      { ...draft, expectedUpdatedAt: draftAt },
      {
        onSuccess: (result) => {
          // What was typed while it saved stays, unsaved.
          setDraft((current) =>
            current === draft ? result.settings : current,
          );
          setDraftAt(result.updatedAt);
          setNotice?.("Home page saved.");
        },
      },
    );
  };

  // A video uploaded or imported for the laptop is saved as soon as it has
  // been sent (or its import queued), on its own: it is already being
  // processed, and leaving before "Save changes" would lose it. The other
  // edits stay in the draft, unsaved. Until it is ready, visitors see the
  // default lesson.
  // It goes on top of what is saved now, so nothing saved since this tab read
  // the page is undone.
  const chooseUploadedHeroVideo = async (
    heroVideo: HomePageSettings["heroVideo"],
  ) => {
    update("heroVideo", heroVideo);
    const choice = videoChoice.current;
    const latest = (await reload()) ?? { settings: saved, updatedAt: savedAt };
    if (videoChoice.current !== choice) return;
    saveHeroVideo.mutate(
      { ...latest.settings, heroVideo, expectedUpdatedAt: latest.updatedAt },
      {
        onSuccess: (result) => {
          // With no other edits, the draft becomes what is now saved.
          setDraft((current) =>
            JSON.stringify(current) === JSON.stringify({ ...saved, heroVideo })
              ? result.settings
              : videoChoice.current === choice
                ? { ...current, heroVideo: result.settings.heroVideo }
                : current,
          );
          setDraftAt((at) => (at === latest.updatedAt ? result.updatedAt : at));
          setNotice?.(
            "Laptop video saved. Visitors see it once it has been processed.",
          );
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-5" noValidate>
      <SettingsSection
        id="home-page-hero-heading"
        title="Hero"
        description="The banner at the top of the page, over the hero picture."
      >
        <TextField
          id="home-page-hero-eyebrow"
          label="Line above the headline"
          value={draft.hero.eyebrow}
          onChange={(eyebrow) => update("hero", { ...draft.hero, eyebrow })}
          maxLength={40}
          hint="Shown small and in capitals. Leave empty to hide it."
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id="home-page-hero-headline"
            label="Headline"
            value={draft.hero.headline}
            onChange={(headline) => update("hero", { ...draft.hero, headline })}
            maxLength={60}
            required
          />
          <TextField
            id="home-page-hero-highlighted"
            label="Second line (accent colour)"
            value={draft.hero.highlightedHeadline}
            onChange={(highlightedHeadline) =>
              update("hero", { ...draft.hero, highlightedHeadline })
            }
            maxLength={60}
            hint="Leave empty for a one-line headline."
          />
        </div>
        <TextField
          id="home-page-hero-description"
          label="Supporting text"
          value={draft.hero.description}
          onChange={(description) =>
            update("hero", { ...draft.hero, description })
          }
          maxLength={240}
          multiline
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id="home-page-hero-primary"
            label="Main button label"
            value={draft.hero.primaryActionLabel}
            onChange={(primaryActionLabel) =>
              update("hero", { ...draft.hero, primaryActionLabel })
            }
            maxLength={30}
            required
            hint="Opens the course catalogue."
          />
          <TextField
            id="home-page-hero-secondary"
            label="Second button label"
            value={draft.hero.secondaryActionLabel}
            onChange={(secondaryActionLabel) =>
              update("hero", { ...draft.hero, secondaryActionLabel })
            }
            maxLength={30}
            hint="Scrolls to the free courses. Leave empty to remove the button."
          />
        </div>
      </SettingsSection>

      <SettingsSection
        id="home-page-festive-heading"
        title="Festive greeting and offer"
        description="For a festival sale. While it is shown, the greeting takes the place of the hero's supporting text for visitors and signed-in students, and the sidebar offers the coupon code on every page."
        visible={draft.festive.enabled}
        onVisibleChange={(enabled) =>
          update("festive", { ...draft.festive, enabled })
        }
      >
        <ChoiceCards
          name="home-page-festive-theme"
          legend="Festival"
          options={[
            ["diwali", "Diwali", "Lit diyas and a fountain under fireworks."],
            ["christmas", "Christmas", "A lit tree and a snowman in the snow."],
            [
              "new-year",
              "New Year",
              "The new year in gold, with a clock at midnight.",
            ],
          ]}
          value={draft.festive.theme}
          onChange={(theme) =>
            update("festive", withFestival(draft.festive, theme))
          }
        />
        {draft.festive.theme === "new-year" ? (
          <TextField
            id="home-page-festive-year"
            label="Year"
            value={
              draft.festive.year === null ? "" : String(draft.festive.year)
            }
            onChange={(text) => {
              const digits = text.replace(/\D/gu, "");
              update("festive", {
                ...draft.festive,
                year: digits === "" ? null : Number(digits),
              });
            }}
            maxLength={4}
            placeholder={String(comingYear())}
            hint="Shown in gold over the coupon. Leave empty to follow the calendar."
          />
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField
            id="home-page-festive-greeting"
            label="Greeting"
            value={draft.festive.greeting}
            onChange={(greeting) =>
              update("festive", { ...draft.festive, greeting })
            }
            maxLength={30}
            required={draft.festive.enabled}
            placeholder={getFestiveTheme(draft.festive).greeting}
            hint="Shown large, in gold script, on the home page."
          />
          <TextField
            id="home-page-festive-coupon"
            label="Coupon code"
            value={draft.festive.couponCode}
            onChange={(couponCode) =>
              update("festive", {
                ...draft.festive,
                couponCode: couponCode
                  .toUpperCase()
                  .replace(/[^A-Z0-9_-]/gu, ""),
              })
            }
            maxLength={40}
            placeholder="FESTIVE26"
            hint="Shown in the sidebar, copied with a press. Create it under Coupons first. Leave empty for no code."
          />
        </div>
        <TextField
          id="home-page-festive-coupon-note"
          label="Line under the coupon"
          value={draft.festive.couponNote}
          onChange={(couponNote) =>
            update("festive", { ...draft.festive, couponNote })
          }
          maxLength={40}
          placeholder="Up to 55% off on all courses"
          hint="What the code gives, shown under it in the sidebar. Leave empty to hide it."
        />
        <TextField
          id="home-page-festive-message"
          label="Message"
          value={draft.festive.message}
          onChange={(message) =>
            update("festive", { ...draft.festive, message })
          }
          maxLength={120}
          multiline
          placeholder="Wishing you a season of learning, growth and new beginnings."
          hint="Shown beside the greeting. Leave empty to show the greeting alone."
        />
        <ChoiceCards
          name="home-page-festive-align"
          legend="On phones and narrow screens"
          options={[
            [
              "center",
              "Centred",
              "The greeting and message centred, one over the other.",
            ],
            [
              "start",
              "Left-aligned",
              "Lined up with the headline's left edge.",
            ],
          ]}
          value={draft.festive.align}
          onChange={(align) => update("festive", { ...draft.festive, align })}
        />
      </SettingsSection>

      <HeroVideoEditor
        // Starts again on the saved choice after a reset or a discard.
        key={draft.heroVideo.source}
        heroVideo={draft.heroVideo}
        onChange={(heroVideo) => update("heroVideo", heroVideo)}
        onUploadChosen={chooseUploadedHeroVideo}
        uploadSaving={saveHeroVideo.isPending}
        courses={courses}
        optionsLoading={optionsQuery.isLoading}
      />

      <SettingsSection
        id="home-page-highlights-heading"
        title="Highlight cards"
        description="The four cards above the student comments. Each keeps its icon and colour."
        visible={draft.highlights.visible}
        onVisibleChange={(visible) =>
          update("highlights", { ...draft.highlights, visible })
        }
      >
        <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
          {draft.highlights.items.map((item, index) => {
            const setItem = (next: typeof item) =>
              update("highlights", {
                ...draft.highlights,
                items: draft.highlights.items.map((current, position) =>
                  position === index ? next : current,
                ),
              });
            return (
              <fieldset key={index} className="grid min-w-0 gap-3">
                <legend className="mb-2 text-xs font-semibold tracking-wide text-(--muted) uppercase">
                  Card {index + 1}
                </legend>
                <TextField
                  id={`home-page-highlight-${index}-title`}
                  label="Title"
                  value={item.title}
                  onChange={(title) => setItem({ ...item, title })}
                  maxLength={30}
                  required
                />
                <TextField
                  id={`home-page-highlight-${index}-description`}
                  label="Description"
                  value={item.description}
                  onChange={(description) => setItem({ ...item, description })}
                  maxLength={60}
                />
              </fieldset>
            );
          })}
        </div>
      </SettingsSection>

      <CourseSectionEditor
        id="home-page-popular"
        name="Popular courses"
        description="The first row of courses."
        automaticDescription="The courses with the most enrolments."
        section={draft.popularCourses}
        onChange={(section) => update("popularCourses", section)}
        courses={courses}
        optionsLoading={optionsQuery.isLoading}
      />

      <CourseSectionEditor
        id="home-page-free"
        name="Free courses"
        description="The second row. Only free courses can appear here."
        automaticDescription="The most enrolled free courses, avoiding repeats of the first row."
        section={draft.freeCourses}
        onChange={(section) => update("freeCourses", section)}
        courses={courses.filter((course) => course.isFree)}
        optionsLoading={optionsQuery.isLoading}
      />

      <DiscussionsEditor
        section={draft.discussions}
        onChange={(section) => update("discussions", section)}
        discussions={optionsQuery.data?.discussions ?? []}
        optionsLoading={optionsQuery.isLoading}
      />

      <SettingsSection
        id="home-page-search-heading"
        title="Search results and browser tab"
        description="How search engines and shared links name the home page. They see a change after the home page has been built again."
      >
        <TextField
          id="home-page-search-title"
          label="Search title"
          value={search.title}
          onChange={(title) => updateSearch({ ...search, title })}
          maxLength={HOME_PAGE_SEARCH_LIMITS.title}
          hint="The whole title, with your academy's name if you want it there. About 60 characters are shown. Leave empty for the standard title."
        />
        <TextField
          id="home-page-search-description"
          label="Search description"
          value={search.description}
          onChange={(description) => updateSearch({ ...search, description })}
          maxLength={HOME_PAGE_SEARCH_LIMITS.description}
          multiline
          hint="About 160 characters are shown. Leave empty for the standard description."
        />
      </SettingsSection>

      {optionsQuery.isError ? (
        <p className="text-sm text-(--muted)" role="status">
          Courses and discussions to choose from could not be loaded. The text
          settings can still be saved.
        </p>
      ) : null}

      <div
        className={`${surfaceClass} sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-3.5`}
      >
        <p
          className={`flex min-w-0 items-center gap-2 text-sm ${
            saveError || (isDirty && problem)
              ? "text-rose-500"
              : "text-(--muted)"
          }`}
          role="status"
          aria-live="polite"
        >
          {saveError || (isDirty && problem) ? (
            <WarningCircle size={17} weight="bold" className="shrink-0" />
          ) : null}
          <span>
            {saveError ??
              (isDirty
                ? (problem ?? "You have unsaved changes.")
                : savedAt
                  ? `Saved ${formatSavedAt(savedAt)}. Visitors see it on their next visit.`
                  : "The home page is using the default content.")}
          </span>
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2 max-sm:ml-auto sm:shrink-0">
          <button
            type="button"
            className="h-10 cursor-pointer rounded-xl px-3.5 text-sm font-semibold text-(--muted) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:opacity-45"
            disabled={
              saving || JSON.stringify(draft) === JSON.stringify(defaults)
            }
            onClick={() => {
              clearSaveErrors();
              videoChoice.current += 1;
              setDraft(defaults);
            }}
          >
            Reset to defaults
          </button>
          {isDirty ? (
            <button
              type="button"
              className="h-10 cursor-pointer rounded-xl px-3.5 text-sm font-semibold text-(--muted) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:opacity-45"
              // What is being saved can no longer be taken back.
              disabled={saving}
              onClick={() => {
                clearSaveErrors();
                videoChoice.current += 1;
                setDraft(saved);
                setDraftAt(savedAt);
                if (readFailed) void reload();
              }}
            >
              Discard
            </button>
          ) : readFailed ? (
            <button
              type="button"
              className="h-10 cursor-pointer rounded-xl px-3.5 text-sm font-semibold text-(--muted) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
              onClick={() => void reload()}
            >
              Try again
            </button>
          ) : null}
          <Button
            type="submit"
            motion="static"
            disabled={!isDirty || Boolean(problem) || saving}
          >
            {updateSettings.isPending ? (
              <CircleNotch size={16} className="animate-spin" />
            ) : null}
            Save changes
          </Button>
        </div>
      </div>
    </form>
  );
}

/**
 * Where an academy admin configures the home page that signed-out visitors
 * see: the hero copy and video, the highlight cards, the two course rows and
 * the discussion list. The Home page tab of the Platform page.
 */
export function HomePageSettingsEditor({
  setNotice,
}: {
  setNotice?: (message: string) => void;
}) {
  const settingsQuery = useHomePageSettings();

  return settingsQuery.isLoading ? (
    <CenteredLoadingSpinner
      label="Loading home page settings"
      className="min-h-52 py-24"
    />
  ) : !settingsQuery.data ? (
    <div
      role="alert"
      className={`${surfaceClass} grid place-items-center gap-3 p-10 text-center`}
    >
      <p className="text-sm font-semibold text-(--text)">
        The home page settings could not be loaded.
      </p>
      <Button onClick={() => void settingsQuery.refetch()}>Try again</Button>
    </div>
  ) : (
    <HomePageSettingsForm
      saved={settingsQuery.data.settings}
      savedAt={settingsQuery.data.updatedAt}
      readFailed={settingsQuery.isError}
      reload={async () => (await settingsQuery.refetch()).data}
      setNotice={setNotice}
    />
  );
}
