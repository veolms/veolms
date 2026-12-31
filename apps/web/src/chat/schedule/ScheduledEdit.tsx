import {
  CHAT_BODY_MAX_CHARS,
  CHAT_MAX_ATTACHMENTS_PER_MESSAGE,
  CHAT_UPLOAD_MIME_TYPES,
} from "@veolms/contracts";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { PaperPlaneRightIcon as PaperPlaneRight } from "@phosphor-icons/react/PaperPlaneRight";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useEffect, useId, useRef, useState, type RefObject } from "react";

import { cn } from "../../lib/utils";
import { useChatRoom, type OutgoingFile } from "../../services/chat";
import { chatIconButton } from "../ChatControls";
import { ChatFileError, prepareFile } from "../chatMedia";
import { MediaViewer } from "../MediaViewer";
import { viewableMediaOf } from "../MessageAttachments";
import { asAttachment } from "../outgoingAttachment";
import { ScheduledFileTile } from "./ScheduledFileTile";
import { isVoice } from "./ScheduledFiles";
import { ScheduledAvatar } from "./ScheduledRow";
import { ScheduledTimeButton } from "./ScheduledTimeButton";
import { ScheduledVoice } from "./ScheduledVoice";
import { showScheduleNote } from "./scheduleNote.store";
import { DANGER, MAIN_BUTTON, PLAIN_BUTTON } from "./scheduleStyles";
import { UnsavedEditGuard, type AskBeforeLeaving } from "./UnsavedEditGuard";
import type { ScheduledChanges, ScheduledItem } from "./useScheduled";

const ANY_FILE = Object.values(CHAT_UPLOAD_MIME_TYPES).flat().join(",");
const label = "block text-[0.84rem] text-(--muted)";
const idsOf = (files: { id: string }[]) =>
  files
    .map((file) => file.id)
    .sort()
    .join();

/** One message that waits, open: its files, its text and its time. */
export function ScheduledEdit({
  item,
  changes,
  askRef,
  onDone,
  onBack,
}: {
  item: ScheduledItem;
  changes: ScheduledChanges;
  askRef: RefObject<AskBeforeLeaving>;
  /** Saved, sent or deleted: to the list. */
  onDone: () => void;
  /** To the list, asking first when something is not saved. */
  onBack: () => void;
}) {
  const textId = useId();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  // What was changed here; the rest is as the message is by now, as it may
  // be changed on another device or its files arrive meanwhile.
  const [typed, setTyped] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Date | null>(null);
  const [added, setAdded] = useState<OutgoingFile[]>([]);
  const [takenOut, setTakenOut] = useState<string[]>([]);
  const [takenGoing, setTakenGoing] = useState<OutgoingFile[]>([]);
  const body = typed ?? item.body;
  const sendAt = chosen ?? item.sendAt;
  const saved = item.saved.filter(
    ({ id }) =>
      !takenOut.includes(id) &&
      // One taken out here while it went up stays out.
      !takenGoing.some((file) => file.attachment?.id === id),
  );
  const going = [...item.going, ...added].filter(
    ({ localId }) => !takenGoing.some((file) => file.localId === localId),
  );
  const [timeOpen, setTimeOpen] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [saving, setSaving] = useState(false);
  /** Picked files being read: not saved or sent without them. */
  const [reading, setReading] = useState(0);
  const busy = saving || reading > 0;
  const [viewing, setViewing] = useState<number | null>(null);
  const room = useChatRoom(item.roomId).data;

  // Pictures of files added here: let go of with this view, as each message
  // makes its own when it is saved.
  const madeRef = useRef<string[]>([]);
  useEffect(
    () => () => {
      for (const url of madeRef.current) URL.revokeObjectURL(url);
    },
    [],
  );

  const files = [...saved, ...going.map((file) => asAttachment(file))];
  const unsaved =
    body.trim() !== item.body.trim() ||
    +sendAt !== +item.sendAt ||
    idsOf(files) !== idsOf(item.attachments);
  const viewable = viewableMediaOf(files);
  const voice = files.find(isVoice);

  async function add(picked: File[]) {
    const space = CHAT_MAX_ATTACHMENTS_PER_MESSAGE - files.length;
    setReading((count) => count + 1);
    for (const file of picked.slice(0, space)) {
      try {
        const ready = await prepareFile(file, false, room?.me.uploadMaxBytes);
        ready.previewUrl ??= URL.createObjectURL(ready.file);
        madeRef.current.push(ready.previewUrl);
        setAdded((current) => [...current, ready]);
      } catch (error) {
        showScheduleNote({
          icon: "file",
          text:
            error instanceof ChatFileError
              ? error.message
              : "This file can't be sent.",
        });
      }
    }
    setReading((count) => count - 1);
    if (picked.length > space) {
      showScheduleNote({
        icon: "file",
        text: `Up to ${CHAT_MAX_ATTACHMENTS_PER_MESSAGE} files in one message`,
      });
    }
  }

  async function finish(now: boolean) {
    if (busy) return;
    const text = typed === null ? item.body : typed.trim();
    if (!text && files.length === 0) {
      setEmpty(true);
      textRef.current?.focus();
      return;
    }
    if (!now && +sendAt <= Date.now()) {
      setTimeOpen(true);
      return;
    }
    setSaving(true);
    const changed = { body: text, sendAt, saved, going };
    const done = now
      ? await changes.sendNow(item, changed)
      : await changes.save(item, changed);
    setSaving(false);
    if (done) onDone();
  }

  return (
    <aside
      aria-label="Scheduled message"
      className="flex h-full min-h-0 w-full flex-col bg-(--chat-panel)"
    >
      <div className="flex h-16 shrink-0 items-center gap-3 border-0 border-b border-solid border-(--chat-line) px-3">
        <button
          type="button"
          className={chatIconButton}
          aria-label="Back to all scheduled messages"
          onClick={onBack}
        >
          <ArrowLeft size={22} weight="regular" />
        </button>
        <h2 className="m-0 min-w-0 flex-1 truncate text-[1.05rem] font-semibold text-(--text)">
          Scheduled message
        </h2>
        <button
          type="button"
          className={chatIconButton}
          aria-label="Delete"
          title="Delete"
          disabled={busy}
          onClick={() => {
            void changes.remove(item).then((gone) => {
              if (gone) onDone();
            });
          }}
        >
          <Trash size={20} weight="regular" />
        </button>
      </div>
      <form
        className="flex min-h-0 flex-1 flex-col gap-4.5 overflow-y-auto px-5 pt-5 pb-6"
        onSubmit={(event) => {
          event.preventDefault();
          void finish(false);
        }}
      >
        <div className="flex items-center gap-3 text-[0.94rem] font-semibold">
          <ScheduledAvatar item={item} />
          <span className="min-w-0 truncate">{item.room.title}</span>
        </div>

        {voice ? (
          <div>
            <span className={label}>Voice message</span>
            <ScheduledVoice
              voice={voice}
              className="mt-1.75 h-14 rounded-xl border border-solid border-(--chat-line-strong) bg-(--chat-bg) pr-3.5 pl-2"
            />
          </div>
        ) : (
          <>
            <div>
              <span className={label}>
                {files.length > 0 ? `Files, ${files.length}` : "Files"}
              </span>
              <div className="mt-2.25 grid grid-cols-3 gap-3">
                {files.map((file) => (
                  <ScheduledFileTile
                    key={file.id}
                    file={file}
                    onLook={() =>
                      setViewing(
                        viewable.findIndex(
                          (one) => one.attachment.id === file.id,
                        ),
                      )
                    }
                    onRemove={() => {
                      const mine = going.filter((f) => f.localId === file.id);
                      if (mine.length > 0) {
                        setTakenGoing((all) => [...all, ...mine]);
                      } else setTakenOut((all) => [...all, file.id]);
                    }}
                  />
                ))}
                {files.length < CHAT_MAX_ATTACHMENTS_PER_MESSAGE ? (
                  <button
                    type="button"
                    aria-label="Add files"
                    onClick={() => pickRef.current?.click()}
                    className="flex aspect-[1.12] cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-solid border-(--chat-line-strong) bg-transparent text-[0.81rem]! text-(--text-secondary) hover:bg-(--chat-hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
                  >
                    <Plus size={22} weight="regular" />
                    <span>Add</span>
                  </button>
                ) : null}
              </div>
              <input
                ref={pickRef}
                type="file"
                accept={ANY_FILE}
                multiple
                hidden
                onChange={(event) => {
                  void add([...(event.target.files ?? [])]);
                  event.target.value = "";
                }}
              />
            </div>
            <div>
              <label className={label} htmlFor={textId}>
                {files.length > 0 ? "Caption" : "Message"}
              </label>
              <textarea
                id={textId}
                ref={textRef}
                maxLength={CHAT_BODY_MAX_CHARS}
                value={body}
                aria-invalid={empty}
                aria-describedby={empty ? `${textId}-empty` : undefined}
                onChange={(event) => {
                  setTyped(event.target.value);
                  setEmpty(false);
                }}
                className="mt-1.75 block field-sizing-content max-h-80 min-h-33 w-full resize-none rounded-xl border border-solid border-(--chat-line-strong) bg-(--chat-bg) px-3.5 py-3 text-[0.94rem]! leading-5.75! text-(--text) outline-none focus:border-(--accent) max-[640px]:text-base!"
              />
              {empty ? (
                <p
                  id={`${textId}-empty`}
                  role="alert"
                  className={cn("m-0 mt-1.5 text-[0.84rem]", DANGER)}
                >
                  Write the message first
                </p>
              ) : null}
            </div>
          </>
        )}

        {item.problem ? (
          <p className="m-0 text-[0.84rem] leading-4.75 text-(--text-secondary)">
            <b className={cn("font-semibold", DANGER)}>Not sent</b>
            <br />
            {item.problem}
          </p>
        ) : null}
        <div>
          <span className={label}>Goes out</span>
          <ScheduledTimeButton
            boxed
            at={sendAt}
            open={timeOpen}
            onOpenChange={setTimeOpen}
            onSave={setChosen}
          />
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            className={PLAIN_BUTTON}
            disabled={busy}
            onClick={() => void finish(true)}
          >
            <PaperPlaneRight size={17} weight="regular" aria-hidden="true" />
            Send now
          </button>
          <button type="submit" className={MAIN_BUTTON} disabled={busy}>
            Save
          </button>
        </div>
      </form>
      {viewing !== null && viewable[viewing] ? (
        <MediaViewer
          items={viewable}
          index={viewing}
          onIndex={setViewing}
          onClose={() => setViewing(null)}
        />
      ) : null}
      <UnsavedEditGuard unsaved={unsaved} askRef={askRef} />
    </aside>
  );
}
