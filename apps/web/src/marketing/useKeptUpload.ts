import { useCallback, useEffect, useRef, useState } from "react";

import { getApiError, isFinalRefusal } from "../lib/api-error";
import {
  forgetKeptFile,
  keepFile,
  readKeptFile,
} from "../lib/autosync/keptFiles";

/**
 * A file field's upload that survives a reload or a lost connection: the
 * chosen file stays on this device until `onUploaded` has put the result in
 * the form. It is tried again when the field opens and when the connection
 * comes back.
 */
export function useKeptUpload<TResult>({
  slot,
  check,
  upload,
  onUploaded,
}: {
  /** Names this field of this thing; the same after a reload. */
  slot: string;
  /** Why a file can't be used, or empty. */
  check: (file: File) => string;
  upload: (
    file: File,
    onProgress: (percent: number) => void,
    signal: AbortSignal,
  ) => Promise<TResult>;
  onUploaded: (result: TResult) => void;
}) {
  /** Chosen and not in the form yet. */
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState("");
  const latest = useRef({ slot, check, upload, onUploaded });
  // The form as it is when the upload ends, not as it was when it began.
  latest.current = { slot, check, upload, onUploaded };
  const abort = useRef<AbortController | null>(null);
  /** Counts choices, so a slow read never replaces a newer one. */
  const choices = useRef(0);

  const run = useCallback(async (next: File) => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setFile(next);
    setError("");
    setProgress(0);
    try {
      const result = await latest.current.upload(
        next,
        setProgress,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      latest.current.onUploaded(result);
      void forgetKeptFile(latest.current.slot);
      setFile(null);
    } catch (failure) {
      if (controller.signal.aborted) return;
      const { status, message } = getApiError(failure);
      setError(message);
      // Sent again it would only be refused again.
      if (isFinalRefusal(status)) {
        void forgetKeptFile(latest.current.slot);
        setFile(null);
      }
    }
    setProgress(null);
  }, []);

  const choose = useCallback(
    (next: File) => {
      const refused = latest.current.check(next);
      if (refused) {
        setError(refused);
        return;
      }
      choices.current += 1;
      void keepFile(latest.current.slot, next);
      void run(next);
    },
    [run],
  );

  /** Lets the chosen file go: removed, or something else used instead. */
  const clear = useCallback(() => {
    choices.current += 1;
    abort.current?.abort();
    void forgetKeptFile(latest.current.slot);
    setFile(null);
    setProgress(null);
    setError("");
  }, []);

  useEffect(() => {
    let gone = false;
    const at = choices.current;
    void readKeptFile(latest.current.slot).then((kept) => {
      if (gone || !kept || choices.current !== at) return;
      // A file of another kind than the field now takes.
      if (latest.current.check(kept)) void forgetKeptFile(latest.current.slot);
      else void run(kept);
    });
    // Leaving stops the upload; the file stays for next time.
    return () => {
      gone = true;
      abort.current?.abort();
    };
  }, [run]);

  const failed = file !== null && progress === null;
  useEffect(() => {
    if (!failed) return;
    const retry = () => void run(file);
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [failed, file, run]);

  useEffect(() => {
    if (!file || !/^(image|video)\//u.test(file.type)) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => {
      URL.revokeObjectURL(url);
      setPreview("");
    };
  }, [file]);

  return {
    choose,
    clear,
    retry: () => {
      if (file) void run(file);
    },
    /** The chosen file while it is not in the form yet. */
    file,
    preview,
    progress,
    error,
    failed,
  };
}
