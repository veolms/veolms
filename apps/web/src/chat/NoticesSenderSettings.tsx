import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { NOTICES_SENDER_NAME_MAX_LENGTH } from "@veolms/contracts";
import { useId, useRef, useState, type ChangeEvent } from "react";

import {
  useNoticesSender,
  useUpdateNoticesSender,
  useUploadNoticesSenderLogo,
} from "../services/ta-accounts";
import { ChatAvatar } from "./ChatAvatar";
import { SettingsRow } from "./ChatControls";

const MAX_LOGO_BYTES = 20 * 1024 * 1024;

/**
 * The name and picture of the chat that sends account notices (a TA
 * account's sign-in codes), the academy's name and the app icon to start with.
 */
export function NoticesSenderSettings({
  onToast,
}: {
  onToast: (message: string) => void;
}) {
  const ids = useId();
  const sender = useNoticesSender();
  const update = useUpdateNoticesSender();
  const upload = useUploadNoticesSenderLogo();
  const fileRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState<string | null>(null);
  const shownName = name ?? sender.data?.name ?? "";
  const busy = update.isPending || upload.isPending;

  const saveName = () => {
    const next = shownName.trim();
    if (!next || next === sender.data?.name) {
      setName(null);
      return;
    }
    update.mutate(
      { name: next },
      {
        onSuccess: () => {
          setName(null);
          onToast("Name saved.");
        },
        onError: (error) => onToast(error.message || "Couldn’t save that."),
      },
    );
  };

  const pickFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_LOGO_BYTES) {
      onToast("Choose a picture that is 20 MB or smaller.");
      return;
    }
    upload.mutate(file, {
      onSuccess: () => onToast("Picture saved."),
      onError: (error) => onToast(error.message || "Couldn’t save that."),
    });
  };

  if (sender.isError) {
    return (
      <p role="alert" className="m-0 px-4 py-4 text-sm text-rose-500">
        {sender.error.message || "Couldn’t load the notices chat."}
      </p>
    );
  }

  return (
    <>
      <div className="flex items-center gap-4 px-4 py-4">
        <ChatAvatar
          name={shownName || "Notices"}
          url={sender.data?.avatarUrl ?? null}
          size="xl"
          className="size-16 text-[1.2rem]"
        />
        <p className="m-0 min-w-0 text-[0.84rem] leading-snug text-(--muted)">
          Account notices, such as a TA account&apos;s sign-in codes, arrive in
          a chat from this name and picture. Nobody can reply to it.
        </p>
      </div>

      <div className="px-4 pb-3">
        <label
          htmlFor={`${ids}-name`}
          className="mb-1.5 block text-[0.84rem] font-medium text-(--text)"
        >
          Name
        </label>
        <input
          id={`${ids}-name`}
          type="text"
          value={shownName}
          maxLength={NOTICES_SENDER_NAME_MAX_LENGTH}
          disabled={sender.isPending || busy}
          onChange={(event) => setName(event.target.value)}
          onBlur={saveName}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              saveName();
            }
          }}
          placeholder={sender.data?.academyName ?? "Academy name"}
          className="h-11 w-full rounded-xl border border-solid border-(--chat-line) bg-(--chat-panel) px-3 text-[0.95rem] text-(--text) outline-none focus:border-(--accent) disabled:opacity-60"
        />
      </div>

      <div className="my-1 h-px bg-(--chat-line)" />
      <SettingsRow
        title={upload.isPending ? "Saving picture…" : "Upload a picture"}
        note="A square image looks best"
        icon={<UploadSimple size={22} />}
        onClick={busy ? undefined : () => fileRef.current?.click()}
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        onChange={pickFile}
      />
      {sender.data?.appIconUrl ? (
        <SettingsRow
          title="Use the app icon"
          note="The square icon learners see on their home screen"
          icon={<ArrowCounterClockwise size={22} />}
          onClick={
            busy
              ? undefined
              : () =>
                  update.mutate(
                    { useAppIcon: true },
                    {
                      onSuccess: () => onToast("App icon in use."),
                      onError: (error) =>
                        onToast(error.message || "Couldn’t save that."),
                    },
                  )
          }
        />
      ) : null}
    </>
  );
}
