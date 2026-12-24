import { GearSixIcon as GearSix } from "@phosphor-icons/react/GearSix";
import { NotePencilIcon as NotePencil } from "@phosphor-icons/react/NotePencil";
import { StarIcon as Star } from "@phosphor-icons/react/Star";
import { UsersThreeIcon as UsersThree } from "@phosphor-icons/react/UsersThree";

import { ChatWelcome, WelcomeAction } from "./ChatWelcome";

/** What the chat area shows with no chat open. */
export function ChatHome({
  isStaff,
  onNewChat,
  onStarred,
  onSettings,
  onCourseGroups,
}: {
  isStaff: boolean;
  onNewChat: () => void;
  onStarred: () => void;
  onSettings: () => void;
  onCourseGroups: () => void;
}) {
  return (
    <ChatWelcome
      title="Chats"
      text="Talk with your course groups, classmates and teachers. Pick a chat on the left, or start a new one."
      note="Your messages are private. Only people in a chat can read them."
    >
      <WelcomeAction
        icon={<NotePencil size={24} />}
        label="New chat"
        onClick={onNewChat}
      />
      {isStaff ? (
        <WelcomeAction
          icon={<UsersThree size={24} />}
          label="Course groups"
          onClick={onCourseGroups}
        />
      ) : null}
      <WelcomeAction
        icon={<Star size={24} />}
        label="Starred"
        onClick={onStarred}
      />
      <WelcomeAction
        icon={<GearSix size={24} />}
        label="Settings"
        onClick={onSettings}
      />
    </ChatWelcome>
  );
}
