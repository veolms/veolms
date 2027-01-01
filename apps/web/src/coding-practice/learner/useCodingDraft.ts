import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type {
  CodingFile,
  CodingLesson,
  CurrentUserResponse,
} from "@veolms/contracts";
import { useCurrentUser } from "../../services/auth";
import { authKeys } from "../../services/auth/auth.keys";
import { codingPracticeService } from "../../services/coding-practice";
import { authStore } from "../../store/auth.store";
import { deviceKey, readDeviceDraft, writeDeviceDraft } from "./deviceStore";
import type { ActiveTime } from "./useActiveTime";
import type { SaveStatus } from "./WorkspaceHeaderParts";

const DEVICE_SAVE_DELAY_MS = 400;
/** The server gets the code this long after typing stops. */
const SERVER_SAVE_DELAY_MS = 4_000;

/** Saved content laid over the starter: read-only files always the starter's. */
export function overlayFiles(
  starter: CodingFile[],
  saved: { path: string; content: string }[] | undefined,
): CodingFile[] {
  return starter.map((file) => {
    if (file.readOnly) return file;
    const match = saved?.find((item) => item.path === file.path);
    return match ? { ...file, content: match.content } : file;
  });
}

export function editableOnly(files: CodingFile[]) {
  return files
    .filter((file) => !file.readOnly)
    .map((file) => ({ path: file.path, content: file.content }));
}

/**
 * The learner's code for a lesson. Starts from the newest of: the code on
 * this device, the server's copy (another device, the last submit), the
 * starter. Every change is kept on the device at once, and on the server a
 * few seconds after typing stops and when the learner leaves the lesson or
 * the page goes to the background.
 *
 * Which copy is newer is judged on the server's clock: the device copy
 * wins unless the server's changed after this device last had it (another
 * device, a submit). Comparing the device's own clock with the server's
 * could hand back older code on a device whose clock runs behind.
 */
export function useCodingDraft(lesson: CodingLesson, activeTime?: ActiveTime) {
  const assignmentId = lesson.assignment.id;
  const versionId = lesson.exercise.versionId;
  const starter = lesson.exercise.starterFiles;
  /** Staff trying a question as a student: the code is kept nowhere. */
  const preview = lesson.preview === true;
  // Whose code this is: fixed, so it is never saved as another account's when
  // someone else signs in (in another tab) while it is open.
  const userId = useCurrentUser().data?.id;
  const [owner] = useState(userId);
  const key = deviceKey(owner, assignmentId);
  const queryClient = useQueryClient();
  const isMine = useCallback(
    () =>
      // The store hears of another account first, before the cached answer.
      authStore.getLastSignedInUserId() === owner &&
      queryClient.getQueryData<CurrentUserResponse>(authKeys.me())?.id ===
        owner,
    [queryClient, owner],
  );

  const initial = useMemo(() => {
    const device = preview ? null : readDeviceDraft(key);
    const server = lesson.draft;
    const serverAt = server ? Date.parse(server.updatedAt) || 0 : 0;
    const deviceWins =
      device !== null &&
      (!server ||
        (device.serverAt !== undefined
          ? serverAt <= device.serverAt
          : device.savedAt >= serverAt));
    const chosen = deviceWins
      ? { versionId: device.versionId, files: device.files }
      : server
        ? { versionId: server.versionId, files: server.files }
        : null;
    return {
      serverAt: Math.max(serverAt, deviceWins ? (device.serverAt ?? 0) : 0),
      files: overlayFiles(starter, chosen?.files),
      fromOlderVersion: Boolean(chosen && chosen.versionId !== versionId),
      serverSnapshot: server
        ? JSON.stringify(editableOnly(overlayFiles(starter, server.files)))
        : JSON.stringify(editableOnly(starter)),
    };
    // Read once when the lesson's exercise is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignmentId, versionId]);

  const [files, setFiles] = useState<CodingFile[]>(initial.files);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const activeRef = useRef(activeTime);
  activeRef.current = activeTime;
  const [fromOlderVersion, setFromOlderVersion] = useState(
    initial.fromOlderVersion,
  );
  const filesRef = useRef(files);
  filesRef.current = files;
  const serverSnapshot = useRef(initial.serverSnapshot);
  /** The server's copy as this device last had it (server clock). */
  const serverAt = useRef(initial.serverAt);

  /**
   * When this editor last gave its code to the device, taken or not: a full
   * browser refuses it and keeps an older copy.
   */
  const keptAt = useRef(0);
  const keepOnDevice = useCallback(
    (current: CodingFile[]) => {
      if (preview) return;
      // An earlier editor's save may have been answered since this one opened.
      const seen = readDeviceDraft(key)?.serverAt ?? 0;
      serverAt.current = Math.max(serverAt.current, seen);
      keptAt.current = Date.now();
      writeDeviceDraft(key, {
        versionId,
        files: editableOnly(current),
        savedAt: keptAt.current,
        serverAt: serverAt.current || undefined,
      });
    },
    [key, versionId, preview],
  );

  // Kept on the device a moment after every change. Only opening a question
  // keeps nothing: that could put this copy over newer code of another tab.
  const deviceSaveWaits = useRef(false);
  useEffect(() => {
    if (files === initial.files) return undefined;
    deviceSaveWaits.current = true;
    const timer = window.setTimeout(() => {
      deviceSaveWaits.current = false;
      keepOnDevice(files);
    }, DEVICE_SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [keepOnDevice, files, initial]);

  // And on the server a few seconds after typing stops, so another device,
  // or this one after its storage was cleared, finds it too.
  const saving = useRef(false);
  useEffect(() => {
    if (preview) return undefined;
    const timer = window.setTimeout(() => {
      const current = editableOnly(filesRef.current);
      const text = JSON.stringify(current);
      if (saving.current || !isMine()) return;
      if (text === serverSnapshot.current) {
        setSaveStatus((status) => (status === "unsaved" ? "saved" : status));
        return;
      }
      saving.current = true;
      setSaveStatus("saving");
      const activeSeconds = activeRef.current?.take() ?? 0;
      codingPracticeService
        .saveDraft(assignmentId, {
          versionId,
          files: current,
          ...(activeSeconds ? { activeSeconds } : {}),
        })
        .then(({ savedAt }) => {
          serverSnapshot.current = text;
          // Answers can come out of order: never back to an older one.
          serverAt.current = Math.max(
            serverAt.current,
            Date.parse(savedAt) || 0,
          );
          // The question may have been left and opened again before this
          // answer came: that newer code stays, as newer than the server's.
          const kept = readDeviceDraft(key);
          if (kept && kept.savedAt > keptAt.current)
            writeDeviceDraft(key, {
              ...kept,
              serverAt: Math.max(kept.serverAt ?? 0, serverAt.current),
            });
          else keepOnDevice(filesRef.current);
          setSaveStatus(
            JSON.stringify(editableOnly(filesRef.current)) === text
              ? "saved"
              : "unsaved",
          );
        })
        .catch(() => {
          // Offline or refused: the device keeps it; the next pause or
          // leaving the lesson tries again.
          activeRef.current?.giveBack(activeSeconds);
          setSaveStatus("offline");
        })
        .finally(() => {
          saving.current = false;
        });
    }, SERVER_SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [assignmentId, versionId, files, key, keepOnDevice, preview, isMine]);

  const flushToServer = useCallback(() => {
    if (preview || !isMine()) return;
    const current = JSON.stringify(editableOnly(filesRef.current));
    if (current === serverSnapshot.current) return;
    serverSnapshot.current = current;
    codingPracticeService.saveDraftOnLeave(assignmentId, {
      versionId,
      files: editableOnly(filesRef.current),
    });
  }, [assignmentId, versionId, preview, isMine]);

  // Leaving the lesson, closing the tab, or switching apps on a phone. The
  // device's copy goes under its owner's key, so it is kept even when another
  // account has signed in; the server only gets it from its owner.
  useEffect(() => {
    const keepNow = () => {
      if (deviceSaveWaits.current) {
        deviceSaveWaits.current = false;
        keepOnDevice(filesRef.current);
      }
      flushToServer();
    };
    const onHidden = () => {
      if (document.visibilityState === "hidden") keepNow();
    };
    window.addEventListener("pagehide", keepNow);
    document.addEventListener("visibilitychange", onHidden);
    return () => {
      window.removeEventListener("pagehide", keepNow);
      document.removeEventListener("visibilitychange", onHidden);
      keepNow();
    };
  }, [flushToServer, keepOnDevice]);

  // The ref moves with every keystroke, before React re-renders: Run or
  // Submit pressed in the same moment as an edit (Ctrl+Enter right after a
  // paste) must still see that edit.
  const updateFile = useCallback((path: string, content: string) => {
    const next = filesRef.current.map((file) =>
      file.path === path && !file.readOnly ? { ...file, content } : file,
    );
    filesRef.current = next;
    setFiles(next);
    setSaveStatus((status) => (status === "offline" ? status : "unsaved"));
  }, []);

  /** The files as they are now, edits not yet rendered included. */
  const latestFiles = useCallback(() => filesRef.current, []);

  const replaceFiles = useCallback(
    (saved: { path: string; content: string }[]) => {
      setFiles(overlayFiles(starter, saved));
      setFromOlderVersion(false);
    },
    [starter],
  );

  const resetToStarter = useCallback(() => {
    setFiles(starter);
    setFromOlderVersion(false);
  }, [starter]);

  /** The server has this code now (it was just submitted). */
  const markSaved = useCallback(
    (saved: { path: string; content: string }[]) => {
      serverSnapshot.current = JSON.stringify(saved);
      // Edits made since the submit are not on the server yet.
      setSaveStatus(
        JSON.stringify(editableOnly(filesRef.current)) ===
          serverSnapshot.current
          ? "saved"
          : "unsaved",
      );
    },
    [],
  );

  return {
    files,
    latestFiles,
    updateFile,
    replaceFiles,
    resetToStarter,
    markSaved,
    saveStatus,
    fromOlderVersion,
    /** Kept as code for this version, so the notice does not come back. */
    dismissOlderVersion: () => {
      setFromOlderVersion(false);
      keepOnDevice(filesRef.current);
    },
  };
}
