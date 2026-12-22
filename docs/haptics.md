# Haptic feedback

How the web app plays haptic feedback for touch gestures, and which effect to use when. For
the bridge mechanics (why the wrapper reads the bridge the way it does), see
[native-bridge.md, "Haptic feedback"](native-bridge.md#haptic-feedback).

## In short

```ts
import { useHaptics } from "../native-bridge";

const haptic = useHaptics();
// ...when the hold timer fires and the menu opens:
haptic("long-press", 12);
```

- **Inside the app** (Android, later iOS) with the `haptics` bridge, it plays the phone's own
  feedback for the effect. It follows the phone's touch feedback setting: with it off, nothing
  plays.
- **Anywhere else** (a browser, an older app build, the bridge still connecting), it calls
  `navigator.vibrate(fallbackMs)`. Without a `fallbackMs`, it plays nothing there.
- Never both. It never throws and never shows anything; a failure is only logged.
- It returns whether it handed the feedback on (to the app or to the browser's vibration). It
  does not say whether anything was felt: a phone without a motor, an iPad or touch feedback
  switched off all play nothing, silently.
- The function keeps its identity, so it is safe in dependency arrays and in timers.

Inside `packages/video-player`, which cannot see the bridge, call
`controller.haptic(effect, fallbackMs)`. The app passes `useHaptics()`'s function as the
player's `onHaptic` prop; without it the player vibrates.

## Which effect

Every effect names an **event the person caused**, played **at the moment the screen shows
it** (the menu opens, the item lifts, the icon fills).

| Effect                     | Means                                                         | Use when                                                                                                       | Not for                                                                    |
| -------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `long-press`               | A hold finished and the page acted                            | The hold timer fires and a menu opens or something is selected                                                 | A hold that lifts an item to move it (`drag-start`); the finger going down |
| `drag-start`               | An item was picked up to be moved                             | The item visibly lifts and follows the finger                                                                  | The drop; a scroll or a swipe                                              |
| `tick`                     | The value moved to one of a few stops, or snapped to one      | A picker or segmented control changes while dragged; a slider lands on a marked stop; content snaps into place | Every value of a fine slider; a tap that confirms a choice                 |
| `frequent-tick`            | One of many close values passed quickly                       | Percent steps, minutes, a time wheel; only when the shown value really changes                                 | A handful of meaningful stops (`tick`)                                     |
| `threshold-activate`       | A swipe or drag crossed the point where letting go acts       | The UI shows it (an icon fills, a colour appears)                                                              | The action itself; a gesture with no way back                              |
| `threshold-deactivate`     | The same gesture went back under that point                   | Always paired with `threshold-activate`                                                                        | An error: cancelling is never an error                                     |
| `toggle-on` / `toggle-off` | A switch changed state by the person's tap or drag            | Two-state switches and toggle buttons                                                                          | A change made by the app or server; plain buttons                          |
| `success`                  | An action the person started finished, and they waited for it | A quiz answer accepted, a payment confirmed, an upload they started finished                                   | Routine saves; things the person did not cause                             |
| `error`                    | An action the person started was refused or failed            | A wrong quiz answer, a refused submit, a drop where the item cannot go                                         | Validation while typing; failures of requests the person did not start     |

`frequent-tick` is very light by design and some phones play nothing for it.

### Easy to confuse

1. **`long-press` or `drag-start`?** Decide by what the hold does. It **opens or selects**
   something: `long-press`. It **lifts the item so the finger now moves it**: `drag-start`.
   One hold plays one of them, never both. If a hold opens a menu and a later move starts a
   drag, play `long-press` at the hold and `drag-start` when the drag really begins.
2. **`tick` or `frequent-tick`?** Count the stops. A handful the person tells apart (speeds,
   tabs, zoom fill, a 5-star rating): `tick`. Dozens passed in one movement: `frequent-tick`.
   When unsure, play fewer: `tick` only at the meaningful stops (0%, 50%, 100%).
3. **`tick` or `threshold-activate`?** `tick` marks passing a value, and nothing special happens
   on release. `threshold-activate` arms an action that runs on release and can be disarmed by
   moving back, so it always comes with `threshold-deactivate`.
4. **`threshold-activate` or `success`?** The first plays during the gesture, when the action is
   armed. `success` plays after an action finished, when its result is known. Swipe to reply
   plays `threshold-activate` and nothing on release.
5. **`threshold-deactivate` or `error`?** Moving back is a deliberate cancel:
   `threshold-deactivate`. `error` is only for an action that was tried and failed.
6. **`toggle-*` or `tick`?** Two states: a toggle. More than two options: a picker, `tick`.
7. **Something or nothing?** Most actions need no haptic: the screen already shows the result.
   Played too often, haptics stop meaning anything.

## Rules

Do:

- One call per event, at the moment the UI shows it.
- Keep each effect to its one meaning everywhere, so people learn it.
- Pair every `threshold-activate` with a `threshold-deactivate` when the gesture moves back.
- Keep the `pointerType === "touch"` guard where a gesture exists only for touch.
- Keep the visual feedback complete: many people have haptics off.

Don't:

- Call it on every `pointermove`, scroll or animation frame; only when something changes (a
  threshold crossed, a value changed).
- Add haptics to ordinary taps, links or navigation.
- Play it for things the person did not do: page load, incoming messages, pushes, timers,
  background sync.
- Call `nativeBridge.haptics.perform()` or `navigator.vibrate` directly; use the wrapper.
- Chain effects with timers to make a pattern or a "stronger" feel.
- Pick an effect for how it feels on one phone (for example `error` for "important"): the feel
  differs per phone and platform, the meaning does not.
- Await it before updating the UI, or show anything when it fails.
- Add an in-app haptics setting: the phone's touch feedback setting already controls it.
- Add a sound inside the app as a fallback: it would ignore a person who turned haptics off.

## The browser fallback

`fallbackMs` is what a browser vibrates instead (Android Chrome; desktop browsers and iOS Safari
have no vibration). Chrome plays it as a plain buzz at full strength and skips it while the
phone is on silent.

- Pass the duration the gesture has always had, so browsers do not change.
- Leave it out when the browser should play nothing (as `threshold-deactivate` in swipe to
  reply, where browsers only ever buzzed on arming).
- For a new gesture, give a fallback only if a browser buzz helps. The durations in use are 8 to
  20 ms for holds and drags, and 25 to 45 ms for the player's zoom ticks.

## Where it is used today

| Where                                                        | Gesture                                | Effect                                        | Fallback                                               |
| ------------------------------------------------------------ | -------------------------------------- | --------------------------------------------- | ------------------------------------------------------ |
| `chat/MessageBubble.tsx`                                     | Hold a message                         | `long-press`                                  | 12 ms                                                  |
| `storage/useTouchLongPress.ts`                               | Hold a file                            | `long-press`                                  | 12 ms                                                  |
| `gestures/useSecondPressHold.ts`                             | Second press held (touch)              | `long-press`                                  | 10 ms                                                  |
| `shell/hooks/useDockLongPress.ts`                            | Hold a dock item                       | `long-press`                                  | 18 ms, then an audio pop if the browser cannot vibrate |
| `chat/media-editor/ThumbStrip.tsx`                           | A photo lifts to be reordered          | `drag-start`                                  | 10 ms                                                  |
| `courses/reorder/useCourseDragOrder.ts`                      | A finger drag of a course starts       | `drag-start`                                  | 12 ms                                                  |
| `components/elastic-scroller/useElasticScrollerPlacement.ts` | Hold to move the control               | `drag-start`                                  | 8 ms                                                   |
| `packages/video-player` `SubtitleLayer.tsx`                  | The subtitles are picked up            | `drag-start`                                  | 20 ms                                                  |
| `chat/useSwipeToReply.ts`                                    | The swipe arms / is pulled back        | `threshold-activate` / `threshold-deactivate` | 10 ms / none                                           |
| `packages/video-player` `usePlayerZoomGestures.ts`           | A pinch passes fill / snaps on release | `tick` / `tick`                               | 25 ms / 45 ms                                          |

## Adding a haptic

1. Check the gesture needs one at all (see "Something or nothing?" above).
2. Pick the effect by meaning, using the tables above.
3. Call `haptic(effect, fallbackMs)` from `useHaptics()` at the moment the UI shows the change;
   in the player, `controller.haptic(effect, fallbackMs)`.
4. Add the row to "Where it is used today".
5. Check it on a phone in the app, and with touch feedback off (nothing plays, nothing breaks).
   Haptics are not checked by browser tests: they are not something a journey can see.

The effect names come from the app's generated contract (`HapticEffect` in
`native-bridge-contracts.d.ts`). A new effect starts in the native app's code, like any bridge
change.
