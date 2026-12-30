import type { ChatMessage } from "@veolms/contracts";

import { CHAT_OUTBOX_FORGOTTEN } from "../../lib/chatOutboxDb";
import type { OutgoingFile } from "../../services/chat";
import { chatDraftFiles } from "../../store/chatDraftFiles.store";
import { chatDrafts } from "../../store/chatDrafts.store";
import { chatDraftVoices } from "../../store/chatDraftVoices.store";
import {
  chatMediaEdits,
  type MediaEditState,
} from "../../store/chatMediaEdits.store";
import type { VoiceRecording } from "../useVoiceRecorder";

/** What was in the message box when Schedule was pressed. */
export interface ScheduledDraft {
  text: string;
  mentioned: { id: string; name: string }[];
  files: OutgoingFile[];
  edits: Map<string, Pick<MediaEditState, "image" | "video">>;
  voice: VoiceRecording | null;
  replyTo: ChatMessage | null;
}

/** Copied: sending changes the files themselves, and lets go of the edits. */
export function rememberFiles(
  files: readonly OutgoingFile[],
): Pick<ScheduledDraft, "files" | "edits"> {
  return {
    files: files.map((file) => ({ ...file })),
    edits: new Map(
      files.map(({ localId }) => {
        const { image, video } = chatMediaEdits.get(localId);
        return [localId, { image, video }];
      }),
    ),
  };
}

/** A chat whose message came back with Undo: its box opens the window again. */
interface Return {
  roomId: string;
  at: Date;
  files: boolean;
  replyTo: ChatMessage | null;
}
let back: Return | null = null;
if (typeof window !== "undefined") {
  // Signed out: the next person on this tab gets nothing back.
  window.addEventListener(CHAT_OUTBOX_FORGOTTEN, () => {
    back = null;
  });
}
const listeners = new Set<() => void>();

export function takeReturn(roomId: string): Return | null {
  if (back?.roomId !== roomId) return null;
  const taken = back;
  back = null;
  return taken;
}

export function onReturn(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Text, files and voice back in the box of their chat, as a draft. */
export function giveBack(roomId: string, draft: ScheduledDraft, at: Date) {
  for (const person of draft.mentioned) {
    chatDrafts.addMention(roomId, person.id, person.name);
  }
  if (draft.text) chatDrafts.add(roomId, draft.text);
  if (draft.files.length > 0) {
    for (const [localId, edits] of draft.edits) {
      if (edits.image || edits.video) chatMediaEdits.set(localId, edits);
    }
    chatDraftFiles.update(roomId, (current) => [
      ...draft.files.map((file) => ({
        ...file,
        previewUrl:
          file.kind === "image" || file.kind === "video"
            ? URL.createObjectURL(file.file)
            : null,
      })),
      ...current,
    ]);
  }
  if (draft.voice) chatDraftVoices.set(roomId, draft.voice);
  back = {
    roomId,
    at,
    files: draft.files.length > 0,
    replyTo: draft.replyTo,
  };
  for (const listener of listeners) listener();
}
