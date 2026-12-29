import type { ThingUses } from "@veolms/contracts";
import type { HistoryThing, ServerActionDescriptor } from "../history";

/** What one save (of a part, or of a delete) came to. */
export type SaveOutcome =
  { ok: true } | { ok: false; reason: string; changedElsewhere?: boolean };

/**
 * One part of an editor page that sends its own changes when Save is
 * clicked (the lesson's fields, the notes, one quiz, one lab).
 */
export interface ChangeGroup {
  id: string;
  /** Words for the owner: "Lesson details", "Quiz 'Intro check'". */
  label: string;
  /** The part of the page it lives in, for `goToPart`. */
  part: string;
  /** Groups save one after another, lowest first. */
  order: number;
  /**
   * The paths that differ from the server's, including values put back
   * from this computer whose restore notice is not answered yet.
   */
  unsaved: readonly string[];
  /**
   * Why this group cannot be saved yet ("Selling price is above the
   * original price."): Save skips it and saves the rest.
   */
  problem: string | null;
  /**
   * It holds work a reload would not show again, which this Save does not
   * send (a quiz on no lesson yet): the header must not say "Saved".
   */
  notKept?: boolean;
  save(): Promise<SaveOutcome>;
}

/** A delete asked at the click, waiting for Save. */
export interface PendingDelete {
  key: string;
  /** One line of the Save question: "Quiz 'Intro check'". */
  label: string;
  /** What goes with it: "Its 6 questions go with it." */
  detail?: string;
  part: string;
  /** The thing the page history knows it by, scoped by id (`quiz:<id>`). */
  thing?: HistoryThing;
  /** Deletes it on the server. */
  send(): Promise<SaveOutcome>;
  /** Shows it on the page again (the delete is not sent). */
  bringBack(): void;
  /** Restores it on the server after `send` went through. */
  restoreSaved(): Promise<SaveOutcome>;
  /** Serializable action descriptor for post-reload undo/redo of a saved delete. */
  serverAction?: () => ServerActionDescriptor | undefined;
}

export interface SaveFailure {
  label: string;
  reason: string;
  /** The group that failed: its line goes once nothing in it is unsaved. */
  groupId?: string;
  /** The delete that failed: its line goes once it is no longer waiting. */
  deleteKey?: string;
}

export type PageSaveState =
  | { kind: "saved" }
  | { kind: "notKept" }
  | { kind: "unsaved"; count: number }
  | { kind: "saving" }
  | { kind: "failed"; failures: SaveFailure[]; count: number }
  | { kind: "changedElsewhere" };

/** What the Delete question names: "Delete this quiz?" */
export interface DeleteQuestion {
  kind: string;
  name: string;
  detail?: string;
  /**
   * What uses the thing (`getThingUses`). The question opens at once and
   * shows the lines when this answers; a lab learners have work in can
   * only be closed.
   */
  uses?: () => Promise<ThingUses>;
}

/**
 * A name changed on the page that other places show (a quiz or lab named
 * in notes). Save asks about it before sending it.
 */
export interface PendingRename {
  /** One per renamed thing: `quiz:<id>`. */
  id: string;
  /** What is renamed: "Quiz". */
  label: string;
  /**
   * The saved name: the server's name now. Each call replaces the last
   * one's, so a rename made again while Save runs keeps the right one.
   */
  from: string;
  /** The name Save will send. */
  to: string;
  /**
   * The change group that sends the name, when it is not `id`: a save
   * scoped to other groups does not ask about it.
   */
  group?: string;
  /**
   * Where else the name shows, asked at Save: a count of notes, or the
   * places. Nowhere: Save does not ask about it.
   */
  shownIn: () => Promise<number | RenamePlaces>;
}

/** Places other than this page that show a name. */
export interface RenamePlaces {
  notes?: number;
  /** Other lessons the thing is in. */
  otherLessons?: number;
}

/** A rename as the Save question shows it. */
export interface RenameLine {
  id: string;
  from: string;
  to: string;
  /** Where it shows; `null` when that could not be checked. */
  shownIn: RenamePlaces | null;
}

/** Only these groups and deletes; everything when left out. */
export type SaveResult = "saved" | "cancelled" | "failed";

export interface SaveScope {
  groups?: string[];
  deletes?: string[];
}

export interface PageSave {
  page: "lesson" | "course";
  state: PageSaveState;
  /** Unsaved paths of every group, plus the deletes waiting. */
  count: number;
  /**
   * The keys of the deletes waiting for Save: every editor of the same
   * thing hides it, whatever its own data says.
   */
  queuedDeletes: ReadonlySet<string>;
  /** One of the page's save questions (Delete, Save and delete) is open. */
  asking: boolean;
  /** Shows a part of the page. */
  goToPart(part: string): void;
  /** Resolves true when everything in scope was saved. */
  save(scope?: SaveScope): Promise<boolean>;
  /**
   * The same save, telling a Cancel on its question apart from a failure:
   * a button that saves first stops quietly on "cancelled".
   */
  saveResult(scope?: SaveScope): Promise<SaveResult>;
  queueDelete(pending: PendingDelete): void;
  /**
   * Takes a waiting delete off the list and brings the thing back. False
   * when it is not waiting, or Save is sending it now (too late to cancel).
   */
  cancelDelete(key: string): boolean;
  /**
   * Resolves true on Delete; false on Cancel, and on Close for a thing the
   * server would refuse to delete.
   */
  askDelete(question: DeleteQuestion): Promise<boolean>;
  /**
   * Records a rename others show, for the Save question. Again for the same
   * id: the new `to` replaces the old. Back to its saved name: dropped.
   */
  queueRename(rename: PendingRename): void;
}
