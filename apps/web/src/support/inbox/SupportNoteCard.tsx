import { ArrowBendUpRightIcon as ArrowBendUpRight } from "@phosphor-icons/react/ArrowBendUpRight";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { LockSimpleIcon as LockSimple } from "@phosphor-icons/react/LockSimple";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PushPinIcon as PushPin } from "@phosphor-icons/react/PushPin";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import type { SupportMessage } from "@veolms/contracts/support";
import { useContext, useState, type KeyboardEvent } from "react";

import { TimeAgo } from "../../components/TimeAgo";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { copyTextToClipboard } from "../../lib/clipboard";
import { shortId } from "../../components/addressIds";
import { useSupportMessageAction } from "../../services/support";
import { SupportMessageBody } from "../SupportConversation";
import {
  SupportDeleteConfirm,
  SupportMessageEditor,
  useBackToMenu,
  useEditWaiting,
} from "./SupportMessageEditing";
import { CardActionBar } from "./CardActionBar";
import { SaySupport } from "./ListNotice";
import { AssigneeAvatar, clearMutedClasses } from "./supportQueueCatalog";

const barButton =
  "relative tap-area grid size-7 place-items-center rounded-md text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:opacity-40";

/** The address that opens this ticket scrolled to the note. */
export function noteLink(ticketId: string, messageId: string): string {
  const url = new URL(window.location.href);
  url.search = "";
  url.searchParams.set("ticket", shortId(ticketId));
  url.searchParams.set("note", shortId(messageId));
  return url.toString();
}

/**
 * A team note: amber, with a lock, for the team only. On hover (or
 * focus) its actions appear: edit, pin, copy link, and a menu with hand off
 * and delete. Edited in place; deleted after a confirmation inside it.
 */
export function SupportNoteCard({
  ticketId,
  note,
  canChange,
  canPin,
  highlighted,
  onHandOff,
}: {
  ticketId: string;
  note: SupportMessage;
  /** Its author or an admin: may edit and delete it. */
  canChange: boolean;
  /** Anyone who can manage support may pin it. */
  canPin: boolean;
  /** Opened from a link to this note. */
  highlighted: boolean;
  onHandOff: () => void;
}) {
  const action = useSupportMessageAction(ticketId);
  const editWaiting = useEditWaiting(note.id);
  const [mode, setMode] = useState<"view" | "edit" | "delete">(
    canChange && editWaiting ? "edit" : "view",
  );
  const cardRef = useBackToMenu(mode);
  const say = useContext(SaySupport);

  const startEdit = () => setMode("edit");
  const save = (content: string) =>
    action.mutateAsync({ type: "edit", messageId: note.id, content });
  const togglePin = () =>
    action.mutate({ type: "pin", messageId: note.id, pinned: !note.pinned });
  const copyLink = async () => {
    if (await copyTextToClipboard(noteLink(ticketId, note.id)))
      say("Link copied");
  };
  // E edits and P pins while the note has the keyboard.
  const onCardKeyDown = (event: KeyboardEvent<HTMLLIElement>) => {
    if (mode !== "view" || event.target !== event.currentTarget) return;
    if (event.key === "e" && canChange) {
      event.preventDefault();
      startEdit();
    } else if (event.key === "p" && canPin) {
      event.preventDefault();
      togglePin();
    }
  };

  const deleting = mode === "delete";
  return (
    <li
      ref={cardRef}
      id={`support-note-${note.id}`}
      tabIndex={-1}
      onKeyDown={onCardKeyDown}
      className={`group relative flex gap-3 rounded-2xl p-3.5 ring-1 ring-inset transition-shadow outline-none ${
        deleting
          ? "bg-rose-500/8 ring-rose-500/35"
          : `bg-amber-400/8 ring-amber-400/30 ${clearMutedClasses}`
      } ${highlighted ? "ring-2 ring-amber-400/70" : ""}`}
    >
      <AssigneeAvatar person={note.author} size={28} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pr-28 text-xs max-sm:pr-8">
          <span className="text-sm font-semibold text-(--text)">
            {note.author.name}
          </span>
          <span className="inline-flex items-center gap-1 font-semibold text-amber-600 [:root[data-theme=dark]_&]:text-amber-300">
            <LockSimple size={12} weight="fill" aria-hidden="true" />
            Team note
          </span>
          {note.pinned ? (
            <span className="inline-flex items-center gap-1 text-(--muted)">
              <PushPin size={12} weight="fill" aria-hidden="true" />
              Pinned
            </span>
          ) : null}
          <span className="text-(--muted)">
            <TimeAgo value={note.createdAt} />
            {note.editedAt ? ", edited" : ""}
          </span>
        </div>

        {mode === "edit" ? (
          <SupportMessageEditor
            messageId={note.id}
            content={note.content}
            label="Edit note"
            note
            saving={action.isPending}
            onSave={save}
            onClose={() => setMode("view")}
          />
        ) : (
          <div className={`mt-1 ${deleting ? "opacity-60" : ""}`}>
            <SupportMessageBody
              content={note.content}
              attachments={note.attachments}
              label={`Team note from ${note.author.name}`}
            />
          </div>
        )}

        {deleting ? (
          <SupportDeleteConfirm
            title="Delete this note?"
            text="Delete this note? This cannot be undone."
            confirmLabel="Delete note"
            pending={action.isPending}
            onCancel={() => setMode("view")}
            onConfirm={() =>
              void action
                .mutateAsync({ type: "delete", messageId: note.id })
                .then(
                  () => say("Deleted"),
                  () => undefined,
                )
            }
          />
        ) : null}

        {action.error ? (
          <p role="alert" className="m-0 mt-2 text-xs text-rose-500">
            {action.error.message}
          </p>
        ) : null}
      </div>

      {mode === "view" ? (
        // Shown on hover or focus; always on a touch screen, which has no
        // hover. A phone has room only for the menu, which holds them all.
        <CardActionBar>
          {(onMenuOpenChange) => (
            <>
              {canChange ? (
                <button
                  type="button"
                  onClick={startEdit}
                  aria-label="Edit note"
                  title="Edit (E)"
                  className={`${barButton} max-sm:hidden`}
                >
                  <PencilSimple size={15} aria-hidden="true" />
                </button>
              ) : null}
              {canPin ? (
                <button
                  type="button"
                  onClick={togglePin}
                  disabled={action.isPending}
                  aria-label={note.pinned ? "Unpin note" : "Pin to top"}
                  aria-pressed={note.pinned}
                  title={note.pinned ? "Unpin (P)" : "Pin to top (P)"}
                  className={`${barButton} max-sm:hidden`}
                >
                  <PushPin
                    size={15}
                    weight={note.pinned ? "fill" : "regular"}
                    aria-hidden="true"
                  />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void copyLink()}
                aria-label="Copy link"
                title="Copy link"
                className={`${barButton} max-sm:hidden`}
              >
                <LinkSimple size={15} aria-hidden="true" />
              </button>
              <DropdownMenu onOpenChange={onMenuOpenChange}>
                <DropdownMenuTrigger aria-label="More" className={barButton}>
                  <DotsThree size={16} weight="bold" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent className="min-w-48">
                  {canChange ? (
                    <DropdownMenuItem onClick={startEdit}>
                      <PencilSimple size={15} aria-hidden="true" />
                      <span className="flex-1">Edit note</span>
                      <kbd className="[font-family:inherit] text-[0.68rem] text-(--muted) pointer-coarse:hidden">
                        E
                      </kbd>
                    </DropdownMenuItem>
                  ) : null}
                  {canPin ? (
                    <DropdownMenuItem onClick={togglePin}>
                      <PushPin size={15} aria-hidden="true" />
                      <span className="flex-1">
                        {note.pinned ? "Unpin" : "Pin to top"}
                      </span>
                      <kbd className="[font-family:inherit] text-[0.68rem] text-(--muted) pointer-coarse:hidden">
                        P
                      </kbd>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem onClick={() => void copyLink()}>
                    <LinkSimple size={15} aria-hidden="true" />
                    Copy link
                  </DropdownMenuItem>
                  {canPin ? (
                    <DropdownMenuItem onClick={onHandOff}>
                      <ArrowBendUpRight size={15} aria-hidden="true" />
                      Hand off to…
                    </DropdownMenuItem>
                  ) : null}
                  {canChange ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        onClick={() => setMode("delete")}
                        className="text-rose-500 data-highlighted:text-rose-500"
                      >
                        <Trash size={15} aria-hidden="true" />
                        Delete note
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </CardActionBar>
      ) : null}
    </li>
  );
}
