/**
 * Player changes that can be turned off without a release, each named as the
 * player's `streaming` setting it turns off. On unless the API says otherwise
 * (`PLAYER_SWITCHES_OFF`). A new one: its name here, once the player has the
 * setting (and leaves it out in `loadRequestEquality.ts`).
 */
export const PLAYER_SWITCHES = [
  /** A step down of automatic quality reaches the screen at every speed. */
  "stepDownReachesScreen",
  /** Automatic quality chooses among all qualities after a pick by hand. */
  "autoKeepsAllQualities",
  /** The loader stays until a picture of the video is drawn and moves. */
  "loaderUntilPicture",
  /** A playlist request without an answer for 2 s is sent once more. */
  "silentPlaylistAskedAgain",
  /** A lesson's preparation is kept (the next lesson's) and a press fetches its first pieces. */
  "preparedLessonKept",
  /** The last picture stays while the same lesson is loaded again. */
  "keepPictureOnReload",
  /** A lesson slow to show its first picture shows a still of itself until then. */
  "stillBeforePicture",
] as const;

export type PlayerSwitch = (typeof PLAYER_SWITCHES)[number];

/**
 * The player settings for the names a start answer turned off. Names this
 * page does not know (a newer API) are left out.
 */
export function playerSwitchSettings(
  off: readonly string[] | undefined,
): Partial<Record<PlayerSwitch, false>> {
  return Object.fromEntries(
    PLAYER_SWITCHES.filter((name) => off?.includes(name)).map((name) => [
      name,
      false,
    ]),
  );
}
