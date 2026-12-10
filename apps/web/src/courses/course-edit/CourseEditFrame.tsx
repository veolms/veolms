import {
  forwardRef,
  useContext,
  useId,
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
import { IconTile } from "../../components/lesson-editor/IconTile";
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

/** Where the Edit Course page remembers how its rail and panels sit. */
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
  };
  children: ReactNode;
}

/** The id of the one tabpanel the part tabs control (the work area). */
export const COURSE_PART_PANEL_ID = "course-wizard-tab-panel";

/**
 * The Edit Course page's frame, the Edit lesson page's kit inside the app:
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
  onPreview,
  previewOffReason,
  header,
  panel,
  children,
}: CourseEditFrameProps) {
  const heading = mode === "edit" ? "Edit Course" : "Create New Course";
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
  const panelOpen = panelState === "open";
  const panelId = useId();
  const resize = useEdgeResize({
    storageKey: COURSE_EDIT_STORAGE.panelWidth(active),
    label: panel ? `Resize ${panel.title}` : "Resize panel",
    min: PANEL_MIN_PX,
    max: () => PANEL_MAX_PX,
    defaultWidth: () => PANEL_DEFAULT_PX,
  });
  const [rowOpen, setRowOpen] = useState(false);
  const [rowPart, setRowPart] = useState(active);
  if (rowPart !== active) {
    // Each part's row starts closed.
    setRowPart(active);
    setRowOpen(false);
  }

  const panelToggle: PanelToggleProps | undefined =
    header.panelToggle ??
    (panel && wide
      ? {
          panelId,
          open: panelOpen,
          onToggle: () => setPanelState(panelOpen ? "closed" : "open"),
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
    <MotionConfig reducedMotion="user">
      <div className="lesson-editor-depth flex min-h-0 min-w-0 flex-1 flex-col bg-(--main-surface)">
        <CourseEditTopBar
          title={title}
          isPublished={isPublished}
          saveState={saveState}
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
            buttonLabel={`Course parts: ${part?.label ?? ""}`}
            className="max-w-80 flex-1"
          />
          <SaveStateSlot>{saveState}</SaveStateSlot>
        </div>
        <div
          className="lesson-editor-rail-grid min-h-0 flex-1"
          data-rail={railMode}
        >
          <PartRail
            {...railProps}
            heading={
              <h1 className="m-0 truncate text-[0.8125rem] font-semibold">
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
                  />
                ) : null
              }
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
                          onClose={() => setPanelState("closed")}
                          open={panelOpen}
                        >
                          <div className="px-4.5 pb-5">{panel.node}</div>
                        </SidePanel>
                      ),
                    }
                  : undefined
              }
            >
              <div className="flex min-h-full flex-col gap-4 px-4 py-5 sm:px-6 lg:px-8">
                {children}
                {panel && !wide ? (
                  <PanelRow
                    title={panel.title}
                    tile={panel.tile}
                    open={rowOpen}
                    onToggle={() => setRowOpen((open) => !open)}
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
  );
}

/** Below 1024 px: the part's panel as a closed row at the end of the part. */
function PanelRow({
  title,
  tile,
  open,
  onToggle,
  children,
}: {
  title: string;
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
          <span className="min-w-0 flex-1 truncate">{title}</span>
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
 * fades in and rises 3 px (180 ms; with less motion it only fades).
 */
export function CoursePartPane({
  shown,
  children,
}: {
  shown: boolean;
  children: ReactNode;
}) {
  return (
    <motion.div
      hidden={!shown}
      initial={false}
      animate={shown ? { opacity: 1, y: 0 } : { opacity: 0, y: 3 }}
      transition={{ duration: shown ? 0.18 : 0 }}
      className="flex min-w-0 flex-col gap-4"
    >
      {children}
    </motion.div>
  );
}
