/**
 * What the local lesson's proxy (fixture/serve.mjs) does with a lesson
 * file, and how the test tells it ("/gate-damage?..."). Pure, so that the
 * rules a reload case stands on are unit-tested: scripts/player-gate/lesson-proxy.test.ts.
 */

/** generate.mjs cuts the lesson into pieces of this many seconds, from 1. */
export const PIECE_SECONDS = 4;

export interface DamageRules {
  /** Pieces of picture still to send damaged. */
  left: number;
  /** ... from this piece number on. */
  from: number;
  /** How many went out damaged since pieces were last asked for. */
  served: number;
  /** Keep the pieces to damage back until "hold=0". */
  hold: boolean;
  /** Send a web page in place of the piece ("as=page"). */
  page: boolean;
  /** "then=hold": after the last damaged piece, keep further pieces back. */
  thenHold: boolean;
  /** The pieces from the one before `from` on are kept back until "hold=0". */
  keptBack: boolean;
  /**
   * "refuse=1": access is lost. Every lesson start, token renewal and lesson
   * file is answered 403, but the pieces still to be sent damaged.
   */
  refuse: boolean;
  /**
   * "refuse=after": access is lost the moment the last damaged piece has
   * gone out. Lost any earlier, the player is refused the pieces before the
   * damaged one and never gets to the reload.
   */
  refuseAfter: boolean;
}

export const noDamage = (): DamageRules => ({
  left: 0,
  from: 0,
  served: 0,
  hold: false,
  page: false,
  thenHold: false,
  keptBack: false,
  refuse: false,
  refuseAfter: false,
});

/**
 * Takes in what the test asks. Returns true when the answers kept back are
 * to be sent now. A question without "hold" releases nothing that
 * "then=hold" keeps back: the cases ask how many pieces went out damaged
 * while the reload they started has to stay open.
 */
export function ask(rules: DamageRules, asked: URLSearchParams): boolean {
  if (asked.has("pieces")) {
    rules.left = Number(asked.get("pieces")) || 0;
    rules.served = 0;
    rules.page = asked.get("as") === "page";
    rules.from = Math.floor((Number(asked.get("at")) || 0) / PIECE_SECONDS) + 1;
    rules.thenHold = asked.get("then") === "hold";
    rules.keptBack = false;
    // A new case never inherits a lost access.
    rules.refuse = false;
    rules.refuseAfter = false;
  }
  if (asked.has("refuse")) {
    rules.refuse = asked.get("refuse") === "1";
    rules.refuseAfter = asked.get("refuse") === "after";
  }
  if (asked.has("hold")) {
    rules.hold = asked.get("hold") === "1";
    if (!rules.hold) rules.keptBack = false;
  }
  return !rules.hold && !rules.keptBack;
}

export type Fate = "serve" | "hold" | "damage" | "refuse";

/**
 * What happens to a lesson file. `piece` is the number of a piece of
 * picture, NaN for any other file (sound, init, manifest). The next lesson
 * starts at its start, below `from`: its pieces are never kept back.
 */
export function pieceFate(rules: DamageRules, piece: number): Fate {
  const here = piece >= rules.from;
  if (here && rules.left > 0) return rules.hold ? "hold" : "damage";
  if (rules.refuse) return "refuse";
  // The piece before as well: a reload of a player that was playing into the
  // damaged one starts there, and would draw its first frame from it.
  return rules.keptBack && piece >= rules.from - 1 ? "hold" : "serve";
}

/** A piece went out damaged. */
export function damagedSent(rules: DamageRules): void {
  rules.left -= 1;
  rules.served += 1;
  if (rules.left === 0 && rules.thenHold) rules.keptBack = true;
  if (rules.left === 0 && rules.refuseAfter) rules.refuse = true;
}
