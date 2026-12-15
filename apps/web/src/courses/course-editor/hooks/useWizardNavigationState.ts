import {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import {
  useLocation,
  useNavigate,
  useParams,
  type NavigateFunction,
} from "react-router";
import { getCourseEditorPath } from "../../courseEditorRouting";
import {
  confirmLeavingLessonNotes,
  hasUnsavedLessonNotes,
} from "../../../store/unsavedLessonNotes";
import { hasActiveLessonVideoUpload } from "../../../store/lessonVideoUploads";
import {
  getNumberShortcutIndex,
  isEditingShortcutTarget,
} from "../../../keyboardShortcuts";
import {
  type CourseWizardStepId,
  WIZARD_STEPS,
  getAdjacentWizardSteps,
  parseWizardTab,
} from "../wizardSteps";
import { withKeepScroll } from "../../../shell/applicationScroll";

export interface UseWizardNavigationStateArgs {
  propCourseId: string | undefined;
  propEditCourseId: string | undefined;
}

export interface UseWizardNavigationStateResult {
  navigate: NavigateFunction;
  routeEditTab: string | undefined;
  searchParams: URLSearchParams;
  activeEditId: string | null;
  setCreatedCourseId: Dispatch<SetStateAction<string | null>>;
  requestedSectionId: string | null;
  requestedLessonId: string | null;
  activeStep: CourseWizardStepId;
  setActiveStep: Dispatch<SetStateAction<CourseWizardStepId>>;
  pendingWizardNavigationRef: RefObject<CourseWizardStepId | null>;
  /** "<course>:<part>" last reached by the page's own move, else null. */
  ownRouteArrivalRef: RefObject<string | null>;
  mountedTabs: Set<CourseWizardStepId>;
  setMountedTabs: Dispatch<SetStateAction<Set<CourseWizardStepId>>>;
  mountedLessonEditorIds: string[];
  editingLessonTarget: { sectionId: string; lessonId: string } | null;
  setEditingLessonTarget: Dispatch<
    SetStateAction<{ sectionId: string; lessonId: string } | null>
  >;
  rememberLessonEditor: (lessonId: string) => void;
  navigateToStepRef: RefObject<
    (destination: CourseWizardStepId) => Promise<void>
  >;
}

export function useWizardNavigationState({
  propCourseId,
  propEditCourseId,
}: UseWizardNavigationStateArgs): UseWizardNavigationStateResult {
  const location = useLocation();
  const navigate = useNavigate();
  const { courseId: routeCourseId, editTab: routeEditTab } = useParams<{
    courseId?: string;
    editTab?: string;
  }>();
  const searchParams = useMemo(
    () => new URLSearchParams(location?.search ?? ""),
    [location?.search],
  );
  const [createdCourseId, setCreatedCourseId] = useState<string | null>(null);
  const activeEditId =
    propCourseId ||
    propEditCourseId ||
    routeCourseId ||
    searchParams.get("edit") ||
    searchParams.get("courseId") ||
    createdCourseId ||
    null;

  useEffect(() => {
    if (routeCourseId && createdCourseId) setCreatedCourseId(null);
  }, [routeCourseId, createdCourseId]);

  const requestedSectionId = searchParams.get("sectionId");
  const requestedLessonId = searchParams.get("lessonId");
  const routeRequestedStep =
    parseWizardTab(routeEditTab) ||
    parseWizardTab(searchParams.get("tab")) ||
    parseWizardTab(searchParams.get("step"));
  const initialStep = routeRequestedStep || "basics";
  const editorRouteIdentity = `${activeEditId || "create"}:${routeRequestedStep || "basics"}`;
  const [activeStep, setActiveStep] = useState<CourseWizardStepId>(initialStep);
  const pendingWizardNavigationRef = useRef<CourseWizardStepId | null>(null);
  // Keep the active wizard panel and its immediate neighbors warm for smooth
  // tab navigation. Heavy lesson editors are mounted only when opened below.
  const [mountedTabs, setMountedTabs] = useState<Set<CourseWizardStepId>>(() =>
    getAdjacentWizardSteps(initialStep),
  );

  const [mountedLessonEditorIds, setMountedLessonEditorIds] = useState<
    string[]
  >([]);
  const [editingLessonTarget, setEditingLessonTargetNow] = useState<{
    sectionId: string;
    lessonId: string;
  } | null>(null);
  const editingLessonTargetRef = useRef(editingLessonTarget);
  editingLessonTargetRef.current = editingLessonTarget;
  // Closing the open lesson, or opening another, closes its notes editor:
  // unsaved notes are asked about first (the editor cannot see this).
  const setEditingLessonTarget = useCallback<
    Dispatch<SetStateAction<{ sectionId: string; lessonId: string } | null>>
  >((next) => {
    const current = editingLessonTargetRef.current;
    const target = typeof next === "function" ? next(current) : next;
    if (
      current &&
      current.lessonId !== target?.lessonId &&
      !confirmLeavingLessonNotes([current.lessonId])
    ) {
      return;
    }
    editingLessonTargetRef.current = target;
    setEditingLessonTargetNow(target);
  }, []);
  const previousEditorRouteIdentityRef = useRef(editorRouteIdentity);
  // The address this page last moved to itself, to follow its active part.
  // Arriving there is not a new route to reset to: another part may have
  // been chosen while the address was catching up.
  const ownRouteIdentityRef = useRef<string | null>(null);
  // The route identity last reached by the page's own move: the URL-to-part
  // sync in useCategoryState leaves it alone.
  const ownRouteArrivalRef = useRef<string | null>(null);
  // Bumped on arriving there, so the address catches up with the part.
  const [ownRouteArrivals, setOwnRouteArrivals] = useState(0);

  // Automatically reset lesson editor if navigating away from curriculum step
  useEffect(() => {
    if (activeStep !== "curriculum") {
      setEditingLessonTargetNow(null);
    }
  }, [activeStep]);

  useEffect(() => {
    setMountedLessonEditorIds([]);
  }, [activeEditId]);

  const rememberLessonEditor = useCallback((lessonId: string) => {
    setMountedLessonEditorIds((previous) => {
      const next = [
        ...previous.filter((mountedLessonId) => mountedLessonId !== lessonId),
        lessonId,
      ];
      // Only the last three opened stay mounted, but never one whose notes
      // are not saved or whose video is uploading: closing it would lose them.
      let extra = next.length - 3;
      return next.filter((mountedLessonId) => {
        if (
          extra <= 0 ||
          mountedLessonId === lessonId ||
          hasUnsavedLessonNotes([mountedLessonId]) ||
          hasActiveLessonVideoUpload([mountedLessonId])
        ) {
          return true;
        }
        extra -= 1;
        return false;
      });
    });
  }, []);

  useEffect(() => {
    if (requestedLessonId) {
      rememberLessonEditor(requestedLessonId);
    }
  }, [requestedLessonId, rememberLessonEditor]);

  const navigateToStepRef = useRef<
    (destination: CourseWizardStepId) => Promise<void>
  >((async () => {}) as any);
  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.courseWizardActive = "true";
    }
    return () => {
      if (typeof document !== "undefined") {
        delete document.documentElement.dataset.courseWizardActive;
      }
    };
  }, []);

  useEffect(() => {
    if (
      activeStep === "curriculum" &&
      (requestedLessonId || requestedSectionId)
    ) {
      return;
    }
    const scrollport = document.getElementById("courses-main-scrollport");
    if (scrollport) {
      scrollport.scrollTop = 0;
    }
    const tabContent = document.getElementById("course-wizard-tab-panel");
    if (tabContent) {
      tabContent.scrollTop = 0;
    }
    if (typeof window !== "undefined") {
      window.scrollTo(0, 0);
    }
  }, [activeStep, requestedLessonId, requestedSectionId]);

  useEffect(() => {
    setMountedTabs(getAdjacentWizardSteps(activeStep));
  }, [activeStep]);

  useEffect(() => {
    // Alt+1..6 jump to a part. Plain Left/Right arrows no longer change
    // part: the list of parts is vertical (Up/Down inside it).
    const navigateWizardTab = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditingShortcutTarget(event.target))
        return;
      if (!event.altKey) return;
      const index = getNumberShortcutIndex(event);
      const destination = index === null ? undefined : WIZARD_STEPS[index];
      if (!destination) return;
      event.preventDefault();
      void navigateToStepRef.current(destination.id);
    };

    document.addEventListener("keydown", navigateWizardTab);
    return () => document.removeEventListener("keydown", navigateWizardTab);
  }, []);

  // Keep the URL as the canonical source for the active editor step. Legacy
  // query-string URLs are replaced with the same route structure used by new
  // create and edit links.
  useEffect(() => {
    const canonicalPath = getCourseEditorPath({
      mode: activeEditId ? "edit" : "create",
      courseId: activeEditId,
      step: activeStep,
      sectionId: activeStep === "curriculum" ? requestedSectionId : null,
      lessonId: activeStep === "curriculum" ? requestedLessonId : null,
    });
    const currentPath = `${location.pathname}${location.search}`;
    if (currentPath === canonicalPath) return;

    // Let the route-to-state effect below settle when the user navigates to a
    // different course or enters the editor through a different tab URL.
    if (
      !createdCourseId &&
      previousEditorRouteIdentityRef.current !== editorRouteIdentity
    ) {
      return;
    }

    const hasLegacyQueryParams =
      searchParams.has("edit") ||
      searchParams.has("courseId") ||
      searchParams.has("tab") ||
      searchParams.has("step");
    const shouldReplace =
      location.pathname === "/courses/create" || hasLegacyQueryParams;
    ownRouteIdentityRef.current = `${activeEditId || "create"}:${activeStep}`;
    void navigate(canonicalPath, {
      replace: shouldReplace,
      state: withKeepScroll(location.state),
    });
  }, [
    activeEditId,
    createdCourseId,
    activeStep,
    editorRouteIdentity,
    location.pathname,
    location.search,
    navigate,
    requestedLessonId,
    requestedSectionId,
    searchParams,
    ownRouteArrivals,
  ]);

  useEffect(() => {
    if (previousEditorRouteIdentityRef.current === editorRouteIdentity) {
      return;
    }
    previousEditorRouteIdentityRef.current = editorRouteIdentity;
    if (ownRouteIdentityRef.current === editorRouteIdentity) {
      ownRouteIdentityRef.current = null;
      ownRouteArrivalRef.current = editorRouteIdentity;
      setOwnRouteArrivals((count) => count + 1);
      return;
    }
    ownRouteArrivalRef.current = null;
    setActiveStep(initialStep);
    setEditingLessonTargetNow(null);
  }, [editorRouteIdentity, initialStep]);
  return {
    navigate,
    routeEditTab,
    searchParams,
    activeEditId,
    setCreatedCourseId,
    requestedSectionId,
    requestedLessonId,
    activeStep,
    setActiveStep,
    pendingWizardNavigationRef,
    ownRouteArrivalRef,
    mountedTabs,
    setMountedTabs,
    mountedLessonEditorIds,
    editingLessonTarget,
    setEditingLessonTarget,
    rememberLessonEditor,
    navigateToStepRef,
  };
}
