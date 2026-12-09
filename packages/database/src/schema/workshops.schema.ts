import type { Generated, JSONColumnType } from "kysely";

export type WorkshopStatus = "draft" | "published" | "cancelled";
export type WorkshopRegistrationSource = "free" | "order" | "admin" | "course";
export type WorkshopKind = "workshop" | "meeting";
export type MeetingLinkAccess = "invited" | "anyone";
export type WorkshopSessionDelivery = "external" | "live";
export type LiveSessionState = "idle" | "live" | "ended";
export type LiveSeat = "live" | "viewer";
export type LiveRole = "host" | "cohost" | "participant";

/** A link shown with the workshop. */
export interface WorkshopResourceJson {
  title: string;
  url: string;
}

/**
 * A live event with one or more sessions, run on Zoom, Google Meet, YouTube
 * Live or any link the host pastes. Price, course link, cover and
 * resources are columns here rather than tables of their own.
 */
export interface WorkshopTable {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  description: string | null;
  cover_media_id: string | null;
  cover_url: string | null;
  host_user_id: string;
  status: Generated<WorkshopStatus>;
  /** Null: open to every learner. Set: only that course's learners. */
  course_id: string | null;
  /** Null: free. */
  price_minor: number | null;
  currency: Generated<string>;
  /** Null: unlimited. */
  capacity: number | null;
  resources: JSONColumnType<WorkshopResourceJson[]>;
  /** workshop: listed, has an audience. meeting: invited people only, never listed. */
  kind: Generated<WorkshopKind>;
  /** A meeting: only the invited may join, or anyone signed in with the link. */
  link_access: Generated<MeetingLinkAccess>;
  cancel_reason: string | null;
  created_by: string;
  published_at: Date | null;
  cancelled_at: Date | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
  deleted_at: Date | null;
}

export interface WorkshopSessionTable {
  id: string;
  workshop_id: string;
  position: Generated<number>;
  title: string | null;
  starts_at: Date;
  ends_at: Date;
  time_zone: string;
  /** The meeting link, encrypted at rest; only ever handed out as a redirect. */
  join_url_encrypted: string | null;
  passcode: string | null;
  recording_media_id: string | null;
  recording_ready_at: Date | null;
  /** For a course workshop: the course lesson the recording was published as. */
  recording_lesson_id: Generated<string | null>;
  /** external: the meeting link above. live: our own live room. */
  delivery: Generated<WorkshopSessionDelivery>;
  /** Live seats (camera/mic). Null: the school default. Above it: viewers. */
  live_seat_cap: number | null;
  /** How watchers get the class: low-delay (2 s pieces) or standard (6 s). */
  live_stream_mode: Generated<"low-delay" | "standard">;
  /** Keep a replay. False: the stream runs only while someone watches. */
  live_record: Generated<boolean>;
  live_state: Generated<LiveSessionState>;
  /** Which live server (LIVE_NODES id) runs the room. */
  live_node: string | null;
  live_room: string | null;
  live_started_at: Date | null;
  live_ended_at: Date | null;
  /** The Egress writing the viewers' stream (and replay) to storage. */
  live_egress_id: string | null;
  /** Storage prefix of that stream, e.g. protected/live/<session>/<run>. */
  live_stream_prefix: string | null;
  live_peak_participants: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface WorkshopRegistrationTable {
  id: string;
  workshop_id: string;
  user_id: string;
  source: WorkshopRegistrationSource;
  order_id: string | null;
  registered_at: Generated<Date>;
  cancelled_at: Date | null;
  /** Said "I'm not going": no more reminders or notices. */
  declined_at: Generated<Date | null>;
  /** The sessions this learner clicked Join on. */
  joined_session_ids: Generated<string[]>;
}

/** One join to a live room (a live seat or a viewer), closed on leave. */
export interface LiveAttendanceTable {
  id: Generated<string>;
  session_id: string;
  user_id: string;
  seat: LiveSeat;
  role: LiveRole;
  /** The LiveKit identity used for this join. */
  identity: string;
  joined_at: Generated<Date>;
  left_at: Date | null;
}
