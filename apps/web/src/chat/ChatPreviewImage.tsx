import { useState, type ImgHTMLAttributes, type ReactNode } from "react";

import { sentPreviewUrl } from "../lib/chatSentFiles";
import { chatService } from "../services/chat";

/**
 * A bubble's small picture, loaded as it is: unlike ChatImage, it is never
 * kept as the file itself (the viewer must still get the full one). When it
 * cannot be read, `fallback` is shown: the kind's icon, never the whole
 * photo or video the sender just sent.
 */
export function ChatPreviewImage({
  previewUrl,
  fallback,
  onError,
  ...props
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  previewUrl: string;
  fallback: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  if (failed) return <>{fallback}</>;
  // The sender's own preview: shown from the bytes just made.
  const local = sentPreviewUrl(previewUrl);
  return (
    <img
      {...props}
      src={local ?? chatService.fileUrl({ url: previewUrl })}
      onError={(event) => {
        setFailed(true);
        onError?.(event);
      }}
    />
  );
}
