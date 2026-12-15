# Safe-area insets (status bar, notch, island, home indicator)

The web app runs edge to edge on phones and tablets: in the iOS and Android
apps, in Safari and Chrome, and installed to the home screen. There the screen
has areas content must stay out of: the status bar, the notch or Dynamic Island
(on one side when the phone is held sideways), the rounded corners and the home
indicator or gesture bar. Browsers report them through
`env(safe-area-inset-*)`. On desktop they are 0.

This guide is the project's rules for handling them, so every screen does it
the same way. `apps/web/AGENTS.md` §8 ("Layers and edges") points here.

## The rule in one line

A surface that **touches a screen edge** keeps its background running to the
edge and **pads its content by that edge's inset**. Most surfaces get this from
what they are built on (the shell or a layer component); only bespoke ones do
it themselves.

## Who handles the insets

| What you build                                                 | Handled by                                                                                                                                                                      |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page content in the shell (normal flow inside `.courses-main`) | The shell. Nothing to do                                                                                                                                                        |
| A modal card on a backdrop                                     | `components/layers/ModalOverlay.tsx`: each side keeps `max(its space, the inset)`                                                                                               |
| A full-screen viewer, editor or page                           | `components/layers/FullScreenLayer.tsx`: pads by all four insets (`insets="all"`, the default)                                                                                  |
| A bottom sheet or side drawer                                  | `components/ui/drawer.tsx` keeps the sides clear (a bottom sheet both sides, a side drawer the edge it opens from); the sheet's own bottom content pads by `--app-inset-bottom` |
| A panel sliding in from a side                                 | `components/SlideOverPanel.tsx` (top, bottom and its outer side)                                                                                                                |
| A menu, popover or context menu                                | `dropdown-menu.tsx`, `popover.tsx`, `context-menu.tsx` keep the menu on the safe part of the screen                                                                             |

A `fixed` or portalled element leaves the shell, and an `absolute inset-0` box
ignores its parent's padding: neither gets the shell's handling. Build those on
a layer component instead of a hand-written `fixed inset-0` box.

### What the layer components still leave to you

- **A card limited by the viewport's height** (`max-h-[calc(100dvh-2rem)]`)
  subtracts what the overlay keeps on each side, `max(1rem, inset)`, or it
  grows into the insets:
  `max-h-[calc(100dvh-max(1rem,var(--app-inset-top))-max(1rem,var(--app-inset-bottom)))]`
  (`workshops/MeetingDialog.tsx`).
- **A bottom sheet** (`ModalOverlay` with `flushBelow`) reaches the bottom edge,
  so the card pads its own content: `max-sm:pb-(--app-inset-bottom)`
  (`coding-practice/learner/useLessonPractice.tsx`).
- **A full-screen layer whose own bars clear the top and bottom** (a top bar
  with `pt-[max(10px,var(--app-inset-top))]`) passes `insets="sides"`, or
  `insets="none"` when it clears every edge itself, so nothing pads twice
  (`lesson-notes/reader/NotePictureViewer.tsx`, `live/LiveClassPage.tsx`).

## The tokens

Defined once in `apps/web/src/styles/base/foundation.css`:

| Token                                                                            | Value                                                                                                     |
| -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `--app-inset-top`, `--app-inset-right`, `--app-inset-bottom`, `--app-inset-left` | That edge's inset in px (0 on desktop). On an iPhone held sideways only the island's side keeps its inset |

Use them with Tailwind: `pt-(--app-inset-top)`, `right-(--app-inset-right)`,
`pb-[max(14px,var(--app-inset-bottom))]`. When a value had a minimum before
(`p-3`, `pb-[14px]`), keep it with `max()`: on desktop the result is exactly the
old value.

In scripts, from `apps/web/src/shell/readAppInsets.ts`:

| Helper                    | For                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------ |
| `screenBox(margin)`       | A popup a script places itself: clamp it to this box instead of `innerWidth`/`innerHeight` |
| `screenEdgePadding(base)` | Base UI `collisionPadding`                                                                 |
| `readAppInsets()`         | The four insets in px, for anything else (cached; cheap per frame)                         |

## Recipes for bespoke surfaces

| Surface                                                | What to do                                                            | Example                                                        |
| ------------------------------------------------------ | --------------------------------------------------------------------- | -------------------------------------------------------------- |
| Top bar of a full-screen screen                        | `pt-[max(<its own top padding>,var(--app-inset-top))]`                | `live/LiveClassPage.tsx`                                       |
| Bottom bar                                             | `pb-[max(<its own bottom padding>,var(--app-inset-bottom))]`          | `live/LiveControlBar.tsx`                                      |
| Something pinned to an edge (a tab, a floating button) | Offset by that edge's token: `calc(0.75rem + var(--app-inset-right))` | `learning/player/LearningMiniPlayer.tsx`                       |
| Popup placed by script                                 | Clamp to `screenBox(margin)`                                          | `chat/PersonCard.tsx`, `learning/reactions/ReactionPicker.tsx` |
| Native `<dialog>`                                      | Offset its box by the tokens and subtract them from its `max-h`       | `auth/AuthCardDialog.tsx`                                      |

## Don'ts

- **No raw `env(safe-area-inset-*)`** in components. The tokens carry the
  island-side rule for a sideways iPhone, which raw `env()` does not. The one
  exception is the lesson video in fullscreen (`LessonPlayerControls.tsx`,
  `LessonReadingStage.tsx`), which keeps the same margin on both sides on
  purpose.
- **No platform gate** (`@supports (-webkit-touch-callout: none)`, user-agent
  checks). Insets apply on every device; desktop reads 0.
- **No new uses of `--app-safe-area-bottom`.** It is an older WebKit-only token
  (0 on Android, where some builds report a bottom inset the page already sits
  above) kept for the surfaces that use it.
- **Don't pad twice.** If something the surface sits in already pads an edge
  (the shell, a layer component, `SlideOverPanel`), its children don't.
- **Don't move the background.** Pad inside the surface; never shrink it with
  margins or `top`/`bottom` offsets, or a strip of what is behind shows under
  the status bar or home indicator.
- **No new global CSS for insets** (`apps/web/AGENTS.md` §3/§4). The tokens in
  `foundation.css` are the one documented exception.
- **Never change the layout on desktop.** With every inset at 0 a screen looks
  exactly as without the inset code.

## Checking a change

1. **Desktop** at 1440 and 390, framed and edge-to-edge: the screen looks the
   same as without the inset code.
2. **Simulated insets on desktop**: in the console set the tokens on the root,
   for example
   `document.documentElement.style.setProperty("--app-inset-top", "59px")` (and
   `-bottom` 34px; `-left` or `-right` 59px for a sideways phone), then resize
   the window once so scripts read them again. Every surface at an edge moves
   its content clear of the simulated strip while its background still reaches
   the edge. Remove the properties afterwards.
3. **iPhone** (simulator or device): upright, and sideways with the island on
   each side, in Safari and in the app.
4. **Android**: Chrome, and the app (gesture bar at the bottom, cutout on one
   side when sideways).
