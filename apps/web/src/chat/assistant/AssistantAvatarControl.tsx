import { ImageSquareIcon as ImageSquare } from "@phosphor-icons/react/ImageSquare";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type { UseMutationResult } from "@tanstack/react-query";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { getApiError } from "../../lib/api-error";

import { resolveAvatarUploadContentType } from "../../services/auth/auth.service";

const AssistantAvatarCropDialog = lazy(() =>
  import("./AssistantAvatarCropDialog").then((m) => ({
    default: m.AssistantAvatarCropDialog,
  })),
);

const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

/**
 * Shared menu + cropper + uploader for changing a chat bot's profile image
 * from either Contact info or Chat Settings.
 */
export function AssistantAvatarMenu({
  name,
  upload,
  remove,
  hasPhoto,
  onToast,
  triggerAriaLabel,
  triggerClassName,
  align = "center",
  children,
}: {
  /** The bot's name, as the messages say it. */
  name: string;
  upload: UseMutationResult<unknown, Error, File>;
  remove: UseMutationResult<unknown, Error, void>;
  hasPhoto: boolean;
  onToast: (message: string) => void;
  triggerAriaLabel: string;
  triggerClassName: string;
  align?: "start" | "center" | "end";
  children: (busy: boolean) => ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [cropSource, setCropSource] = useState<{
    url: string;
    name: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (cropSource) URL.revokeObjectURL(cropSource.url);
    };
  }, [cropSource]);

  const busy = upload.isPending || remove.isPending;

  function closeCrop() {
    setCropSource((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
  }

  async function saveFile(file: File) {
    if (file.size > MAX_UPLOAD_BYTES) {
      onToast("Choose an image that compresses under 2 MB.");
      return;
    }
    try {
      await upload.mutateAsync(file);
      closeCrop();
      onToast(`${name}'s profile photo updated.`);
    } catch (error) {
      onToast(getApiError(error).message);
    }
  }

  async function onPick(file: File) {
    const contentType = resolveAvatarUploadContentType(file);
    if (!contentType) {
      onToast("Choose a JPEG, PNG, WebP, or GIF image.");
      return;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      onToast("Choose an image of 20 MB or smaller.");
      return;
    }
    if (contentType === "image/gif") {
      if (file.size > MAX_UPLOAD_BYTES) {
        onToast("Animated GIFs must be 2 MB or smaller.");
        return;
      }
      await saveFile(file);
      return;
    }
    const url = URL.createObjectURL(file);
    setCropSource((prev) => {
      if (prev) URL.revokeObjectURL(prev.url);
      return { url, name: file.name };
    });
  }

  async function onRemove() {
    try {
      await remove.mutateAsync();
      onToast(`${name}'s custom photo removed.`);
    } catch (error) {
      onToast(getApiError(error).message);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={triggerAriaLabel}
          disabled={busy}
          className={triggerClassName}
        >
          {children(busy)}
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align} className="w-52 min-w-0">
          <DropdownMenuItem onClick={() => inputRef.current?.click()}>
            <ImageSquare size={18} aria-hidden="true" />
            {hasPhoto ? "Change photo" : "Upload photo"}
          </DropdownMenuItem>
          {hasPhoto ? (
            <DropdownMenuItem
              className="text-red-500"
              onClick={() => void onRemove()}
            >
              <Trash size={18} aria-hidden="true" />
              Remove photo
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void onPick(file);
        }}
      />

      {cropSource ? (
        <Suspense fallback={null}>
          <AssistantAvatarCropDialog
            name={name}
            imageUrl={cropSource.url}
            fileName={cropSource.name}
            saving={upload.isPending}
            onClose={closeCrop}
            onConfirm={saveFile}
          />
        </Suspense>
      ) : null}
    </>
  );
}
