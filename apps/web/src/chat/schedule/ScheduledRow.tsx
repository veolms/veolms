import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { ChatCircleIcon as ChatCircle } from "@phosphor-icons/react/ChatCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { DotsThreeVerticalIcon as DotsThreeVertical } from "@phosphor-icons/react/DotsThreeVertical";
import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { PaperPlaneRightIcon as PaperPlaneRight } from "@phosphor-icons/react/PaperPlaneRight";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { useState } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/utils";
import { ChatAvatar } from "../ChatAvatar";
import { chatIconButton } from "../ChatControls";
import { roomAvatarUrl } from "../chatIcon";
import { CHAT_THEME } from "../chatTheme";
import { ScheduledFiles, isVoice } from "./ScheduledFiles";
import { ScheduledTimeButton } from "./ScheduledTimeButton";
import { DANGER, RAISED } from "./scheduleStyles";
import type { ScheduledChanges, ScheduledItem } from "./useScheduled";

const menuItem =
  "h-10.5 cursor-pointer gap-3 rounded-[9px] px-3 py-0 text-[0.9rem] text-(--text) [&_svg]:size-4.5 [&_svg]:text-(--muted)";

export function ScheduledAvatar({ item }: { item: ScheduledItem }) {
  return (
    <ChatAvatar
      name={item.room.title}
      url={roomAvatarUrl(item.room)}
      group={item.room.kind !== "direct"}
      className="size-11"
    />
  );
}

/** One message that waits: press it to change it, the time to move it. */
export function ScheduledRow({
  item,
  changes,
  onEdit,
  onOpenChat,
}: {
  item: ScheduledItem;
  changes: ScheduledChanges;
  onEdit: () => void;
  onOpenChat: () => void;
}) {
  const [timeOpen, setTimeOpen] = useState(false);
  const name = item.room.title;
  const voice = item.attachments.some(isVoice);
  // Its files did not go up: it is not on the server, so it can't wait there.
  const canRetry = item.upload?.status === "failed";
  return (
    <li className="relative grid grid-cols-[44px_minmax(0,1fr)] gap-x-3 rounded-xl pt-3.5 pr-2.5 pb-2.5 pl-3 not-first:before:absolute not-first:before:top-0 not-first:before:right-3 not-first:before:left-17 not-first:before:h-px not-first:before:bg-(--chat-line) not-first:before:content-[''] hover:bg-(--chat-hover)">
      <button
        id={`scheduled-${item.key}`}
        type="button"
        aria-label={`Change the message to ${name}`}
        onClick={onEdit}
        className="absolute inset-0 w-full cursor-pointer rounded-xl border-0 bg-transparent focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--accent)"
      />
      <ScheduledAvatar item={item} />
      <div className="min-w-0">
        <b className="block truncate pr-10 text-[0.94rem] leading-5 font-semibold">
          {name}
        </b>
        {item.attachments.length > 0 ? (
          <ScheduledFiles files={item.attachments} upload={item.upload} />
        ) : null}
        {item.body ? (
          <p className="m-0 mt-0.75 line-clamp-4 text-[0.875rem] leading-5 wrap-anywhere whitespace-pre-wrap text-(--text-secondary)">
            {item.body}
          </p>
        ) : null}
        {item.problem ? (
          <p className="m-0 mt-1.5 mb-1 text-[0.84rem] leading-4.75 text-(--text-secondary)">
            <b className={cn("font-semibold", DANGER)}>Not sent</b>
            <br />
            {item.problem}
          </p>
        ) : null}
        {/* Not sent: the line above stands in the time's place; the window
            still opens here from the menu. */}
        <div className={cn("flex", item.problem && "h-0 overflow-hidden")}>
          <ScheduledTimeButton
            at={item.sendAt}
            unseen={item.problem !== null}
            open={timeOpen}
            onOpenChange={setTimeOpen}
            onSave={(at) => void changes.setTime(item, at)}
          />
        </div>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`More for ${name}`}
          className={cn(chatIconButton, "absolute top-1.5 right-1")}
        >
          <DotsThreeVertical size={20} weight="regular" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className={cn(
            CHAT_THEME,
            RAISED,
            "w-53 min-w-0 rounded-[14px] shadow-[0_18px_48px_rgb(0_0_0/0.35)] backdrop-blur-none",
          )}
        >
          {canRetry ? (
            <DropdownMenuItem
              className={menuItem}
              onClick={() => changes.retry(item)}
            >
              <ArrowClockwise weight="regular" />
              Try again
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              className={menuItem}
              onClick={() => void changes.sendNow(item)}
            >
              <PaperPlaneRight weight="regular" />
              Send now
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className={menuItem}
            dismissBeforeClick
            onClick={onEdit}
          >
            {voice ? (
              <Microphone weight="regular" />
            ) : (
              <PencilSimple weight="regular" />
            )}
            {voice ? "Open message" : "Edit message"}
          </DropdownMenuItem>
          <DropdownMenuItem
            className={menuItem}
            dismissBeforeClick
            onClick={() => setTimeOpen(true)}
          >
            <Clock weight="regular" />
            Change time
          </DropdownMenuItem>
          <DropdownMenuItem
            className={menuItem}
            dismissBeforeClick
            onClick={onOpenChat}
          >
            <ChatCircle weight="regular" />
            Open chat
          </DropdownMenuItem>
          <DropdownMenuItem
            className={cn(
              menuItem,
              DANGER,
              "data-highlighted:text-rose-400 [&_svg]:text-current [:root[data-theme=light]_&]:data-highlighted:text-red-600",
            )}
            onClick={() => void changes.remove(item)}
          >
            <Trash weight="regular" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}
