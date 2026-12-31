import type { ChatAttachment } from "@veolms/contracts";

import type { OutgoingFile } from "../services/chat";
import { LOST_PHOTO } from "./ChatImage";

/** A file still on this device, shown as the sent one will be. */
export function asAttachment(
  file: OutgoingFile,
  failed = false,
): ChatAttachment {
  return {
    id: file.localId,
    kind: file.kind,
    name: file.name,
    mimeType: file.mimeType,
    size: file.file.size,
    width: file.width ?? null,
    height: file.height ?? null,
    durationMs: file.durationMs ?? null,
    waveform: file.waveform ?? null,
    transcript: null,
    url:
      file.previewUrl ??
      (file.kind === "image" && failed ? LOST_PHOTO : "blob:pending"),
  };
}
