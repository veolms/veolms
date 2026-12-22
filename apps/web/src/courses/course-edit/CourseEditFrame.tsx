import {
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useReducedMotion,
} from "motion/react";
import type { Icon } from "@phosphor-icons/react";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { SidebarSimpleIcon } from "@phosphor-icons/react/SidebarSimple";
import { STATUS_DOTS } from "../../components/lesson-editor/chips";
import { IconTile } from "../../components/lesson-editor/IconTile";
import { BesidePanelContext } from "./besidePanel";
import { PartFrame } from "../../components/lesson-editor/PartFrame";
import {
  PartHeader,
  type PanelToggleProps,
} from "../../components/lesson-editor/PartHeader";
import {
  LESSON_EDITOR_HAIRLINE,
  type TileColour,
} from "../../components/lesson-editor/partIdentity";
import { ResizeGrip } from "../../components/lesson-editor/ResizeGrip";
import { SidePanel } from "../../components/lesson-editor/SidePanel";
import { useEdgeResize } from "../../components/lesson-editor/useEdgeResize";
import {
  RAIL_STATES,
  RAIL_WIDTH_PX,
  useStoredLayoutState,
  type PanelState,
  type RailState,
} from "../../components/lesson-editor/useStoredLayoutState";
import "../../components/lesson-editor/lesson-editor.css";
import {
  PartRail,
  PartRailMenu,
  railTabId,
  type RailItem,
} from "../lesson-edit/LessonEditSideList";
import type { CourseEditorStepId } from "../courseEditorRouting";
import { COURSE_PARTS } from "./courseParts";
import { CourseEditTopBar, SaveStateSlot } from "./CourseEditTopBar";
import { AppMenuOpenContext } from "./useCourseSidebarOverride";
import { useEditorBack } from "../editorReturn";

/** Back with no page to return to: the course list. */
const COURSES_BACK = {
  href: "/courses",
  label: "Courses",
  name: "Back to Courses",
} as const;

/** Where the Edit course page remembers how its rail and panels sit. */
export const COURSE_EDIT_STORAGE = {
  rail: "veolms-course-edit-rail",
  panel: (part: CourseEditorStepId) => `veolms-course-edit-panel-${part}`,
  panelWidth: (part: CourseEditorStepId) =>
    `veolms-course-edit-panel-${part}-width`,
} as const;

const PANEL_STATES: readonly PanelState[] = ["open", "closed"];
const PANEL_MIN_PX = 300;
const PANEL_MAX_PX = 480;
const PANEL_DEFAULT_PX = 340;
/** Narrower work than this, a part's panel starts closed. */
const PANEL_ROOM_PX = 960;
const WIDE_QUERY = "(min-width: 1024px)";

/** The panel icon, turned to face the right (where the panel is). */
const PanelIcon: Icon = forwardRef((props, ref) => (
  <SidebarSimpleIcon ref={ref} mirrored {...props} />
));
PanelIcon.displayName = "PanelIcon";

function subscribeWide(onChange: () => void) {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** From 1024 px: the rail and the right panel; below it, menu and rows. */
function useWide(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => true,
  );
}

/** The work area's width as the page opens (less the app menu's strip). */
function workWidthOnLoad(rail: RailState): number {
  if (typeof window === "undefined") return Infinity;
  const main = document.getElementById("courses-main-scrollport");
  const width = main?.clientWidth ?? window.innerWidth;
  if (window.innerWidth < 1024) return width;
  return width - RAIL_WIDTH_PX[rail];
}

export interface CourseEditFrameProps {
  mode: "create" | "edit";
  /** The saved title; null before the course exists. */
  title: string | null;
  /** null before the course exists. */
  isPublished: boolean | null;
  active: CourseEditorStepId;
  onSelect: (id: CourseEditorStepId) => void;
  rail: RailItem<CourseEditorStepId>[];
  saveState: ReactNode;
  /** Beside the save state, outside its live region ("Try again"). */
  saveAction?: ReactNode;
  onPreview?: () => void;
  previewOffReason?: string;
  header: {
    facts: ReactNode;
    actions?: ReactNode;
    panelToggle?: PanelToggleProps;
  };
  /** The part's right panel (what learners see); none on some parts. */
  panel?: {
    title: string;
    tile: { colour: TileColour; icon: Icon };
    node: ReactNode;
    /**
     * Below 1024 px, where the panel is a row at the end of the part:
     * whether the row starts open (undefined while that is not known yet:
     * closed), and a line under its name while it is closed.
     */
    row?: { startsOpen?: boolean; summary?: string };
  };
  /**
   * Raised by one to open the part's panel (or, below 1024 px, its row):
   * the Basics card when a publish was blocked by a missing thumbnail.
   */
  revealPanel?: number;
  /**
   * The course shown (its id; null before a new course is saved). Moving
   * to another course starts the part rows afresh; a new course getting
   * its id does not.
   */
  courseKey?: string | null;
  children: ReactNode;
}

/**
 * The parts button's name below 1024 px: the current part, and, said
 * aloud since its amber mark is only seen, which parts need fixing.
 */
function partsButtonLabel(
  active: CourseEditorStepId,
  activeLabel: string,
  rail: RailItem<CourseEditorStepId>[],
): string {
  const words = [`Course parts: ${activeLabel}`];
  const activeWarns = rail.some((item) => item.id === active && item.warn);
  if (activeWarns) words.push("this part needs fixing");
  const others = rail.filter((item) => item.warn && item.id !== active).length;
  const other = activeWarns ? "other " : "";
  if (others === 1) words.push(`1 ${other}part needs fixing`);
  else if (others > 1) words.push(`${others} ${other}parts need fixing`);
  return words.join(", ");
}

/** The id of the one tabpanel the part tabs control (the work area). */
export const COURSE_PART_PANEL_ID = "course-wizard-tab-panel";

/**
 * The Edit course page's frame, the Edit lesson page's kit inside the app:
 * the top bar, the list of parts on the left (a button and a sheet below
 * 1024 px), the part's header and its work, and the part's right panel.
 * The list folds to icons while the app menu is open, without saving that.
 */
export function CourseEditFrame({
  mode,
  title,
  isPublished,
  active,
  onSelect,
  rail,
  saveState,
  saveAction,
  onPreview,
  previewOffReason,
  header,
  panel,
  revealPanel = 0,
  courseKey = null,
  children,
}: CourseEditFrameProps) {
  const heading = mode === "edit" ? "Edit course" : "Create New Course";
  // Back: the page Edit course was opened from, else the course list.
  const back = useEditorBack(COURSES_BACK);
  const part = COURSE_PARTS.find((entry) => entry.id === active);
  const wide = useWide();

  // The list: the person's own setting, drawn as icons while the app menu
  // is open. Opening it then is for this visit only (not saved).
  const appMenuOpen = useContext(AppMenuOpenContext);
  const [storedRail, setStoredRail] = useStoredLayoutState(
    COURSE_EDIT_STORAGE.rail,
    RAIL_STATES,
    "open",
  );
  const [namesBesideMenu, setNamesBesideMenu] = useState(false);
  const [menuWas, setMenuWas] = useState(appMenuOpen);
  if (menuWas !== appMenuOpen) {
    // The app menu opened or closed: names shown beside it go again.
    setMenuWas(appMenuOpen);
    setNamesBesideMenu(false);
  }
  const railMode: RailState = appMenuOpen
    ? namesBesideMenu
      ? "open"
      : "icons"
    : storedRail;
  const setRailMode = (next: RailState) => {
    if (appMenuOpen) setNamesBesideMenu(next === "open");
    else setStoredRail(next);
  };

  // The right panel: open or closed and its width, kept per part; closed
  // when the page opens with too little room for it (until toggled).
  const [panelNarrow] = useState(
    () => workWidthOnLoad(railMode) < PANEL_ROOM_PX,
  );
  const [panelState, setPanelState] = useStoredLayoutState(
    COURSE_EDIT_STORAGE.panel(active),
    PANEL_STATES,
    "open",
    panelNarrow ? { forceOnLoad: "closed" } : undefined,
  );
  const [beside, setBeside] = useState(false);
  const panelOpen = panelState === "open" && !beside;
  // The panel's width moves (280 ms) only when it is opened or closed in
  // the part on show. Another part coming in sets its width at once, with
  // or without a panel of its own (a moving panel would shift the whole
  // part). Reset during render, so a part switch costs no extra render.
  const [panelMotionPart, setPanelMotionPart] =
    useState<CourseEditorStepId | null>(null);
  if (panelMotionPart !== null && panelMotionPart !== active) {
    setPanelMotionPart(null);
  }
  const panelInstant = panelMotionPart !== active;
  const setPanelOpen = useCallback(
    (open: boolean) => {
      setPanelMotionPart(active);
      setPanelState(open ? "open" : "closed");
    },
    [active, setPanelState],
  );
  const panelId = useId();
  const resize = useEdgeResize({
    storageKey: COURSE_EDIT_STORAGE.panelWidth(active),
    label: panel ? `Resize ${panel.title}` : "Resize panel",
    min: PANEL_MIN_PX,
    max: () => PANEL_MAX_PX,
    defaultWidth: () => PANEL_DEFAULT_PX,
  });
  // Below 1024 px: the part's row starts as the panel says (closed unless
  // told otherwise), decided once per visit to the part as soon as it is
  // known. The person's own open or close stays for the rest of the page
  // visit, part by part.
  const [rowChoices, setRowChoices] = useState<
    Partial<Record<CourseEditorStepId, boolean>>
  >({});
  const [rowStart, setRowStart] = useState<{
    part: CourseEditorStepId;
    open: boolean;
  } | null>(null);
  const [rowCourse, setRowCourse] = useState(courseKey);
  if (rowCourse !== courseKey) {
    setRowCourse(courseKey);
    if (rowCourse !== null) {
      // Another course: its rows start as its own panels say.
      setRowChoices({});
      setRowStart(null);
    }
  }
  const rowStartsOpen = panel?.row?.startsOpen;
  if (rowStart?.part !== active && rowStartsOpen !== undefined) {
    setRowStart({ part: active, open: rowStartsOpen });
  }
  const rowOpen =
    rowChoices[active] ?? (rowStart?.part === active ? rowStart.open : false);
  const setRowOpen = (open: boolean) =>
    setRowChoices((choices) => ({ ...choices, [active]: open }));

  // Asked to show the panel: opened where it is closed (each ask once).
  const revealSeenRef = useRef(revealPanel);
  useEffect(() => {
    if (revealSeenRef.current === revealPanel) return;
    revealSeenRef.current = revealPanel;
    setPanelOpen(true);
    setRowChoices((choices) => ({ ...choices, [active]: true }));
  }, [revealPanel, setPanelOpen, active]);

  const panelToggle: PanelToggleProps | undefined =
    header.panelToggle ??
    (panel && wide && !beside
      ? {
          panelId,
          open: panelOpen,
          onToggle: () => setPanelOpen(!panelOpen),
          label: panel.title,
          icon: PanelIcon,
        }
      : undefined);

  const railProps = {
    items: rail,
    active,
    onSelect,
    role: "tablist" as const,
    label: "Course parts",
    layout: "stacked" as const,
    panelId: COURSE_PART_PANEL_ID,
  };

  return (
    <BesidePanelContext value={setBeside}>
      <MotionConfig reducedMotion="user">
        <div className="lesson-editor-depth le-scale flex min-h-0 min-w-0 flex-1 flex-col bg-(--main-surface)">
          <CourseEditTopBar
            back={back}
            title={title}
            isPublished={isPublished}
            saveState={saveState}
            saveAction={saveAction}
            onPreview={onPreview}
            previewOffReason={previewOffReason}
          />
          {/* Below 1024 px the rail (and its h1) is not drawn: the h1 stays
            for screen readers, and the parts sit behind one button. */}
          <h1 className="sr-only lg:hidden">{heading}</h1>
          <div
            className={`lesson-editor-chrome flex shrink-0 items-center gap-3 border-b bg-(--header) px-3 py-2 lg:hidden ${LESSON_EDITOR_HAIRLINE}`}
          >
            <PartRailMenu
              {...railProps}
              sheet={{ heading }}
              buttonLabel={partsButtonLabel(active, part?.label ?? "", rail)}
              className="max-w-80 flex-1"
            />
            <SaveStateSlot action={saveAction}>{saveState}</SaveStateSlot>
          </div>
          <div
            className="lesson-editor-rail-grid min-h-0 flex-1"
            data-rail={railMode}
          >
            <PartRail
              {...railProps}
              heading={
                <h1 className="m-0 truncate text-[calc(0.8125rem*var(--le-scale,1))] font-semibold">
                  {heading}
                </h1>
              }
              keepHeading
              mode={railMode}
              onModeChange={setRailMode}
              toggleLabels={{
                shrink: "Shrink the course parts to icons",
                show: "Show the course part names",
              }}
            />
            <div className="min-h-0 min-w-0">
              <PartFrame
                header={
                  part ? (
                    <PartHeader
                      tile={{ colour: part.colour, icon: part.icon }}
                      title={part.label}
                      purpose={part.purpose}
                      facts={header.facts}
                      actions={header.actions}
                      panelToggle={panelToggle}
                      actionsBelowOnPhone
                    />
                  ) : null
                }
                instant={panelInstant}
                main={{
                  id: COURSE_PART_PANEL_ID,
                  role: "tabpanel",
                  "aria-labelledby": railTabId(COURSE_PART_PANEL_ID, active),
                }}
                panel={
                  panel && wide
                    ? {
                        open: panelOpen,
                        width: resize.width,
                        resizing: resize.resizing,
                        grip: (
                          <ResizeGrip
                            {...resize.gripProps}
                            resizing={resize.resizing}
                          />
                        ),
                        node: (
                          <SidePanel
                            id={panelId}
                            title={panel.title}
                            tile={panel.tile}
                            closeLabel={`Close ${panel.title}`}
                            onClose={() => setPanelOpen(false)}
                            open={panelOpen}
                          >
                            <div className="px-4.5 pb-5">{panel.node}</div>
                          </SidePanel>
                        ),
                      }
                    : undefined
                }
              >
                {/* On a phone the kit's 38 px dropdowns are 44 px tall here
                  (the kit's own stylesheet is unlayered, hence the !; the
                  escaped underscores keep the class name's own). */}
                <div
                  className={String.raw`flex min-h-full flex-col gap-4 px-4 py-5 sm:px-6 lg:px-8 max-sm:[&_.described-select\_\_trigger]:min-h-11!`}
                >
                  {children}
                  {panel && !wide ? (
                    <PanelRow
                      title={panel.title}
                      tile={panel.tile}
                      summary={panel.row?.summary}
                      open={rowOpen}
                      onToggle={() => setRowOpen(!rowOpen)}
                    >
                      {panel.node}
                    </PanelRow>
                  ) : null}
                </div>
              </PartFrame>
            </div>
          </div>
        </div>
      </MotionConfig>
    </BesidePanelContext>
  );
}

/**
 * Below 1024 px: the part's panel as a row at the end of the part, with a
 * line under its name while it is closed (`summary`).
 */
function PanelRow({
  title,
  summary,
  tile,
  open,
  onToggle,
  children,
}: {
  title: string;
  summary?: string;
  tile: { colour: TileColour; icon: Icon };
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const bodyId = useId();
  // MotionConfig's "user" setting stops only movement; height and fade
  // would still run, so with less motion the row opens at once.
  const reduceMotion = useReducedMotion();
  return (
    <section className="le-card rounded-xl bg-(--surface)">
      <h3 className="m-0">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={onToggle}
          className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-xl px-4 py-2 text-left text-sm font-semibold text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
        >
          <IconTile colour={tile.colour} icon={tile.icon} size="sm" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{title}</span>
            {summary && !open ? (
              <span className="flex items-center gap-1.5 text-[calc(0.8125rem*var(--le-scale,1))] font-medium text-(--muted)">
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS.changes}`}
                />
                <span className="truncate">{summary}</span>
              </span>
            ) : null}
          </span>
          <CaretDown
            size={14}
            weight="bold"
            aria-hidden="true"
            className={`transition-transform duration-150 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
          />
        </button>
      </h3>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            id={bodyId}
            key="body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.22 }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-4">{children}</div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </section>
  );
}

/**
 * One part's work in the tabpanel. Parts already opened stay mounted and
 * hidden, so moving between them keeps what is typed; the part coming in
 * fades in and rises 3 px in 100 ms (opacity and transform only), and
 * simply appears with less motion.
 */
export function CoursePartPane({
  shown,
  children,
}: {
  shown: boolean;
  children: ReactNode;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <motion.div
      hidden={!shown}
      initial={false}
      animate={shown ? { opacity: 1, y: 0 } : { opacity: 0, y: 3 }}
      transition={{
        duration: shown && !reduceMotion ? 0.1 : 0,
        ease: "easeOut",
      }}
      className="flex min-w-0 flex-col gap-4"
    >
      {children}
    </motion.div>
  );
}
