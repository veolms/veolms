# PRD: Chat message search on phones + chat menu icons

Branch: `fix/chat-search-mobile` · Date: 2026-12-20

## Problem

### 1. Search result hidden behind the search panel on phones

In Chats, an open conversation's ⋮ menu → **Search messages** opens the
search panel (`MessageSearchPanel`). On phones (viewport ≤ 640px) that panel
is `fixed` and covers the whole screen (`z-210`), on top of the conversation
(`z-200`).

Tapping a result calls `jumpTo(seq)`: the conversation behind scrolls to the
message and blinks it. The panel stays open, so the user sees nothing happen.
They must close the panel by hand, by which time the highlight has faded.

### 2. Chat ⋮ menu has text only

The conversation header's ⋮ menu (Contact/Group info, Search messages, Mute,
Pin, Archive, Clear chat, Delete chat, Block, Exit group) is text only. The
chat list's own ⋮ menu already shows an icon before each item. Icons make the
options faster to scan, especially on phones.

## Goals

- On a phone, tapping a search result closes the search panel and shows the
  conversation at that message, with the existing blink highlight.
- Every item in the conversation ⋮ menu has an icon, in the same style as the
  chat list menu (Phosphor, 18px, `aria-hidden`).

## Non-goals

- No change to search itself (API, ranking, paging, highlighting in results).
- No change on tablet/desktop: there the panel sits beside (or partly over)
  the chat, and keeps open so the user can step through results, as in
  WhatsApp Web.
- No change to the message highlight (blink) behaviour.

## Behaviour

| Layout          | Tap a result                                              |
| --------------- | --------------------------------------------------------- |
| Phone (≤ 640px) | Panel closes; chat scrolls to message; message blinks     |
| Wider           | Unchanged: panel stays open; chat scrolls; message blinks |

Enter in the search box (jumps to the first result) behaves the same way as
a tap.

Menu icons:

| Item                        | Icon                       |
| --------------------------- | -------------------------- |
| Contact info / Group info   | `User` / `UsersThree`      |
| Search messages             | `MagnifyingGlass`          |
| Mute / Unmute notifications | `BellSlash` / `Bell`       |
| Pin / Unpin chat            | `PushPin` / `PushPinSlash` |
| Archive / Unarchive chat    | `Archive` / `BoxArrowUp`   |
| Clear chat                  | `Broom`                    |
| Delete chat                 | `Trash`                    |
| Block / Unblock             | `Prohibit`                 |
| Exit group                  | `SignOut`                  |

## Implementation

- `apps/web/src/chat/ChatPage.tsx`: the search panel's `onJumpTo` jumps, then
  closes the drawer when `usePhoneLayout()` is true (the same 640px rule that
  makes the panel full-screen).
- `apps/web/src/chat/Conversation.tsx`: add the icons to the ⋮ menu items.

## Acceptance

1. Phone width: open a chat → ⋮ → Search messages → type a word → tap a
   result: panel closes, the message is on screen and blinks.
2. Same with Enter on the first result.
3. Desktop width: tapping a result keeps the panel open (unchanged).
4. Phone Back after a result: goes back as before (no extra history step).
5. ⋮ menu shows an icon before every item, in direct chats and groups.
6. `npm run lint` and typecheck pass for `apps/web`.
