import {
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import type { UseMutationResult } from "@tanstack/react-query";
import {
  COURSE_INCLUDE_DETAIL_MAX,
  COURSE_INCLUDE_TEXT_MAX,
  MAX_COURSE_INCLUDES,
  type CourseIncludeIcon,
  type CourseIncludeItem,
  type CourseIncludePreset,
  type UpdateCourseSettingsRequest,
  type CreateCourseIncludeRequest,
  type UpdateCourseIncludeRequest,
  type ReorderCourseIncludesRequest,
} from "@veolms/contracts";
import { pickIncludeColor } from "../../includes/courseIncludeIcons";
import { type ExtrasFormState, normalizeExtrasState } from "../extrasState";
import { setCustomDragImage, inclusionGhostHtml } from "../dragGhosts";
import type { ExtrasState } from "../editorLocalTypes";
import type { ApiError } from "../../../lib/api-error";
import type { IncludeDraftItem } from "../editorLocalTypes";
import type { DelayedRemoval } from "../../course-edit/useDelayedRemoval";
import type { CourseToast } from "../courseToast";
import { includePath } from "../KeptIncludes";
import { useRestoreHold } from "./useKeptCourseForms";

/** The Undo wait's key for a "This course includes" line. */

/** A line the server has (its id is the server's), not one still being added. */
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const includeRemovalKey = (id: string) => `include:${id}`;

export interface UseExtrasHandlersArgs {
  currentCourseId: string | null;
  isReorderingIncludes: boolean;
  setIsReorderingIncludes: Dispatch<SetStateAction<boolean>>;
  upsertSettingsMutation: UseMutationResult<
    {
      id: string;
      allowQa: boolean;
      allowComments: boolean;
      allowDownloads: boolean;
      allowNotes: boolean;
      certificateEnabled: boolean;
      showInstructorName: boolean;
      language: string;
      estimatedDuration?: number | null | undefined;
    },
    ApiError,
    { courseId: string; payload: UpdateCourseSettingsRequest },
    unknown
  >;
  createIncludeMutation: UseMutationResult<
    CourseIncludeItem,
    ApiError,
    { courseId: string; payload: CreateCourseIncludeRequest },
    unknown
  >;
  updateIncludeMutation: UseMutationResult<
    CourseIncludeItem,
    ApiError,
    {
      courseId: string;
      includeId: string;
      payload: UpdateCourseIncludeRequest;
    },
    unknown
  >;
  deleteIncludeMutation: UseMutationResult<
    { success: boolean },
    ApiError,
    { courseId: string; includeId: string },
    unknown
  >;
  reorderIncludesMutation: UseMutationResult<
    { success: boolean },
    ApiError,
    { courseId: string; payload: ReorderCourseIncludesRequest },
    unknown
  >;
  isExtrasSaving: boolean;
  setToastMessage: Dispatch<SetStateAction<CourseToast | null>>;
  setServerExtras: Dispatch<SetStateAction<ExtrasFormState>>;
  serverIncludes: CourseIncludeItem[];
  setServerIncludes: Dispatch<SetStateAction<CourseIncludeItem[]>>;
  setManualIncludesDraft: Dispatch<SetStateAction<IncludeDraftItem[]>>;
  manualIncludesDraftRef: RefObject<IncludeDraftItem[]>;
  dragInitialIncludesStateRef: RefObject<{
    includeIds: string[];
    previousIncludes: Array<IncludeDraftItem>;
  } | null>;
  deletingIncludeIdsRef: RefObject<Set<string>>;
  setDeletingIncludeIds: Dispatch<SetStateAction<Set<string>>>;
  savingIncludeIdsRef: RefObject<Set<string>>;
  setSavingIncludeIds: Dispatch<SetStateAction<Set<string>>>;
  /** Removes a line behind the Undo message (useDelayedRemoval). */
  removeLater: DelayedRemoval["remove"];
  /** Sends this key's removal now, if it waits behind the Undo message. */
  sendRemovalNow: DelayedRemoval["sendNow"];
  settleRemovals: DelayedRemoval["settle"];
  isRemovalWaiting: DelayedRemoval["isPending"];
  /** Ids of lines deleted on the server in this visit. */
  deletedIncludeIdsRef: RefObject<Set<string>>;
  setIsSavingCertificate: Dispatch<SetStateAction<boolean>>;
  isSavingCertificateRef: RefObject<boolean>;
  clearExtrasControlStatus: (controlKey: string) => void;
  markExtrasControlSaved: (controlKey: string) => void;
  markExtrasControlFailed: (controlKey: string) => void;
  extras: ExtrasState;
  setExtras: Dispatch<SetStateAction<ExtrasState>>;
}

export interface UseExtrasHandlersResult {
  dragEnabledInclusionId: string | null;
  setDragEnabledInclusionId: Dispatch<SetStateAction<string | null>>;
  focusedInclusionId: string | null;
  setFocusedInclusionId: Dispatch<SetStateAction<string | null>>;
  handleAddManualInclusion: (
    preset?: Partial<CourseIncludePreset>,
  ) => Promise<void>;
  handleUpdateManualInclusionText: (id: string, text: string) => void;
  handleUpdateManualInclusionDetail: (id: string, detail: string) => void;
  handleSetInclusionStyle: (
    id: string,
    style: { icon?: CourseIncludeIcon; color?: string },
  ) => Promise<void>;
  handleManualInclusionBlur: (id: string) => Promise<void>;
  handleDeleteManualInclusion: (
    id: string,
    focusAfterUndo?: () => void,
  ) => void;
  failedRestoreInclude: { label: string } | null;
  isRetryingRestoreInclude: boolean;
  handleRetryRestoreInclude: () => Promise<void>;
  handleDismissFailedRestoreInclude: () => void;
  handleInclusionDragStart: (
    e: React.DragEvent,
    index: number,
    text: string,
  ) => void;
  handleInclusionDragOver: (e: React.DragEvent, index: number) => void;
  handleInclusionDragEnd: () => Promise<void>;
  handleToggleCertificate: () => Promise<void>;
  handleCertificateTemplateChange: (template: string) => void;
  handleToggleAutoEmailCertificate: () => void;
}

export function useExtrasHandlers({
  currentCourseId,
  isReorderingIncludes,
  setIsReorderingIncludes,
  upsertSettingsMutation,
  createIncludeMutation,
  updateIncludeMutation,
  deleteIncludeMutation,
  reorderIncludesMutation,
  isExtrasSaving,
  setToastMessage,
  setServerExtras,
  serverIncludes,
  setServerIncludes,
  setManualIncludesDraft,
  manualIncludesDraftRef,
  dragInitialIncludesStateRef,
  deletingIncludeIdsRef,
  setDeletingIncludeIds,
  savingIncludeIdsRef,
  setSavingIncludeIds,
  removeLater,
  sendRemovalNow,
  settleRemovals,
  isRemovalWaiting,
  deletedIncludeIdsRef,
  setIsSavingCertificate,
  isSavingCertificateRef,
  clearExtrasControlStatus,
  markExtrasControlSaved,
  markExtrasControlFailed,
  extras,
  setExtras,
}: UseExtrasHandlersArgs): UseExtrasHandlersResult {
  const isRestoreHeld = useRestoreHold();
  // Extras Inclusions Handlers
  const [draggedInclusionIndex, setDraggedInclusionIndex] = useState<
    number | null
  >(null);
  const [dragEnabledInclusionId, setDragEnabledInclusionId] = useState<
    string | null
  >(null);
  const [focusedInclusionId, setFocusedInclusionId] = useState<string | null>(
    null,
  );
  // The line last removed behind the Undo message, and where it was.
  const lastRemovedIncludeIdRef = useRef<string | null>(null);
  const lastRemovedIncludeRef = useRef<{
    line: IncludeDraftItem;
    index: number;
  } | null>(null);
  // Lines that could not be put back after a failed add, oldest first.
  // Each stays until it is put back or dismissed.
  const [failedRestoreIncludes, setFailedRestoreIncludes] = useState<
    {
      courseId: string;
      line: IncludeDraftItem;
      index: number;
    }[]
  >([]);
  const failedRestoreInclude =
    failedRestoreIncludes.find(
      (failed) => failed.courseId === currentCourseId,
    ) ?? null;
  const [isRetryingRestoreInclude, setIsRetryingRestoreInclude] =
    useState(false);
  // A line being put back: an add waits for it, so the two never count the
  // same free place.
  const restoringIncludeRef = useRef<Promise<void> | null>(null);

  // Lines removed behind the Undo message or still being removed are on the
  // server until their DELETE is done, so the server may hold more lines
  // than the page shows.
  const waitingIncludeId = () => {
    const id = lastRemovedIncludeIdRef.current;
    return id !== null &&
      UUID_REGEX.test(id) &&
      isRemovalWaiting(includeRemovalKey(id))
      ? id
      : null;
  };
  /** True when one more line fits on the server (`exceptId` not counted). */
  const oneMoreFits = (exceptId?: string) =>
    manualIncludesDraftRef.current.filter((item) => item.id !== exceptId)
      .length +
      deletingIncludeIdsRef.current.size +
      (waitingIncludeId() ? 1 : 0) <
    MAX_COURSE_INCLUDES;

  // A line from a preset (a suggestion) or a blank one to fill in. Its
  // colour is one no other line uses.
  const handleAddManualInclusion = async (
    preset?: Partial<CourseIncludePreset>,
  ) => {
    const linesBefore = manualIncludesDraftRef.current.length;
    if (linesBefore >= MAX_COURSE_INCLUDES) return;
    const defaultText =
      preset?.text?.trim().slice(0, COURSE_INCLUDE_TEXT_MAX) ||
      "Something learners get";
    const line = {
      text: defaultText,
      detail: preset?.detail ?? null,
      icon: preset?.icon ?? "check-circle",
      // A creator's own option brings its colour; a ready-made one takes
      // the first colour no line uses.
      color:
        preset?.color ??
        pickIncludeColor(
          manualIncludesDraftRef.current.map((item) => item.color),
        ),
      kind: preset?.kind ?? "custom",
    } as const;
    const tempId = `temp-inc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    // 1. Immediately append temporary pending inclusion
    setManualIncludesDraft((prev) => {
      if (prev.length >= MAX_COURSE_INCLUDES) return prev;
      return [...prev, { id: tempId, ...line, isPendingCreation: true }];
    });
    setFocusedInclusionId(tempId);

    // 2. Ensure course ID exists
    let targetCourseId = currentCourseId;
    if (!targetCourseId) {
      setManualIncludesDraft((prev) =>
        prev.filter((item) => item.id !== tempId),
      );
      setToastMessage({
        message: "Please enter a course title on the Basics tab first.",
        type: "error",
      });
      return;
    }

    // 3. Immediately trigger create mutation. A line being put back is
    // waited for first. When the new line would not fit on the server, the
    // line DELETEs being sent are waited for (not other removals); only if
    // it still does not fit is the line waiting behind Undo sent too.
    // Otherwise Undo stays.
    if (restoringIncludeRef.current) await restoringIncludeRef.current;
    const fitsOnServer = () => oneMoreFits(tempId);
    const dropNewLine = () =>
      setManualIncludesDraft((prev) =>
        prev.filter((item) => item.id !== tempId),
      );
    if (!fitsOnServer() && deletingIncludeIdsRef.current.size > 0) {
      await settleRemovals(includeRemovalKey(""));
    }
    let freedLine: { line: IncludeDraftItem; index: number } | null = null;
    if (!fitsOnServer()) {
      const waiting = waitingIncludeId();
      if (!waiting) {
        // A removal failed and its line is back: the new one would not fit.
        dropNewLine();
        return;
      }
      freedLine = lastRemovedIncludeRef.current;
      if (
        !(await sendRemovalNow(includeRemovalKey(waiting))) ||
        !fitsOnServer()
      ) {
        // The DELETE failed: that line is back and its error shows; the
        // new one would not fit.
        dropNewLine();
        return;
      }
    }
    try {
      const created = await createIncludeMutation.mutateAsync({
        courseId: targetCourseId,
        payload: line,
      });

      // 4. On success: replace tempId with real server UUID and clear isPendingCreation
      setManualIncludesDraft((prev) =>
        prev.map((item) =>
          item.id === tempId
            ? { ...item, id: created.id, isPendingCreation: false }
            : item,
        ),
      );

      // Keep serverIncludes baseline in sync so existing saveExtrasStep does not duplicate it
      setServerIncludes((prev) => {
        if (prev.some((s) => s.id === created.id)) return prev;
        return [...prev, created];
      });
      markExtrasControlSaved(created.id);
      markExtrasControlSaved("inclusions");
    } catch (err: unknown) {
      // 5. On failure: remove ONLY this failed temporary inclusion
      setManualIncludesDraft((prev) =>
        prev.filter((item) => item.id !== tempId),
      );
      markExtrasControlFailed("inclusions");
      const errorMsg =
        (err as { message?: string })?.message || "Failed to add inclusion.";
      setToastMessage({ message: errorMsg, type: "error" });
      // The line removed to make room is gone from the server and its Undo
      // has ended: put it back, so a failed add loses nothing.
      if (freedLine) await putBackRemovedLine(targetCourseId, freedLine);
    }
  };

  const putBackRemovedLine = async (
    courseId: string,
    removed: { line: IncludeDraftItem; index: number },
    retry = false,
  ) => {
    const restoring = sendPutBack(courseId, removed, retry);
    restoringIncludeRef.current = restoring;
    try {
      await restoring;
    } finally {
      if (restoringIncludeRef.current === restoring) {
        restoringIncludeRef.current = null;
      }
    }
  };

  const sendPutBack = async (
    courseId: string,
    { line, index }: { line: IncludeDraftItem; index: number },
    retry: boolean,
  ) => {
    const label = line.text.trim() || "Untitled line";
    // This line's own record of a failed put-back, if any.
    const sameLine = (failed: { courseId: string; line: IncludeDraftItem }) =>
      failed.courseId === courseId && failed.line.id === line.id;
    try {
      // Added at the end of the server's list (its own last position), then
      // moved into place below: no list index is sent as a position.
      // Its icon and colour go as they were, null included.
      const restored = await createIncludeMutation.mutateAsync({
        courseId,
        payload: {
          text: line.text,
          detail: line.detail ?? null,
          icon: (line.icon as CourseIncludeIcon | null) ?? null,
          color: line.color ?? null,
          kind: line.kind,
        },
      });
      setFailedRestoreIncludes((prev) => prev.filter((f) => !sameLine(f)));
      const existingIds = manualIncludesDraftRef.current
        .map((item) => item.id)
        .filter((id) => UUID_REGEX.test(id) && id !== restored.id);
      const insertAt = Math.min(index, existingIds.length);
      const orderedIds = [...existingIds];
      orderedIds.splice(insertAt, 0, restored.id);

      let positionRestored = true;
      if (orderedIds.length > 1 && insertAt < orderedIds.length - 1) {
        try {
          await reorderIncludesMutation.mutateAsync({
            courseId,
            payload: { orderedIds },
          });
        } catch {
          positionRestored = false;
        }
      }

      const restoredDraft: IncludeDraftItem = {
        ...line,
        id: restored.id,
        isPendingCreation: false,
      };
      setManualIncludesDraft((prev) => {
        if (prev.some((item) => item.id === restored.id)) return prev;
        const next = [...prev];
        if (positionRestored) {
          next.splice(Math.min(index, next.length), 0, restoredDraft);
        } else {
          next.push(restoredDraft);
        }
        return next;
      });
      setServerIncludes((prev) => {
        if (prev.some((s) => s.id === restored.id)) return prev;
        const next = [...prev];
        if (positionRestored) {
          next.splice(Math.min(index, next.length), 0, restored);
        } else {
          next.push(restored);
        }
        return next;
      });
      // A put-back asked for with Try again ends the failure it showed,
      // unless another line of this course still waits to be put back.
      const othersWaiting = failedRestoreIncludes.some(
        (failed) => failed.courseId === courseId && !sameLine(failed),
      );
      if (retry && positionRestored && !othersWaiting) {
        markExtrasControlSaved("inclusions");
      }
      setToastMessage({
        message: positionRestored
          ? retry
            ? `“${label}” is back.`
            : `The new line was not added, so “${label}” is back.`
          : retry
            ? `“${label}” is back, though its order could not be restored.`
            : `The new line was not added. “${label}” is back, though its order could not be restored.`,
        type: retry && positionRestored ? "success" : "error",
      });
    } catch (err: unknown) {
      setFailedRestoreIncludes((prev) => [
        ...prev.filter((f) => !sameLine(f)),
        { courseId, line: structuredClone(line), index },
      ]);
      const errorMsg = (err as { message?: string })?.message;
      setToastMessage({
        message: retry
          ? errorMsg || `“${label}” could not be put back.`
          : `The new line was not added, and “${label}” could not be put back. Use Try again to restore it.`,
        type: "error",
      });
    }
  };

  const handleRetryRestoreInclude = async () => {
    const failed = failedRestoreInclude;
    if (!failed || isRetryingRestoreInclude) return;
    setIsRetryingRestoreInclude(true);
    try {
      const label = failed.line.text.trim() || "Untitled line";
      // Try again only when the line fits on the server: lines being
      // removed are waited for, but the one behind Undo is not sent for it.
      if (!oneMoreFits() && deletingIncludeIdsRef.current.size > 0) {
        await settleRemovals(includeRemovalKey(""));
      }
      if (!oneMoreFits()) {
        setToastMessage({
          message: waitingIncludeId()
            ? `“${label}” can go back once the line you just removed is gone. Wait for its Undo message to end, then use Try again.`
            : `The list is full. Remove a line, then use Try again to put “${label}” back.`,
          type: "error",
        });
        return;
      }
      await putBackRemovedLine(
        failed.courseId,
        { line: failed.line, index: failed.index },
        true,
      );
    } finally {
      setIsRetryingRestoreInclude(false);
    }
  };

  const handleDismissFailedRestoreInclude = () => {
    const dismissed = failedRestoreInclude;
    if (!dismissed) return;
    setFailedRestoreIncludes((prev) => prev.filter((f) => f !== dismissed));
    // The last line of this course left to put back: its failure ends too.
    const othersWaiting = failedRestoreIncludes.some(
      (failed) =>
        failed !== dismissed && failed.courseId === dismissed.courseId,
    );
    if (!othersWaiting) clearExtrasControlStatus("inclusions");
  };

  const handleUpdateManualInclusionText = (id: string, text: string) => {
    clearExtrasControlStatus(id);
    clearExtrasControlStatus("inclusions");
    const truncated = text.slice(0, COURSE_INCLUDE_TEXT_MAX);
    setManualIncludesDraft((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, text: truncated } : item,
      ),
    );
  };

  const handleUpdateManualInclusionDetail = (id: string, detail: string) => {
    clearExtrasControlStatus(id);
    clearExtrasControlStatus("inclusions");
    const truncated = detail.slice(0, COURSE_INCLUDE_DETAIL_MAX);
    setManualIncludesDraft((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, detail: truncated } : item,
      ),
    );
  };

  // An icon or a colour is one click: saved at once.
  const handleSetInclusionStyle = async (
    id: string,
    style: { icon?: CourseIncludeIcon; color?: string },
  ) => {
    const before = manualIncludesDraftRef.current.find((i) => i.id === id);
    if (!before) return;
    setManualIncludesDraft((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...style } : item)),
    );
    if (!currentCourseId || before.isPendingCreation) return;
    clearExtrasControlStatus(id);
    try {
      const updated = await updateIncludeMutation.mutateAsync({
        courseId: currentCourseId,
        includeId: id,
        payload: style,
      });
      setServerIncludes((prev) =>
        prev.map((s) => (s.id === id ? { ...s, ...updated } : s)),
      );
      markExtrasControlSaved(id);
      markExtrasControlSaved("inclusions");
    } catch (err: unknown) {
      markExtrasControlFailed(id);
      setManualIncludesDraft((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, icon: before.icon, color: before.color }
            : item,
        ),
      );
      setToastMessage({
        message:
          (err as { message?: string })?.message ||
          "Failed to update the line.",
        type: "error",
      });
    }
  };

  const handleManualInclusionBlur = async (id: string) => {
    setFocusedInclusionId(null);
    // Put back from kept work and not answered yet: Discard would come too late.
    if (isRestoreHeld(null, includePath(id))) return;

    if (
      savingIncludeIdsRef.current.has(id) ||
      deletingIncludeIdsRef.current.has(id)
    ) {
      return;
    }

    if (!currentCourseId || !UUID_REGEX.test(id)) {
      return;
    }

    const currentItem = manualIncludesDraftRef.current.find((i) => i.id === id);
    if (!currentItem || currentItem.isPendingCreation) {
      return;
    }

    const serverItem = serverIncludes.find((s) => s.id === id);
    if (!serverItem) {
      return;
    }

    const trimmed = currentItem.text.trim();
    const trimmedDetail = (currentItem.detail ?? "").trim();

    // Empty text handling: revert to server-confirmed value because backend schema requires min(1)
    if (!trimmed) {
      setManualIncludesDraft((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, text: serverItem.text } : item,
        ),
      );
      return;
    }

    // Clean blur: if both match the server baseline, nothing to persist
    if (
      trimmed === serverItem.text.trim() &&
      trimmedDetail === (serverItem.detail ?? "").trim()
    ) {
      return;
    }

    // Normalize draft to trimmed before persisting
    setManualIncludesDraft((prev) =>
      prev.map((item) =>
        item.id === id
          ? { ...item, text: trimmed, detail: trimmedDetail || null }
          : item,
      ),
    );

    savingIncludeIdsRef.current.add(id);
    setSavingIncludeIds(new Set(savingIncludeIdsRef.current));

    try {
      const updated = await updateIncludeMutation.mutateAsync({
        courseId: currentCourseId,
        includeId: id,
        payload: { text: trimmed, detail: trimmedDetail || null },
      });

      // Update serverIncludes baseline so saveExtrasStep does not duplicate it
      setServerIncludes((prev) =>
        prev.map((s) => (s.id === id ? { ...s, ...updated } : s)),
      );
      markExtrasControlSaved(id);
      markExtrasControlSaved("inclusions");
    } catch (err: unknown) {
      markExtrasControlFailed(id);
      markExtrasControlFailed("inclusions");
      // Revert on failure to the last confirmed server value
      setManualIncludesDraft((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, text: serverItem.text, detail: serverItem.detail }
            : item,
        ),
      );
      const errorMsg =
        (err as { message?: string })?.message || "Failed to update inclusion.";
      setToastMessage({ message: errorMsg, type: "error" });
    } finally {
      savingIncludeIdsRef.current.delete(id);
      setSavingIncludeIds(new Set(savingIncludeIdsRef.current));
    }
  };

  // The line goes from the list at once; its DELETE is sent when the Undo
  // message ends (useDelayedRemoval). A line the server does not have yet
  // is only dropped here, with Undo too.
  const handleDeleteManualInclusion = (
    id: string,
    focusAfterUndo?: () => void,
  ) => {
    if (deletingIncludeIdsRef.current.has(id)) return;
    const index = manualIncludesDraftRef.current.findIndex(
      (item) => item.id === id,
    );
    const removed = manualIncludesDraftRef.current[index];
    if (!removed) return;

    const courseId = currentCourseId;
    const onServer = Boolean(courseId) && UUID_REGEX.test(id);
    lastRemovedIncludeIdRef.current = id;
    lastRemovedIncludeRef.current = { line: removed, index };

    setManualIncludesDraft((prev) => prev.filter((item) => item.id !== id));
    clearExtrasControlStatus(id);
    if (focusedInclusionId === id) {
      setFocusedInclusionId(null);
    }
    if (dragEnabledInclusionId === id) {
      setDragEnabledInclusionId(null);
    }

    const send = async () => {
      if (!onServer || !courseId) return;
      deletingIncludeIdsRef.current.add(id);
      setDeletingIncludeIds(new Set(deletingIncludeIdsRef.current));
      try {
        await deleteIncludeMutation.mutateAsync({
          courseId,
          includeId: id,
        });
        deletedIncludeIdsRef.current.add(id);
        setServerIncludes((prev) => prev.filter((s) => s.id !== id));
        markExtrasControlSaved("inclusions");
      } catch (err: unknown) {
        markExtrasControlFailed("inclusions");
        const errorMsg =
          (err as { message?: string })?.message ||
          "Failed to delete inclusion.";
        setToastMessage({ message: errorMsg, type: "error" });
        throw err;
      } finally {
        deletingIncludeIdsRef.current.delete(id);
        setDeletingIncludeIds(new Set(deletingIncludeIdsRef.current));
      }
    };

    removeLater({
      key: includeRemovalKey(id),
      label: `“${removed.text.trim() || "Untitled line"}”`,
      send,
      focusAfterUndo,
      // Back in its place, unless it is there already.
      restore: () =>
        setManualIncludesDraft((prev) => {
          if (prev.some((item) => item.id === id)) return prev;
          const next = [...prev];
          next.splice(Math.min(index, next.length), 0, removed);
          return next;
        }),
    });
  };

  const handleInclusionDragStart = (
    e: React.DragEvent,
    index: number,
    text: string,
  ) => {
    if (
      isReorderingIncludes ||
      reorderIncludesMutation.isPending ||
      isExtrasSaving
    ) {
      e.preventDefault();
      return;
    }
    dragInitialIncludesStateRef.current = {
      includeIds: manualIncludesDraftRef.current.map((i) => i.id),
      previousIncludes: structuredClone(manualIncludesDraftRef.current),
    };
    setDraggedInclusionIndex(index);
    setCustomDragImage(
      e,
      e.currentTarget as HTMLElement,
      inclusionGhostHtml(text),
    );
  };

  const handleInclusionDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (draggedInclusionIndex === null || draggedInclusionIndex === index)
      return;
    setManualIncludesDraft((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(draggedInclusionIndex, 1);
      if (moved) {
        copy.splice(index, 0, moved);
      }
      return copy;
    });
    setDraggedInclusionIndex(index);
  };

  const handleInclusionDragEnd = async () => {
    const initial = dragInitialIncludesStateRef.current;
    setDraggedInclusionIndex(null);
    setDragEnabledInclusionId(null);
    dragInitialIncludesStateRef.current = null;

    if (!initial) return;

    const initialIds = initial.includeIds;
    const currentIncludes = manualIncludesDraftRef.current;
    const currentIds = currentIncludes.map((i) => i.id);

    // Check if order actually changed
    const orderChanged =
      initialIds.length === currentIds.length &&
      initialIds.some((id, idx) => id !== currentIds[idx]);

    if (!orderChanged) return;

    if (currentCourseId) {
      // Validate if all IDs are valid persisted UUIDs
      const allValidUuids = currentIds.every((id) =>
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          id,
        ),
      );

      if (allValidUuids && serverIncludes.length === currentIds.length) {
        setIsReorderingIncludes(true);
        try {
          await reorderIncludesMutation.mutateAsync({
            courseId: currentCourseId,
            payload: {
              orderedIds: currentIds,
            },
          });
          const reorderedServer = currentIds
            .map((id) => serverIncludes.find((s) => s.id === id))
            .filter(Boolean) as CourseIncludeItem[];
          setServerIncludes(reorderedServer);
          markExtrasControlSaved("inclusions");
        } catch (err: unknown) {
          markExtrasControlFailed("inclusions");
          // Rollback to previous order on failure
          setManualIncludesDraft(initial.previousIncludes);
          const errorMsg =
            (err as { message?: string })?.message ||
            "Failed to save inclusion order. Restored previous order.";
          setToastMessage({ message: errorMsg, type: "error" });
        } finally {
          setIsReorderingIncludes(false);
        }
      }
    }
  };

  // Certificate Handlers
  const handleToggleCertificate = async () => {
    if (isSavingCertificateRef.current) return;

    clearExtrasControlStatus("enableCertificate");
    const previousValue = extras.enableCertificate;
    const nextValue = !previousValue;

    // 1. Optimistic update
    setExtras((prev) => ({
      ...prev,
      enableCertificate: nextValue,
    }));

    isSavingCertificateRef.current = true;
    setIsSavingCertificate(true);

    try {
      // 2. Ensure course ID exists
      let targetCourseId = currentCourseId;
      if (!targetCourseId) {
        throw new Error(
          "Course draft must be created before enabling certificates. Please enter a course title first.",
        );
      }

      // 3. Directly call existing settings mutation
      const res = await upsertSettingsMutation.mutateAsync({
        courseId: targetCourseId,
        payload: {
          certificateEnabled: nextValue,
        },
      });

      // 4. Update serverExtras baseline
      const confirmedCertificate = res.certificateEnabled ?? nextValue;
      const newBaseline = normalizeExtrasState({
        enableCertificate: confirmedCertificate,
      });
      setServerExtras(newBaseline);
      setExtras((prev) => ({
        ...prev,
        enableCertificate: newBaseline.enableCertificate,
      }));
      markExtrasControlSaved("enableCertificate");
    } catch (err: unknown) {
      markExtrasControlFailed("enableCertificate");
      // 5. Rollback on failure
      setExtras((prev) => ({
        ...prev,
        enableCertificate: previousValue,
      }));
      const errorMsg =
        (err as { message?: string })?.message ||
        "Failed to update certificate setting.";
      setToastMessage({ message: errorMsg, type: "error" });
    } finally {
      isSavingCertificateRef.current = false;
      setIsSavingCertificate(false);
    }
  };

  const handleCertificateTemplateChange = (template: string) => {
    setExtras((prev) => ({ ...prev, certificateTemplate: template }));
  };

  const handleToggleAutoEmailCertificate = () => {
    setExtras((prev) => ({
      ...prev,
      autoEmailCertificate: !prev.autoEmailCertificate,
    }));
  };
  return {
    dragEnabledInclusionId,
    setDragEnabledInclusionId,
    focusedInclusionId,
    setFocusedInclusionId,
    handleAddManualInclusion,
    handleUpdateManualInclusionText,
    handleUpdateManualInclusionDetail,
    handleSetInclusionStyle,
    handleManualInclusionBlur,
    handleDeleteManualInclusion,
    failedRestoreInclude:
      failedRestoreInclude?.courseId === currentCourseId
        ? {
            label: failedRestoreInclude.line.text.trim() || "Untitled line",
          }
        : null,
    isRetryingRestoreInclude,
    handleRetryRestoreInclude,
    handleDismissFailedRestoreInclude,
    handleInclusionDragStart,
    handleInclusionDragOver,
    handleInclusionDragEnd,
    handleToggleCertificate,
    handleCertificateTemplateChange,
    handleToggleAutoEmailCertificate,
  };
}
