import { useCallback, useEffect, useRef, useState } from "react";
import { useCurrentUser } from "../../services/auth";
import {
  hasDiscussionDraftContent,
  type DiscussionDraft,
} from "../discussion-editor/types";
import {
  readKept,
  subscribeKept,
  useAccountKey,
  useKeptWriting,
  writeKept,
} from "../keptWriting";

/**
 * A new entry being written, kept for the tab under the account that writes
 * it. `restored` goes up when its text changed other than by typing: the
 * editor reads its text only as it mounts, so it is mounted again then.
 */
export function useNewEntryDraft(
  name: string,
  isValid: (value: unknown) => value is DiscussionDraft,
  empty: DiscussionDraft,
  /** While true, a refused entry is not put back: that would drop a paste. */
  isBusy?: () => boolean,
) {
  const { data: user } = useCurrentUser();
  const accountId = user?.id;
  const key = useAccountKey(name);
  const [kept, setKept] = useKeptWriting(name, isValid);
  const draft = kept ?? empty;
  const draftRef = useRef(draft);
  const [restored, setRestored] = useState(0);
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setRestored((current) => current + 1);
  }

  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  const setDraft = useCallback(
    (next: DiscussionDraft) => {
      draftRef.current = next;
      setKept(next);
    },
    [setKept],
  );

  const isBusyRef = useRef(isBusy);
  const openKeyRef = useRef(key);
  useEffect(() => {
    isBusyRef.current = isBusy;
    openKeyRef.current = key;
  }, [isBusy, key]);
  useEffect(
    () =>
      subscribeKept(() => {
        const returned = readKept(key, isValid);
        if (
          !returned ||
          !hasDiscussionDraftContent(returned) ||
          hasDiscussionDraftContent(draftRef.current) ||
          isBusyRef.current?.()
        )
          return;
        draftRef.current = returned;
        setRestored((current) => current + 1);
      }),
    [isValid, key],
  );

  // Drafts used to be kept under the plain name. As in
  // `readAccountScopedItem`, the first account to come takes one left there.
  // After the subscription above, so an open editor shows it too.
  useEffect(() => {
    if (!accountId) return;
    const left = readKept(name, isValid);
    if (!left) return;
    const words = readKept(key, isValid) ?? left;
    // Away first: a full storage has no room for both. Back again when the
    // account's own copy did not fit either.
    writeKept(name, null);
    if (hasDiscussionDraftContent(words) && !writeKept(key, words))
      writeKept(name, words);
  }, [accountId, isValid, key, name]);

  /** Puts a refused entry back for its writer, unless newer words are there. */
  const putBack = (refused: DiscussionDraft) => {
    const newer = readKept(key, isValid);
    // Another account's editor being busy is no reason to drop these words.
    const busy = openKeyRef.current === key && isBusy?.();
    if (!busy && !(newer && hasDiscussionDraftContent(newer)))
      writeKept(key, refused);
  };

  return { draft, setDraft, putBack, draftRef, restored };
}
