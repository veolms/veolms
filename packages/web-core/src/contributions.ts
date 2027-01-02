import type { ComponentType, ReactNode } from "react";

/**
 * Runtime UI contributions: small pieces of interface a plugin adds to core
 * screens without core knowing what the plugin is. A plugin registers them
 * once in the browser (for example from its root layout module); the core
 * screen that owns the slot renders whatever is registered, in `order`.
 *
 * Routes are contributed at build time through `WebExtension`; these are
 * contributed at runtime because they are components, not route files.
 */

/** What a lesson-card action knows about the lesson it sits on. */
export interface LessonCardActionProps {
  /** Course slug (or id) the curriculum belongs to. */
  courseKey: string;
  lessonNumber: number;
  /** The number the lesson is shown with in the list. */
  displayNumber: number;
  lessonTitle: string;
  /** Lesson content type ("video", "quiz", "document", …). */
  contentType: string;
  isActive: boolean;
  /**
   * Shape shared by the lesson card's own action buttons, so a contributed
   * button lines up with them. The contribution adds its own tint.
   */
  actionClassName: string;
}

/** One row a plugin adds to a lesson card's "More" menu. */
export interface LessonCardMenuItem {
  label: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  onSelect(): void;
}

/**
 * A plugin's action on every lesson card. Both forms end up as a row in the
 * card's More menu; nothing is drawn beside it. Give a `menuItem` for a plain
 * row (return `null` for lessons it is not for), or a `component` that draws
 * its own button and keeps its own progress state and dialogs. That button
 * is drawn in a row of the menu: its icon leads the row, its `aria-label`
 * (or `title`) is the row's words, and pressing the row presses it. The menu
 * stays in the page once opened, so the button's state outlives the menu
 * closing. At least one of the two is required.
 *
 * `menuItem` is called while the card renders: keep it pure, with no hooks,
 * and return `null` when it does not apply to the lesson. A throw counts as
 * `null`. A plugin that gives both forms is drawn as its menu item only (its
 * `component` is not drawn, not even when `menuItem` returns `null`).
 */
export interface LessonCardActionContribution {
  id: string;
  order?: number;
  component?: ComponentType<LessonCardActionProps>;
  menuItem?: (props: LessonCardActionProps) => LessonCardMenuItem | null;
}

export interface ProfileMenuIconProps {
  size?: number;
  className?: string;
}

/** A link added to the account section of the profile menu. */
export interface ProfileMenuLinkContribution {
  id: string;
  label: string;
  href: string;
  order?: number;
  icon?: ComponentType<ProfileMenuIconProps>;
  /** Workspace roles the link is shown for; all roles when omitted. */
  roles?: readonly string[];
  /**
   * Shown to admins only when true. A workspace role cannot say this: the
   * "creator" workspace is an instructor's too.
   */
  adminOnly?: boolean;
}

/**
 * A page a plugin shows inside the academy shell (see `shellRoutes` on
 * `WebExtension`). The shell uses this for its title and description.
 */
export interface ShellPageContribution {
  /** The route id the page's route was declared with. */
  routeId: string;
  title: string;
  description: string;
}

/**
 * Data a plugin can give core when the network is unreachable, so pages
 * work offline for what the plugin kept (for example downloaded lessons).
 * Each method returns the same data the API endpoint would, or `null`
 * when it has nothing; core asks only after a request failed for lack of a
 * network, never instead of the API.
 */
export interface OfflineDataProvider {
  /** `GET /auth/me` */
  currentUser(): Promise<unknown>;
  /** `GET /courses/:idOrSlug/overview` */
  courseOverview(idOrSlug: string): Promise<unknown>;
  /**
   * `GET /courses/:courseSlug/lessons/:lessonNumber/playback-bootstrap`, or
   * `{ unavailable: "why" }` for a lesson it has but may not play now: the
   * lesson page shows those words.
   */
  playbackBootstrap(courseSlug: string, lessonNumber: number): Promise<unknown>;

  // Optional: plugins built before notes and files were kept lack these.

  /** `GET /courses/:courseId/lessons/:lessonId/notes` */
  lessonNote?(courseId: string, lessonId: string): Promise<unknown>;
  /** An address (`blob:` or `data:`) of one picture in those notes. */
  lessonNoteMedia?(
    courseId: string,
    lessonId: string,
    mediaId: string,
  ): Promise<string | null>;
  /**
   * `GET /notes` for this query: the learner's own notes of a downloaded
   * lesson.
   */
  userNotes?(query: Readonly<Record<string, unknown>>): Promise<unknown>;
  /** A lesson's attached file, as `GET …/resources/:id/download` gives it. */
  lessonResource?(
    courseKey: string,
    lessonNumber: number,
    resourceId: string,
  ): Promise<{ blob: Blob; fileName: string } | null>;

  // Kept page answers, so a learner's pages open as last seen. How many, how
  // long and for whom is the provider's choice. An answer kept again under
  // its key takes the earlier one's place; `value: null` empties it.

  keepPageAnswers?(
    userId: string,
    answers: readonly OfflinePageAnswer[],
  ): Promise<void>;
  readPageAnswers?(userId: string): Promise<readonly OfflinePageAnswer[]>;
  /**
   * The session ended: forget the kept answers and who was signed in. Must
   * work without the internet, so without loading more code.
   */
  forgetPageAnswers?(): Promise<void>;
}

/** One answer core's pages drew from, as kept on the device. */
export interface OfflinePageAnswer {
  key: string;
  value: unknown;
  /** When the server gave it, epoch milliseconds. */
  savedAt: number;
}

/** Where the copy of a lesson kept on this device stands. */
export type OfflineLessonState =
  "waiting" | "downloading" | "paused" | "failed" | "ready" | "expired";

/** One lesson kept (or being fetched) on this device. */
export interface OfflineLesson {
  /** The copy's own id, for the library's actions. */
  id: string;
  courseSlug: string;
  courseTitle: string;
  lessonId: string;
  lessonNumber: number;
  lessonTitle: string;
  state: OfflineLessonState;
  /** One short, plain line: "28 days left", "Go online to keep watching". */
  status: string;
  /** 0 to 1, while it is being fetched, paused or failed. */
  progress: number;
  /** Bytes it takes on the device. */
  bytes: number;
  /** "720p", when known. */
  quality: string | null;
  /** It opens now, without the internet. */
  playable: boolean;
}

export interface OfflineLibrarySnapshot {
  /** False until the device has been read once. */
  loaded: boolean;
  lessons: readonly OfflineLesson[];
}

/**
 * The lessons a plugin keeps on this device, for core's pages of them
 * (`OfflineLibraryPages`). Everything is read from the device, so it answers
 * without the internet; only `resume` and `renew` need it.
 */
export interface OfflineLibrary {
  /** False in a browser that cannot keep lessons. */
  supported: boolean;
  subscribe(listener: () => void): () => void;
  /** The same object until something changes. */
  getSnapshot(): OfflineLibrarySnapshot;
  /** `GET /courses/:idOrSlug/overview` as it was last kept, or `null`. */
  course(courseSlug: string): Promise<unknown>;
  /** The course's picture as a `data:` address, or `null`. */
  coursePicture(courseSlug: string): Promise<string | null>;
  pause(id: string): void;
  /** Rejects with an `Error` whose message can be shown. */
  resume(id: string): Promise<void>;
  /** As `resume`, for an expired copy. */
  renew(id: string): Promise<void>;
  remove(ids: readonly string[]): Promise<void>;
}

/** What core's pages of the kept lessons are handed by a plugin's route. */
export interface OfflineLibraryPagesProps {
  library: OfflineLibrary;
  /** The plugin's own part, drawn under the list of courses. */
  children?: ReactNode;
}

/** Core's pages of the kept lessons, as a plugin's route draws them. */
export type OfflineLibraryPagesComponent =
  ComponentType<OfflineLibraryPagesProps> & {
    /**
     * Fetches the pages' code ahead of time, so they can be drawn later
     * without the internet.
     */
    preload?(): Promise<unknown>;
  };

/** The filter the analytics page passes to every tab. */
export interface AnalyticsTabFilters {
  /**
   * ISO instants; the range the page shows. Its days start at midnight UTC,
   * or at the viewer's for a tab with `localDays`.
   */
  from: string;
  to: string;
  /** One course, or every course the viewer may see when absent. */
  courseId?: string;
  /** The range's preset, for a tab that wants to label it. */
  /** A preset, or "custom" for dates the person picked (see from/to). */
  rangeKey: "1d" | "7d" | "30d" | "3m" | "1y" | "custom";
}

/** One table of a tab, as a CSV export wants it. */
export interface AnalyticsExportSection {
  title: string;
  headers: string[];
  rows: Array<Array<string | number | null | undefined>>;
}

/** One tile of a section's loading state: its label, drawn before its number. */
export interface AnalyticsPlaceholderKpi {
  label: string;
  tone?:
    | "accent"
    | "violet"
    | "blue"
    | "emerald"
    | "amber"
    | "teal"
    | "rose"
    | "pink"
    | "slate";
  Icon?: ComponentType<{ size?: number; weight?: "bold" | "regular" }>;
}

/** One card of a section's loading state: its title, with a shimmer inside. */
export interface AnalyticsPlaceholderSection {
  title: string;
  description?: string;
  kind: "chart" | "list" | "table";
  /** Half-width cards sit two to a row; the default is the full width. */
  span?: "full" | "half";
  /** A chart's height, a list's or table's row count. */
  size?: number;
}

/**
 * What a section looks like before its numbers are in, so the page can
 * draw its real tiles and cards at once and fill them as data arrives.
 */
export interface AnalyticsTabPlaceholderSpec {
  kpis: ReadonlyArray<AnalyticsPlaceholderKpi>;
  sections: ReadonlyArray<AnalyticsPlaceholderSection>;
}

export interface AnalyticsTabProps {
  filters: AnalyticsTabFilters;
  /** The viewer sees the whole academy (admin), or their own courses. */
  isAdmin: boolean;
  /**
   * Hands the page what the tab would export. Called with the tab's
   * tables once they are loaded, and with `null` while they are not.
   */
  onExportChange: (sections: AnalyticsExportSection[] | null) => void;
  /**
   * The page's own select (the one its course filter uses), so a tab's
   * filters look and behave like the rest of the app: same trigger, menu,
   * keyboard handling and optional search.
   */
  Select: ComponentType<AnalyticsSelectProps>;
}

/** What a tab passes the page's `Select`. */
export interface AnalyticsSelectProps {
  value: string;
  onValueChange: (value: string) => void;
  /** [value, label] pairs, in order. */
  options: readonly (readonly [value: string, label: string])[];
  /** Names the control for screen readers ("Lesson"). */
  ariaLabel: string;
  /** A search box at the top of the menu, for long lists. */
  searchable?: boolean;
  searchPlaceholder?: string;
  disabled?: boolean;
}

/**
 * A tab a plugin adds to the analytics page beside Overview, Revenue and
 * Courses. The page renders the tab's component with the shared filters
 * when it is selected.
 */
export interface AnalyticsTabContribution {
  /** The `?tab=` value; letters, digits and dashes. */
  id: string;
  label: string;
  order?: number;
  /**
   * The tab's figures are split at the viewer's midnight, so its range
   * starts and ends there too; at midnight UTC without it.
   */
  localDays?: boolean;
  /** Drawn as the Settings page draws its tab icons (a Phosphor icon fits). */
  Icon: ComponentType<{
    size?: number;
    weight?: "duotone" | "fill" | "regular";
  }>;
  /** The tab's colour when page tabs are multicolour, as on Settings. */
  tone: "blue" | "cyan" | "gold" | "green" | "orange" | "rose" | "violet";
  component: ComponentType<AnalyticsTabProps>;
  /** Shown to admins only when true (an instructor never sees it). */
  adminOnly?: boolean;
  /**
   * The permission key that opens the tab (a role editor tick), in place
   * of `adminOnly`: whoever holds it sees the tab.
   */
  permission?: string;
  /** Drawn while the section's code and data load; grey blocks without it. */
  placeholder?: AnalyticsTabPlaceholderSpec;
}

/** What the course editor hands a section a plugin added to it. */
export interface CourseEditorSectionProps {
  courseId: string;
  courseSlug: string;
  /** Shows a short message as the editor's own notices. */
  notify(message: string): void;
}

/**
 * A section a plugin adds to a step of the course editor, drawn after the
 * step's own cards. It saves its own settings, as the editor's cards do
 * (each change at once, with its own saving / saved state).
 */
export interface CourseEditorSectionContribution {
  id: string;
  order?: number;
  /** The editor step whose panel the section is drawn in. */
  step: "access-rules" | "extras";
  component: ComponentType<CourseEditorSectionProps>;
  /** Drawn for admins only when true (an instructor never sees it). */
  adminOnly?: boolean;
}

/**
 * A row a plugin adds to a section of the Settings page, drawn after the
 * section's own rows. For "storage": what the plugin keeps on this device
 * (its size, and how to clear it or where that is done).
 */
export interface SettingsRowContribution {
  id: string;
  order?: number;
  section: "storage";
  component: ComponentType;
}

/**
 * Something on this device that can give back disk space on request, such
 * as core's cache of lesson video segments. A plugin that needs room (a
 * download) asks through `reclaimStorage` before refusing.
 */
export interface StorageReclaimer {
  id: string;
  /** Frees up to `bytesNeeded`; resolves once done. */
  reclaim(bytesNeeded: number): Promise<void>;
}

/** What a plugin's Platform tab is handed. */
export interface PlatformTabProps {
  /** Shows a short message as the page's own notices. */
  setNotice?(message: string): void;
}

/** A tab a plugin adds to the admin's Platform page, after core's own. */
export interface PlatformTabContribution {
  /** The `/platform/<id>` segment; letters, digits and dashes. */
  id: string;
  label: string;
  order?: number;
  /** Drawn as the Platform page draws its tab icons (a Phosphor icon fits). */
  Icon: ComponentType<{
    size?: number;
    weight?: "duotone" | "fill" | "regular";
  }>;
  tone: "blue" | "cyan" | "gold" | "green" | "orange" | "rose" | "violet";
  component: ComponentType<PlatformTabProps>;
  /** Shown only to holders of this permission (default "platform.settings.update"). */
  permission?: string;
}

export interface WebContributions {
  lessonCardActions: readonly LessonCardActionContribution[];
  profileMenuLinks: readonly ProfileMenuLinkContribution[];
  analyticsTabs: readonly AnalyticsTabContribution[];
  courseEditorSections: readonly CourseEditorSectionContribution[];
  settingsRows: readonly SettingsRowContribution[];
  platformTabs: readonly PlatformTabContribution[];
}

/**
 * Something a visitor did, as core reports it. Core names the moments
 * (a page opened, a course page opened, the enrol button pressed, a
 * checkout started and its steps, how a payment ended); what is done with
 * them is the sink's business. Nothing is recorded when no sink is
 * registered, and nothing here identifies the visitor: the sink adds that.
 */
export interface AnalyticsEvent {
  name:
    | "page_view"
    | "course_view"
    | "enroll_click"
    | "checkout_start"
    | "checkout_step"
    | "payment_result"
    /** The server verified a payment; `props.item` is "course" or "quiz". */
    | "payment_confirmed"
    /** Access granted; `props.kind` is "free" or "paid". */
    | "enrollment_completed"
    | "coupon_applied"
    | "coupon_rejected"
    | "signup_completed"
    /** `props.method`: "otp", "password", "google", "oauth" or "passkey". */
    | "login_completed"
    | "quiz_started"
    /** `props.passed`. */
    | "quiz_submitted"
    | "lesson_video_completed"
    /** `props.has_results`; the search text itself is never reported. */
    | "catalog_search"
    | (string & {});
  /** ISO instant. */
  at: string;
  /** Path and query of the page the event happened on. */
  path: string;
  courseId?: string;
  orderId?: string;
  /** For checkout_step: which step. */
  step?: string;
  /** For payment_result and some steps: how it ended. */
  outcome?: string;
  /** For page_view: where the visitor came from, the first page only. */
  referrer?: string;
  /** For page_view: utm_* parameters of the page's address. */
  utm?: Record<string, string>;
  props?: Record<string, string | number | boolean>;
}

/** A request of the video's, as shown beside an incident. */
export interface PlaybackIncidentRequest {
  /** The last two parts of its path, without the query (the token). */
  path: string;
  /** HTTP status; 0 when no answer came (network failure, cancelled). */
  status: number;
  /** How long it took, milliseconds. */
  ms: number;
  /** Kilobytes transferred; 0 for one answered from a cache. */
  kb: number;
  /** How long before the incident it ended, milliseconds. */
  agoMs: number;
}

/**
 * What the player did about a picture the browser could not decode (see
 * `DecodeRecoveryReport` in the video player): the step it took, the
 * segment and quality that failed, and the browser's own words.
 */
export interface PlaybackIncidentDecode {
  /** "step-down", "stay-lower", "skip" or "error-screen". */
  step: string;
  segmentStart: number;
  segmentEnd: number;
  height: number | null;
  toHeight?: number;
  skipTo?: number;
  codec: string | null;
  browserError: string;
  manualQuality: boolean;
  recentErrors: number;
  reason?: string;
}

/**
 * One thing that went wrong, or nearly did, while a lesson video played,
 * reported the moment it happens (a summary comes only when the playback
 * ends, and says what, not where or why):
 *
 * - `error_shown`: the player showed its error ("Something went wrong").
 * - `stuck_start`: play was asked for and no picture came for 10 s.
 * - `long_buffering`: the video waited for data for 8 s or more after it
 *   had started (`waitedMs` says how long; `code` "ONGOING" while it
 *   still waits at 30 s).
 * - `connection_lost`: segments failed in a row and the player waited
 *   them out (`attempts`, `waitedMs`), whether or not it got them.
 * - `recovered`: a failure the player mended by itself (a decoder that
 *   stopped, a frozen picture, a load cut off): the learner saw at most a
 *   moment's loading.
 * - `page_error`: the lesson's video could not be prepared at all (its
 *   playback bootstrap failed), shown in place of the player.
 */
export interface PlaybackIncident {
  /** The playback it belongs to (the summary's `playbackId`), or a new id. */
  playbackId: string;
  courseKey: string;
  lessonNumber: number | null;
  mediaKey: string;
  kind:
    | "error_shown"
    | "stuck_start"
    | "long_buffering"
    | "connection_lost"
    | "recovered"
    | "page_error"
    // At most one of each in a playback; a server from before them refuses
    // the kind.
    | "no_load"
    | "release_reload"
    | "sound_output_failed"
    | "sync";
  /** ISO instant. */
  at: string;
  /** The error or failure code, when there is one. */
  code?: string;
  httpStatus?: number;
  /** The video had shown its first frame. */
  started: boolean;
  positionSeconds: number | null;
  durationSeconds: number | null;
  waitedMs?: number;
  attempts?: number;
  qualityHeight?: number;
  bufferAheadSeconds?: number;
  online: boolean;
  pageVisible: boolean;
  /** `navigator.connection.effectiveType` ("4g", "3g"), where known. */
  connectionType?: string;
  downlinkMbps?: number;
  deviceMemoryGb?: number;
  cpuCores?: number;
  /** The video's last requests before the incident, oldest first. */
  requests: PlaybackIncidentRequest[];
  /**
   * The player's last `veo:` performance marks, oldest first, then what
   * the player did about a decode failure (`decode`) in words.
   */
  marks: string[];
  /** For a decode failure: what the player did about it. */
  decode?: PlaybackIncidentDecode;
  /**
   * What sound and picture each had loaded when the video got stuck, as
   * [start, end] in seconds, and which of them had run out at the playhead.
   */
  audioRanges?: [number, number][];
  videoRanges?: [number, number][];
  dryTrack?: "audio" | "video" | "both";
  /** What a video that did not start was waiting for. */
  waitingStep?: PlaybackWaitingStep;
  /** Sound and picture apart, or a playhead that landed somewhere else. */
  sync?: {
    from: number;
    to: number;
    speed: number;
    height?: number;
    codec?: string;
    format?: string;
    lagMs: number;
  };
  /** The web app's build (the release commit), where known. */
  appVersion?: string;
}

/** One playback of a lesson video, summarised when it ends. */
export type PlaybackWaitingStep =
  "start_answer" | "key" | "playlist" | "first_pieces" | "decoder";

/**
 * How one playback went on this device. Every entry is optional and is left
 * out when the browser cannot tell it.
 */
export interface PlaybackHealth {
  appBuild?: string;
  /** The codec at the end, and at the first frame. */
  videoCodec?: string;
  firstCodec?: string;
  streamFormat?: "dash" | "hls" | "file";
  /** Who decrypts: nobody, the browser, or a script in the page. */
  decryptPath?: "none" | "browser" | "script";
  /** From choosing the lesson to its first drawn frame. */
  clickToFrameMs?: number;
  startAnswerMs?: number;
  canPlayMs?: number;
  keyMs?: number;
  /** How far the picture was behind the sound at most. */
  maxLagMs?: number;
  /** How long the loader was up after the first frame. */
  loaderMs?: number;
  droppedFrames?: number;
  totalFrames?: number;
  topSpeed?: number;
  strainNotices?: number;
  /** What the player did to keep the video going, at most 20. */
  recoverySteps?: {
    kind: "codec_switch" | "reload" | "step_down" | "stream_retry";
    from?: string;
    to?: string;
    atSeconds?: number;
  }[];
  connection?: {
    type?: string;
    downlinkMbps?: number;
    rttMs?: number;
    estimateKbps?: number;
  };
  /** The lesson was prepared before it was opened. */
  preloadUsed?: boolean;
  /** Left within the first 8 seconds of waiting, without an error. */
  leftBeforeStart?: boolean;
  keyOutcome?: "answered" | "refused" | "timed_out";
  waitingStep?: PlaybackWaitingStep;
  /** How the first requests got their connection. */
  connects?: Partial<
    Record<
      "startAnswer" | "playlist" | "firstPiece",
      { ms?: number; reused?: boolean }
    >
  >;
}

export interface PlaybackSummary {
  /** Random id for this playback. */
  playbackId: string;
  /** The course's route key (slug or id), as the progress heartbeat uses. */
  courseKey: string;
  /** The lesson's number in the course, when the player knows it. */
  lessonNumber: number | null;
  /** The player's key for the media (the resume key or file name). */
  mediaKey: string;
  startedAt: string;
  endedAt: string;
  /** Milliseconds from the load starting to the first frame playing. */
  startupMs: number | null;
  /** The video never reached its first frame. */
  startFailed: boolean;
  errorCode?: string;
  /** Rebuffering after the first frame: how often and for how long. */
  bufferingCount: number;
  bufferingMs: number;
  /** Seconds of video actually played. */
  watchedSeconds: number;
  /** Seconds played at each rendition height. */
  qualities: Array<{ height: number; seconds: number }>;
  /**
   * The HTTP status behind a network error, when the error carried one
   * (a 403 from the CDN, a 503 from the licence server).
   */
  errorHttpStatus?: number;
  /**
   * How often the engine asked for a stream again after a segment failed
   * (see `streamingretry`), and how many of those waits passed 10 s. Both
   * are 0 for a playback that never stumbled.
   */
  streamingRetries?: number;
  /** Playback token renewals that failed or timed out during this playback. */
  tokenRefreshFailures?: number;
  /**
   * Errors the player got over by itself (Shaka moving to another quality
   * when one was refused, a media pipeline it reset): the learner saw at
   * most a moment's loading. A fatal error ends the summary instead
   * (`errorCode`).
   */
  recoveredErrors?: number;
  /** Gigabytes of memory the browser reports (Chromium), if it does. */
  deviceMemoryGb?: number;
  /** Logical processor cores the browser reports, if it does. */
  cpuCores?: number;
  /**
   * What the on-device segment cache did during this playback (absent where
   * the browser keeps none).
   */
  segmentCache?: {
    hits: number;
    misses: number;
    bytesFromCache: number;
    bytesFromNetwork: number;
    /** Segments not kept, to leave room free on the disk. */
    skippedForReserve: number;
    lessonsEvicted: number;
  };
  health?: PlaybackHealth;
}

/**
 * Who is signed in, as far as analytics needs to know: the account id and
 * its roles. `null` means a guest. The sink decides what, if anything, of
 * this leaves the browser.
 */
export interface AnalyticsVisitor {
  id: string;
  roles: string[];
}

/** Where core hands its events; one sink at a time. */
export interface AnalyticsSink {
  track(event: AnalyticsEvent): void;
  playback(summary: PlaybackSummary): void;
  /**
   * One playback incident as it happens (see `PlaybackIncident`). Optional:
   * a sink without it is simply not told.
   */
  playbackIncident?(incident: PlaybackIncident): void;
  /**
   * Called once the session is known and again on every sign-in or
   * sign-out. A sink registered later gets the current visitor at once.
   */
  identify?(visitor: AnalyticsVisitor | null): void;
}

type Listener = () => void;

interface ContributionStore {
  snapshot: WebContributions;
  listeners: Set<Listener>;
  shellPages?: Map<string, ShellPageContribution>;
  offlineData?: OfflineDataProvider | null;
  offlineLibraryPages?: OfflineLibraryPagesComponent | null;
  offlineLibrary?: OfflineLibrary | null;
  analyticsSink?: AnalyticsSink | null;
  /** Unset until the session is known; `null` is a guest. */
  analyticsVisitor?: AnalyticsVisitor | null;
  storageReclaimers?: Map<string, StorageReclaimer>;
}

// One store per page, shared even when the module is bundled twice (core
// and a plugin can end up with separate copies in development).
const STORE_KEY = Symbol.for("veolms.web-core.contributions");

function getStore(): ContributionStore {
  const host = globalThis as typeof globalThis & {
    [STORE_KEY]?: ContributionStore;
  };
  host[STORE_KEY] ??= {
    snapshot: {
      lessonCardActions: [],
      profileMenuLinks: [],
      analyticsTabs: [],
      courseEditorSections: [],
      settingsRows: [],
      platformTabs: [],
    },
    listeners: new Set(),
  };
  return host[STORE_KEY];
}

function byOrder<T extends { order?: number }>(a: T, b: T): number {
  return (a.order ?? 0) - (b.order ?? 0);
}

function update(next: Partial<WebContributions>): void {
  const store = getStore();
  store.snapshot = { ...store.snapshot, ...next };
  for (const listener of store.listeners) listener();
}

/**
 * Adds (or replaces, by id) an action button on every lesson card.
 * Returns a function that removes it again.
 */
export function registerLessonCardAction(
  contribution: LessonCardActionContribution,
): () => void {
  if (!contribution.component && !contribution.menuItem) {
    throw new Error("A lesson card action needs a component or a menuItem");
  }
  const others = getStore().snapshot.lessonCardActions.filter(
    (entry) => entry.id !== contribution.id,
  );
  update({ lessonCardActions: [...others, contribution].sort(byOrder) });
  return () =>
    update({
      lessonCardActions: getStore().snapshot.lessonCardActions.filter(
        (entry) => entry !== contribution,
      ),
    });
}

/**
 * Adds (or replaces, by id) a link in the profile menu's account section.
 * Returns a function that removes it again.
 */
export function registerProfileMenuLink(
  contribution: ProfileMenuLinkContribution,
): () => void {
  const others = getStore().snapshot.profileMenuLinks.filter(
    (entry) => entry.id !== contribution.id,
  );
  update({ profileMenuLinks: [...others, contribution].sort(byOrder) });
  return () =>
    update({
      profileMenuLinks: getStore().snapshot.profileMenuLinks.filter(
        (entry) => entry !== contribution,
      ),
    });
}

/**
 * Adds (or replaces, by id) a tab on the analytics page.
 * Returns a function that removes it again.
 */
export function registerAnalyticsTab(
  contribution: AnalyticsTabContribution,
): () => void {
  const others = getStore().snapshot.analyticsTabs.filter(
    (entry) => entry.id !== contribution.id,
  );
  update({ analyticsTabs: [...others, contribution].sort(byOrder) });
  return () =>
    update({
      analyticsTabs: getStore().snapshot.analyticsTabs.filter(
        (entry) => entry !== contribution,
      ),
    });
}

/**
 * Adds (or replaces, by id) a tab on the Platform page.
 * Returns a function that removes it again.
 */
export function registerPlatformTab(
  contribution: PlatformTabContribution,
): () => void {
  const others = (getStore().snapshot.platformTabs ?? []).filter(
    (entry) => entry.id !== contribution.id,
  );
  update({ platformTabs: [...others, contribution].sort(byOrder) });
  return () =>
    update({
      platformTabs: getStore().snapshot.platformTabs.filter(
        (entry) => entry !== contribution,
      ),
    });
}

/**
 * Adds (or replaces, by id) a section to a step of the course editor.
 * Returns a function that removes it again.
 */
export function registerCourseEditorSection(
  contribution: CourseEditorSectionContribution,
): () => void {
  const others = getStore().snapshot.courseEditorSections.filter(
    (entry) => entry.id !== contribution.id,
  );
  update({ courseEditorSections: [...others, contribution].sort(byOrder) });
  return () =>
    update({
      courseEditorSections: getStore().snapshot.courseEditorSections.filter(
        (entry) => entry !== contribution,
      ),
    });
}

/**
 * Adds (or replaces, by id) a row to a section of the Settings page.
 * Returns a function that removes it again.
 */
export function registerSettingsRow(
  contribution: SettingsRowContribution,
): () => void {
  const others = (getStore().snapshot.settingsRows ?? []).filter(
    (entry) => entry.id !== contribution.id,
  );
  update({ settingsRows: [...others, contribution].sort(byOrder) });
  return () =>
    update({
      settingsRows: getStore().snapshot.settingsRows.filter(
        (entry) => entry !== contribution,
      ),
    });
}

/** Adds (or replaces, by id) something that can give back disk space. */
export function registerStorageReclaimer(
  reclaimer: StorageReclaimer,
): () => void {
  const store = getStore();
  store.storageReclaimers ??= new Map();
  store.storageReclaimers.set(reclaimer.id, reclaimer);
  return () => {
    if (store.storageReclaimers?.get(reclaimer.id) === reclaimer) {
      store.storageReclaimers.delete(reclaimer.id);
    }
  };
}

/**
 * Asks every registered reclaimer to free up to `bytesNeeded` (they run
 * together; one that fails is skipped). Read the storage estimate again
 * afterwards to see what was freed.
 */
export async function reclaimStorage(bytesNeeded: number): Promise<void> {
  if (!(bytesNeeded > 0)) return;
  const reclaimers = [...(getStore().storageReclaimers?.values() ?? [])];
  await Promise.all(
    reclaimers.map((reclaimer) =>
      reclaimer.reclaim(bytesNeeded).catch(() => undefined),
    ),
  );
}

/** Current contributions; the same object until something changes. */
export function getWebContributions(): WebContributions {
  return getStore().snapshot;
}

/** For `useSyncExternalStore`: calls `listener` whenever contributions change. */
export function subscribeWebContributions(listener: Listener): () => void {
  const { listeners } = getStore();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Registers the title of a plugin page shown inside the shell. */
export function registerShellPage(page: ShellPageContribution): () => void {
  const store = getStore();
  store.shellPages ??= new Map();
  store.shellPages.set(page.routeId, page);
  return () => {
    if (store.shellPages?.get(page.routeId) === page) {
      store.shellPages.delete(page.routeId);
    }
  };
}

export function getShellPage(
  routeId: string,
): ShellPageContribution | undefined {
  return getStore().shellPages?.get(routeId);
}

/** Sets the provider core asks for data when offline (one at a time). */
export function registerOfflineDataProvider(
  provider: OfflineDataProvider,
): () => void {
  const store = getStore();
  store.offlineData = provider;
  return () => {
    if (store.offlineData === provider) store.offlineData = null;
  };
}

export function getOfflineDataProvider(): OfflineDataProvider | null {
  return getStore().offlineData ?? null;
}

/**
 * Sets the library core's own screens read the kept lessons from (the lesson
 * list marks them), one at a time. Returns a function that removes it again.
 */
export function registerOfflineLibrary(library: OfflineLibrary): () => void {
  const store = getStore();
  store.offlineLibrary = library;
  for (const listener of store.listeners) listener();
  return () => {
    if (store.offlineLibrary !== library) return;
    store.offlineLibrary = null;
    for (const listener of store.listeners) listener();
  };
}

export function getOfflineLibrary(): OfflineLibrary | null {
  return getStore().offlineLibrary ?? null;
}

/** Calls `listener` when a library is registered or removed. */
export function subscribeOfflineLibrary(listener: () => void): () => void {
  const store = getStore();
  store.listeners.add(listener);
  return () => store.listeners.delete(listener);
}

/**
 * Core hands over its pages of the kept lessons here, drawn with its own
 * course cards and course page, which a plugin cannot import. The component
 * loads its code when first drawn.
 */
export function provideOfflineLibraryPages(
  pages: OfflineLibraryPagesComponent,
): void {
  getStore().offlineLibraryPages = pages;
}

/** For a plugin's route: `null` with a core that has no such pages. */
export function getOfflineLibraryPages(): OfflineLibraryPagesComponent | null {
  return getStore().offlineLibraryPages ?? null;
}

/** Sets the sink core's analytics events go to (one at a time). */
export function registerAnalyticsSink(sink: AnalyticsSink): () => void {
  const store = getStore();
  store.analyticsSink = sink;
  if (store.analyticsVisitor !== undefined) {
    sink.identify?.(store.analyticsVisitor);
  }
  return () => {
    if (store.analyticsSink === sink) store.analyticsSink = null;
  };
}

export function getAnalyticsSink(): AnalyticsSink | null {
  return getStore().analyticsSink ?? null;
}

/** Core reports the signed-in visitor here; see `AnalyticsSink.identify`. */
export function reportAnalyticsVisitor(visitor: AnalyticsVisitor | null): void {
  const store = getStore();
  store.analyticsVisitor = visitor;
  store.analyticsSink?.identify?.(visitor);
}
