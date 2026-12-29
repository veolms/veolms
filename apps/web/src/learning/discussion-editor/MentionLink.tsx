import type { ReactNode } from "react";
import { ProfileLink } from "../../profiles/ProfileLink";
import { useFirstMember } from "../../services/auth";
import { findMentions } from "@veolms/contracts/username-rules";

/**
 * An "@name" in a post. Only a member who exists is marked (and opens their
 * profile); any other "@word" reads as the plain text it is. The names on
 * screen are checked together and kept for a few minutes
 * (useFirstMember), and until the answer comes the text stays plain.
 *
 * `text` is what was written after the "@", up to the end of the longest of
 * `candidates`; what the member's name leaves of it follows the link.
 */
function MentionLink({
  text,
  candidates,
}: {
  text: string;
  candidates: readonly string[];
}) {
  const member = useFirstMember(candidates);
  if (!member) return <>@{text}</>;
  const username = text.slice(0, member.length);
  const link = (
    <ProfileLink
      username={username}
      variant="name"
      className="font-medium text-(--accent-ink,var(--accent)) no-underline hover:underline"
    >
      <span data-mention={username}>@{username}</span>
    </ProfileLink>
  );
  return (
    <>
      {link}
      {text.slice(member.length)}
    </>
  );
}

export function renderContentWithMentions(text: string): ReactNode {
  const parts: ReactNode[] = [];
  let lastIndex = 0;

  for (const { index, candidates } of findMentions(text)) {
    const end = index + 1 + candidates[0]!.length;
    if (index > lastIndex) parts.push(text.slice(lastIndex, index));
    parts.push(
      <MentionLink
        key={`mention-${index}-${candidates[0]}`}
        text={text.slice(index + 1, end)}
        candidates={candidates}
      />,
    );
    lastIndex = end;
  }

  if (lastIndex === 0) {
    return text;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }

  return parts;
}
