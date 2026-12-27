import {
  ConnectionState,
  DisconnectReason,
  type LocalTrack,
  type LocalTrackPublication,
  type Participant,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
  Room,
  RoomEvent,
  ScreenSharePresets,
  Track,
  VideoPresets,
} from "livekit-client";
import type {
  LiveClientEvent,
  LiveLocks,
  LiveRole,
  LiveSeat,
} from "@veolms/contracts";

import {
  decodeLiveMessage,
  encodeLiveMessage,
  LIVE_CHAT_MAX_LENGTH,
  LIVE_DATA_TOPIC,
  type LiveChatLine,
  type LiveDevice,
  type LiveMessage,
  type LiveReaction,
} from "./liveMessages";
import {
  describeDeviceError,
  forgetDevicePreference,
  isMissingDeviceError,
  loadDevicePreferences,
  saveDevicePreference,
  type LiveDeviceIssue,
  type LiveDeviceKind,
} from "./liveDevices";
import { holdPageReload } from "../lib/chunk-reload";

export type LiveConnection =
  "idle" | "connecting" | "connected" | "reconnecting" | "disconnected";

/** Why someone is no longer in the call: picks the words on the end screen. */
export type LiveLeaveReason =
  "left" | "ended" | "removed" | "replaced" | "lost";

export interface LiveChatMessage {
  id: string;
  userId: string;
  name: string;
  text: string;
  at: number;
  mine: boolean;
  /** Own messages show at once ("sending"), then "sent" or "failed". */
  status: "sending" | "sent" | "failed";
  /** Who reacted with what (user ids per emoji). */
  reactions: Partial<Record<LiveReaction, string[]>>;
}

export interface LiveRequest {
  userId: string;
  name: string;
  at: number;
}

export interface LiveReactionEvent {
  id: string;
  userId: string;
  name: string;
  emoji: LiveReaction;
  at: number;
}

export interface LiveSelf {
  userId: string;
  name: string;
  role: LiveRole;
}

/** Who a participant is, from the metadata the API put in their token. */
export function participantInfo(participant: Participant): {
  userId: string;
  role: LiveRole;
  /** Their profile picture's link, signed into the token by the API. */
  avatar: string | null;
} {
  try {
    const meta = JSON.parse(participant.metadata || "{}") as {
      userId?: unknown;
      role?: unknown;
      avatar?: unknown;
    };
    const role =
      meta.role === "host" || meta.role === "cohost"
        ? meta.role
        : "participant";
    return {
      userId:
        typeof meta.userId === "string" ? meta.userId : participant.identity,
      role,
      avatar:
        typeof meta.avatar === "string" && meta.avatar.startsWith("https://")
          ? meta.avatar
          : null,
    };
  } catch {
    return { userId: participant.identity, role: "participant", avatar: null };
  }
}

const CHAT_KEEP = 500;
/** Chat lines a host sends someone who just joined. */
const CHAT_HISTORY_SEND = 100;
/** Bytes per history packet, under LiveKit's reliable data limit. */
const CHAT_HISTORY_PACKET_BYTES = 12_000;
const CHAT_CACHE_PREFIX = "veo-live-chat:";
/** How long a reaction floats on screen (and shows on the sender's tile). */
const REACTION_MS = 4_000;
/** Reactions one person can send in a burst, so nobody floods the stage. */
const REACTION_BURST = 6;

/**
 * One class's connection to the live server, and what the page shows about
 * it: who is on the call, chat, raised hands, reactions, viewers asking to
 * join, devices. React reads it through `useLiveRoom`; every change bumps
 * `version`.
 *
 * Lean profile (prd-v2/15 §3): adaptive stream and dynacast on, cameras at
 * 360p with a 180p layer, screen share at 1080p / 15 fps for detail.
 */
/** How long a raised hand stays up once its owner starts talking. */
const HAND_LOWER_AFTER_SPEAKING_MS = 6_000;

export class LiveRoomController {
  readonly room: Room;
  readonly self: LiveSelf;
  connection: LiveConnection = "idle";
  leaveReason: LiveLeaveReason | null = null;
  /** Whether this call ever got connected (a failed connect never did). */
  hasConnected = false;
  seat: LiveSeat = "viewer";
  chat: LiveChatMessage[] = [];
  unreadChat = 0;
  chatVisible = false;
  readonly hands = new Map<string, LiveRequest>();
  readonly asks = new Map<string, LiveRequest>();
  reactions: LiveReactionEvent[] = [];
  myAsk: "idle" | "asking" | "denied" = "idle";
  audioBlocked = false;
  offline = typeof navigator !== "undefined" && navigator.onLine === false;
  devices: Record<LiveDeviceKind, MediaDeviceInfo[]> = {
    audioinput: [],
    videoinput: [],
    audiooutput: [],
  };
  readonly deviceIssues: Partial<
    Record<"microphone" | "camera", LiveDeviceIssue>
  > = {};
  /** Shown once as a toast by the page, then cleared. */
  notice: string | null = null;
  /**
   * Whether the mic and camera were on, kept after the call drops so an
   * automatic rejoin brings them back as they were.
   */
  readonly wants = { microphone: false, camera: false };

  private version = 0;
  private readonly listeners = new Set<() => void>();
  private readonly audioElements = new Map<string, HTMLMediaElement>();
  /** Held while in the call (see holdPageReload). */
  private releaseReload: (() => void) | undefined;
  /** When each person started presenting: the newest one is shown. */
  private readonly presentingSince = new Map<string, number>();
  private readonly sentReactions: number[] = [];
  private disposed = false;
  private chatSaveTimer: number | undefined;
  /** A mic or camera press on its way: the button shows it at once. */
  private readonly pendingDevice: Partial<
    Record<"microphone" | "camera", boolean>
  > = {};

  constructor(self: LiveSelf) {
    this.self = self;
    const saved = loadDevicePreferences();
    this.room = new Room({
      adaptiveStream: true,
      dynacast: true,
      // Ends the call cleanly when the window closes, so the seat frees up
      // for the next person at once.
      disconnectOnPageLeave: true,
      videoCaptureDefaults: {
        resolution: VideoPresets.h360.resolution,
        deviceId: saved.videoinput,
      },
      audioCaptureDefaults: {
        deviceId: saved.audioinput,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      audioOutput: saved.audiooutput
        ? { deviceId: saved.audiooutput }
        : undefined,
      publishDefaults: {
        simulcast: true,
        videoEncoding: VideoPresets.h360.encoding,
        videoSimulcastLayers: [VideoPresets.h180],
        screenShareEncoding: ScreenSharePresets.h1080fps15.encoding,
        dtx: true,
        red: true,
      },
    });
    this.listen();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  private notifyTimer: number | undefined;

  /**
   * Something changed. The page hears about it at most once a frame: in a
   * big class the room fires bursts of events (speakers, connection
   * quality, tracks), and each used to re-render the whole call.
   */
  private bump = (): void => {
    if (this.disposed) return;
    this.version += 1;
    if (this.notifyTimer !== undefined) return;
    this.notifyTimer = window.setTimeout(() => {
      this.notifyTimer = undefined;
      if (this.disposed) return;
      for (const listener of this.listeners) listener();
    }, 16);
  };

  get isHost(): boolean {
    return this.self.role !== "participant";
  }

  /**
   * What learners may use, as the host set it (kept on the room). Hosts
   * are never held back by it.
   */
  /**
   * Changes when the API starts the class stream afresh (new delay, or the
   * first viewer of a class without a replay): watchers reload their player.
   */
  get streamRun(): number {
    try {
      const run = (
        JSON.parse(this.room.metadata || "{}") as {
          streamRun?: unknown;
        }
      ).streamRun;
      return typeof run === "number" ? run : 0;
    } catch {
      return 0;
    }
  }

  /** People whose mic a host turned off for the rest of the meeting. */
  get micBlocked(): ReadonlySet<string> {
    try {
      const list = (
        JSON.parse(this.room.metadata || "{}") as { micBlocked?: unknown }
      ).micBlocked;
      return new Set(
        Array.isArray(list)
          ? list.filter((id): id is string => typeof id === "string")
          : [],
      );
    } catch {
      return new Set();
    }
  }

  get locks(): LiveLocks {
    try {
      const parsed = JSON.parse(this.room.metadata || "{}") as {
        locks?: Partial<Record<keyof LiveLocks, unknown>>;
      };
      const locks = parsed.locks ?? {};
      // A host can turn one person's mic off until the meeting ends.
      const blocked = !this.isHost && this.micBlocked.has(this.self.userId);
      return {
        microphone: locks.microphone !== false && !blocked,
        camera: locks.camera !== false,
        chat: locks.chat !== false,
        screen: locks.screen === true,
      };
    } catch {
      return { microphone: true, camera: true, chat: true, screen: false };
    }
  }

  /** Whether this person may use the mic, camera or chat right now. */
  allowed(what: keyof LiveLocks): boolean {
    return this.isHost || this.locks[what] === true;
  }

  /** A host asked this person to turn their mic or camera on. */
  prompt: { what: LiveDevice; by: string } | null = null;

  dismissPrompt(): void {
    this.prompt = null;
    this.bump();
  }

  private reporter: ((events: LiveClientEvent[]) => Promise<unknown>) | null =
    null;
  private reports: LiveClientEvent[] = [];
  private reportTimer: number | undefined;

  /** Where problems on this page are sent (the server log). */
  setReporter(send: (events: LiveClientEvent[]) => Promise<unknown>): void {
    this.reporter = send;
  }

  /**
   * Notes a problem for the server log. Sent in batches a few seconds
   * apart, so a flapping connection doesn't send a request per event.
   */
  report(kind: LiveClientEvent["kind"], detail?: string, ms?: number): void {
    if (this.reports.length >= 20) return;
    this.reports.push({
      kind,
      ...(detail ? { detail: detail.slice(0, 300) } : {}),
      ...(ms !== undefined ? { ms: Math.max(0, Math.round(ms)) } : {}),
    });
    if (this.reportTimer !== undefined) return;
    this.reportTimer = window.setTimeout(() => this.flushReports(), 4_000);
  }

  private flushReports(): void {
    window.clearTimeout(this.reportTimer);
    this.reportTimer = undefined;
    const events = this.reports.splice(0);
    if (events.length === 0 || !this.reporter) return;
    void this.reporter(events).catch(() => undefined);
  }

  /** Pictures seen on the call, kept for chat lines of people who left. */
  private readonly avatars = new Map<string, string>();

  /**
   * Someone's profile picture, from the signed details of whoever is on
   * the call; viewers aren't, so their chat lines show initials.
   */
  avatarOf(userId: string): string | null {
    const known = this.avatars.get(userId);
    if (known) return known;
    const people = [
      this.room.localParticipant,
      ...this.room.remoteParticipants.values(),
    ];
    for (const person of people) {
      const info = participantInfo(person);
      if (info.avatar) this.avatars.set(info.userId, info.avatar);
    }
    return this.avatars.get(userId) ?? null;
  }

  /** The mic as the person last set it (before the device has caught up). */
  get micOn(): boolean {
    return (
      this.pendingDevice.microphone ??
      this.room.localParticipant.isMicrophoneEnabled
    );
  }

  get camOn(): boolean {
    return (
      this.pendingDevice.camera ?? this.room.localParticipant.isCameraEnabled
    );
  }

  get handRaised(): boolean {
    return this.hands.has(this.self.userId);
  }

  /** Remote people on the call (viewers are hidden and never listed). */
  get remotes(): RemoteParticipant[] {
    // Someone the host moved to watching stays connected, now hidden; the
    // server does not tell the others they left, so they are left out here.
    return [...this.room.remoteParticipants.values()].filter(
      (participant) =>
        !participant.permissions?.hidden &&
        participant.permissions?.canPublish !== false,
    );
  }

  /** Who is presenting: the newest presentation wins, as in Meet. */
  get presenter(): Participant | null {
    const local = this.room.localParticipant;
    const candidates: Participant[] = [
      ...(local.isScreenShareEnabled ? [local] : []),
      ...this.remotes.filter(
        (participant) =>
          participant.getTrackPublication(Track.Source.ScreenShare)?.track,
      ),
    ];
    if (candidates.length === 0) return null;
    return candidates.reduce((newest, next) =>
      (this.presentingSince.get(next.identity) ?? 0) >
      (this.presentingSince.get(newest.identity) ?? 0)
        ? next
        : newest,
    );
  }

  /** The device in use for a kind, or the saved choice before the call. */
  activeDevice(kind: LiveDeviceKind): string | undefined {
    return this.room.getActiveDevice(kind) ?? loadDevicePreferences()[kind];
  }

  async connect(
    url: string,
    token: string,
    seat: LiveSeat,
    choices: { microphone: boolean; camera: boolean; tracks: LocalTrack[] },
  ): Promise<void> {
    this.seat = seat;
    this.leaveReason = null;
    this.connection = "connecting";
    this.bump();
    // A call is never cut off by the page reloading itself for a new build;
    // a viewer whose stream player is gone has nothing to be cut off from.
    this.releaseReload ??= holdPageReload(() => this.seat === "viewer");
    // The first WebRTC handshake starts while the token request settles.
    this.room.prepareConnection(url, token);
    await this.room.connect(url, token, { autoSubscribe: true });
    this.connection = "connected";
    this.hasConnected = true;
    this.lastLocks = this.locks;
    this.loadChat();
    // The call shows as soon as the room answers; camera and mic go out
    // together in the background (one after the other added ~1-2 s).
    if (seat === "live") void this.publishChoices(choices);
    else for (const track of choices.tracks) track.stop();
    this.audioBlocked = !this.room.canPlaybackAudio;
    void this.refreshDevices();
    // Ask the room who has a hand up or is asking to join.
    this.askForRoomState();
    this.bump();
  }

  private async publishChoices(choices: {
    microphone: boolean;
    camera: boolean;
    tracks: LocalTrack[];
  }): Promise<void> {
    this.wants.microphone = choices.microphone;
    this.wants.camera = choices.camera;
    await Promise.all(
      choices.tracks.map(async (track) => {
        const wanted =
          track.source === Track.Source.Camera
            ? choices.camera
            : choices.microphone;
        if (!wanted) {
          track.stop();
          return;
        }
        await this.room.localParticipant
          .publishTrack(track)
          .catch(() => track.stop());
      }),
    );
    if (this.disposed) return;
    // A preview that failed or was missing: open the device afresh.
    const published = new Set(
      [...this.room.localParticipant.trackPublications.values()].map(
        (publication) => publication.source,
      ),
    );
    await Promise.all([
      choices.microphone && !published.has(Track.Source.Microphone)
        ? this.setDevice("microphone", true)
        : null,
      choices.camera && !published.has(Track.Source.Camera)
        ? this.setDevice("camera", true)
        : null,
    ]);
    this.bump();
  }

  async leave(): Promise<void> {
    this.leaveReason = "left";
    await this.room.disconnect();
    this.bump();
  }

  dispose(): void {
    this.releaseReload?.();
    this.releaseReload = undefined;
    void this.room.disconnect();
    for (const element of this.audioElements.values()) element.remove();
    this.audioElements.clear();
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("offline", this.onOffline);
    navigator.mediaDevices?.removeEventListener?.(
      "devicechange",
      this.onDeviceChange,
    );
    if (this.chatSaveTimer !== undefined) {
      window.clearTimeout(this.chatSaveTimer);
      this.writeChat();
    }
    window.clearTimeout(this.notifyTimer);
    window.clearTimeout(this.handSpeakTimer);
    window.clearTimeout(this.previewTimer);
    this.flushReports();
    this.listeners.clear();
    this.disposed = true;
  }

  async toggleMicrophone(): Promise<void> {
    await this.setDevice("microphone", !this.micOn);
  }

  async toggleCamera(): Promise<void> {
    await this.setDevice("camera", !this.camOn);
  }

  /**
   * Turns the mic or camera on or off. The mic is muted in place (instant,
   * no renegotiation); the camera track is stopped, so its light goes off.
   */
  private async setDevice(
    device: "microphone" | "camera",
    on: boolean,
  ): Promise<void> {
    if (this.seat !== "live") return;
    if (on && !this.allowed(device)) {
      this.tell(
        device === "microphone"
          ? "The host has turned off microphones for learners."
          : "The host has turned off cameras for learners.",
      );
      return;
    }
    const local = this.room.localParticipant;
    // The button changes now; opening a camera can take a second.
    this.pendingDevice[device] = on;
    if (on && this.prompt?.what === device) this.prompt = null;
    this.bump();
    const started = performance.now();
    // A browser still asking for permission (or a device another app
    // holds) can leave this waiting with no answer: say what to look for
    // instead of a button that seems to do nothing.
    const slow = on
      ? window.setTimeout(() => {
          if (this.pendingDevice[device] !== on) return;
          this.tell(
            `Waiting for your ${device}. If your browser asks, allow it (look near the address bar).`,
          );
          this.report("device-slow", device, performance.now() - started);
        }, 3_000)
      : undefined;
    try {
      try {
        await this.switchLocalDevice(device, on);
      } catch (error) {
        // Pressed while the connection was coming back: once it is back,
        // try again rather than leaving the mic or camera off.
        if (on && (await this.reconnectedSoon())) {
          await this.switchLocalDevice(device, on);
        } else if (on && (await this.forgetMissingDevice(device, error))) {
          // The chosen camera or mic is gone: try the default one once.
          await this.switchLocalDevice(device, on);
        } else {
          throw error;
        }
      }
      this.wants[device] = on;
      delete this.deviceIssues[device];
    } catch (error) {
      const issue = describeDeviceError(error);
      this.deviceIssues[device] = issue;
      this.notice = issue.message(device);
      this.report(
        "device-failed",
        `${device} ${on ? "on" : "off"}: ${error instanceof Error ? `${error.name} ${error.message}` : String(error)}`,
        performance.now() - started,
      );
    } finally {
      window.clearTimeout(slow);
      // A later press may already be on its way: only clear our own.
      if (this.pendingDevice[device] === on) delete this.pendingDevice[device];
      this.bump();
    }
  }

  private async switchLocalDevice(
    device: "camera" | "microphone",
    on: boolean,
  ): Promise<void> {
    const local = this.room.localParticipant;
    if (device === "microphone") await local.setMicrophoneEnabled(on);
    else await local.setCameraEnabled(on);
  }

  /**
   * True once a reconnect that is under way finishes (within 15 s); false
   * right away when the call is not reconnecting.
   */
  private reconnectedSoon(): Promise<boolean> {
    const state = this.room.state;
    if (
      state !== ConnectionState.Reconnecting &&
      state !== ConnectionState.SignalReconnecting
    ) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      const done = (ok: boolean) => {
        window.clearTimeout(timer);
        this.room.off(RoomEvent.Reconnected, onBack);
        this.room.off(RoomEvent.Disconnected, onGone);
        resolve(ok);
      };
      const onBack = () => done(true);
      const onGone = () => done(false);
      const timer = window.setTimeout(() => done(false), 15_000);
      this.room.once(RoomEvent.Reconnected, onBack);
      this.room.once(RoomEvent.Disconnected, onGone);
    });
  }

  /**
   * The chosen camera or mic is gone (unplugged, a headset switched off):
   * forget it everywhere it is kept, so the next try opens the default one.
   * A device picked from the menu is held on the old track as an exact
   * requirement, so that track goes too. False for any other error.
   */
  private async forgetMissingDevice(
    device: "camera" | "microphone",
    error: unknown,
  ): Promise<boolean> {
    if (!isMissingDeviceError(error)) return false;
    forgetDevicePreference(device === "camera" ? "videoinput" : "audioinput");
    const defaults =
      device === "camera"
        ? this.room.options.videoCaptureDefaults
        : this.room.options.audioCaptureDefaults;
    if (defaults) delete defaults.deviceId;
    const local = this.room.localParticipant;
    const old = local.getTrackPublication(
      device === "camera" ? Track.Source.Camera : Track.Source.Microphone,
    )?.track;
    if (old) await local.unpublishTrack(old, true).catch(() => undefined);
    return true;
  }

  /** Whether this browser can share a screen (phones' browsers can't). */
  static get canShareScreen(): boolean {
    return (
      typeof navigator !== "undefined" &&
      typeof navigator.mediaDevices?.getDisplayMedia === "function"
    );
  }

  /** Shows a message as a toast. */
  tell(message: string): void {
    this.notice = message;
    this.bump();
  }

  async togglePresenting(): Promise<void> {
    const local = this.room.localParticipant;
    if (!local.isScreenShareEnabled && !LiveRoomController.canShareScreen) {
      this.tell(
        "This browser can't share your screen. To present, join the class from a computer.",
      );
      return;
    }
    try {
      await local.setScreenShareEnabled(!local.isScreenShareEnabled, {
        audio: true,
        contentHint: "detail",
        selfBrowserSurface: "exclude",
        surfaceSwitching: "include",
        systemAudio: "include",
      });
      if (local.isScreenShareEnabled) {
        this.presentingSince.set(local.identity, Date.now());
      }
    } catch (error) {
      // Pressing Cancel in the browser's picker is not an error.
      if (!(error instanceof Error && error.name === "NotAllowedError")) {
        this.notice = "Couldn't start presenting. Try again.";
      }
    } finally {
      this.bump();
    }
  }

  async switchDevice(kind: LiveDeviceKind, deviceId: string): Promise<void> {
    saveDevicePreference(kind, deviceId);
    try {
      await this.room.switchActiveDevice(kind, deviceId, true);
    } catch {
      this.notice = "Couldn't switch to that device. Try another one.";
    }
    this.bump();
  }

  async refreshDevices(): Promise<void> {
    const kinds: LiveDeviceKind[] = ["audioinput", "videoinput", "audiooutput"];
    const lists = await Promise.all(
      kinds.map((kind) => Room.getLocalDevices(kind, false).catch(() => [])),
    );
    kinds.forEach((kind, index) => {
      this.devices[kind] = lists[index] ?? [];
    });
    this.bump();
  }

  async startAudio(): Promise<void> {
    await this.room.startAudio().catch(() => undefined);
    this.audioBlocked = !this.room.canPlaybackAudio;
    this.bump();
  }

  setChatVisible(visible: boolean): void {
    this.chatVisible = visible;
    if (visible) {
      this.unreadChat = 0;
      this.chatPreview = null;
    }
    this.bump();
  }

  async sendChat(text: string): Promise<boolean> {
    const trimmed = text.trim().slice(0, LIVE_CHAT_MAX_LENGTH);
    if (!trimmed) return false;
    if (!this.allowed("chat")) {
      this.tell("The host has turned off chat for learners.");
      return false;
    }
    const message = {
      t: "chat" as const,
      id: crypto.randomUUID(),
      userId: this.self.userId,
      name: this.self.name,
      text: trimmed,
      at: Date.now(),
    };
    // Shown at once; the tick follows when the room has it.
    this.addChat({ ...message, mine: true, status: "sending", reactions: {} });
    return await this.deliverChat(message.id);
  }

  /** Sends one of my messages again after it failed. */
  async retryChat(id: string): Promise<boolean> {
    this.setChatStatus(id, "sending");
    return await this.deliverChat(id);
  }

  private async deliverChat(id: string): Promise<boolean> {
    const message = this.chat.find((item) => item.id === id);
    if (!message) return false;
    const sent = await this.send(
      {
        t: "chat",
        id: message.id,
        userId: message.userId,
        name: message.name,
        text: message.text,
        at: message.at,
      },
      undefined,
      true,
    );
    this.setChatStatus(id, sent ? "sent" : "failed");
    return sent;
  }

  private setChatStatus(id: string, status: LiveChatMessage["status"]): void {
    this.chat = this.chat.map((item) =>
      item.id === id ? { ...item, status } : item,
    );
    this.saveChat();
    this.bump();
  }

  /** Adds or takes back my reaction on a chat message. */
  async reactToChat(id: string, emoji: LiveReaction): Promise<void> {
    const message = this.chat.find((item) => item.id === id);
    if (!message) return;
    const on = !(message.reactions[emoji] ?? []).includes(this.self.userId);
    this.applyChatReaction(id, this.self.userId, emoji, on);
    await this.send(
      { t: "chat-react", id, userId: this.self.userId, emoji, on },
      undefined,
      true,
    );
  }

  private applyChatReaction(
    id: string,
    userId: string,
    emoji: LiveReaction,
    on: boolean,
  ): void {
    let changed = false;
    this.chat = this.chat.map((item) => {
      if (item.id !== id) return item;
      const people = item.reactions[emoji] ?? [];
      const has = people.includes(userId);
      if (has === on) return item;
      changed = true;
      const next = on
        ? [...people, userId]
        : people.filter((person) => person !== userId);
      const reactions = { ...item.reactions, [emoji]: next };
      if (next.length === 0) delete reactions[emoji];
      return { ...item, reactions };
    });
    if (!changed) return;
    this.saveChat();
    this.bump();
  }

  /** Merges chat lines (history, the saved copy), oldest first, no repeats. */
  private mergeChat(lines: LiveChatLine[]): void {
    const known = new Set(this.chat.map((item) => item.id));
    const fresh = lines
      .filter((line) => !known.has(line.id))
      .map((line): LiveChatMessage => ({
        ...line,
        mine: line.userId === this.self.userId,
        status: "sent",
        reactions: {},
      }));
    if (fresh.length === 0) return;
    this.chat = [...this.chat, ...fresh]
      .sort((a, b) => a.at - b.at)
      .slice(-CHAT_KEEP);
    this.saveChat();
    this.bump();
  }

  /** Asks for hands, requests to join and the chat; see the "sync" case. */
  private askForRoomState(): void {
    void this.send({
      t: "sync",
      userId: this.self.userId,
      identity: this.room.localParticipant.identity,
    });
  }

  /** A host who is first by identity answers, so history comes once. */
  private sendChatHistory(to: string): void {
    const local = this.room.localParticipant;
    const hosts = [
      ...(this.isHost ? [local.identity] : []),
      ...this.remotes
        // Not the one asking (a host's own second device is a host too).
        .filter(
          (person) =>
            person.identity !== to &&
            participantInfo(person).role !== "participant",
        )
        .map((person) => person.identity),
    ].sort();
    if (hosts[0] !== local.identity) return;
    const lines: LiveChatLine[] = this.chat
      .filter((item) => item.status === "sent")
      .slice(-CHAT_HISTORY_SEND)
      .map(({ id, userId, name, text, at }) => ({
        id,
        userId,
        name,
        text,
        at,
      }));
    let packet: LiveChatLine[] = [];
    let size = 0;
    const flush = () => {
      if (packet.length === 0) return;
      void this.send({ t: "chat-history", messages: packet }, [to]);
      packet = [];
      size = 0;
    };
    for (const line of lines) {
      const bytes = new TextEncoder().encode(JSON.stringify(line)).length + 1;
      if (size + bytes > CHAT_HISTORY_PACKET_BYTES) flush();
      packet.push(line);
      size += bytes;
    }
    flush();
  }

  private chatCacheKey(): string | null {
    return this.room.name ? `${CHAT_CACHE_PREFIX}${this.room.name}` : null;
  }

  /** Keeps the chat for this tab, so a reload or rejoin doesn't lose it. */
  private saveChat(): void {
    window.clearTimeout(this.chatSaveTimer);
    this.chatSaveTimer = window.setTimeout(() => this.writeChat(), 400);
  }

  private writeChat(): void {
    this.chatSaveTimer = undefined;
    const key = this.chatCacheKey();
    if (!key) return;
    try {
      window.sessionStorage.setItem(
        key,
        JSON.stringify(this.chat.filter((item) => item.status === "sent")),
      );
    } catch {
      // Storage full or blocked: the chat still works, unsaved.
    }
  }

  private loadChat(): void {
    const key = this.chatCacheKey();
    if (!key) return;
    try {
      const saved = JSON.parse(
        window.sessionStorage.getItem(key) ?? "[]",
      ) as LiveChatMessage[];
      if (!Array.isArray(saved)) return;
      const known = new Set(this.chat.map((item) => item.id));
      const restored = saved.filter(
        (item) =>
          item &&
          typeof item.id === "string" &&
          typeof item.text === "string" &&
          !known.has(item.id),
      );
      this.chat = [...restored, ...this.chat]
        .sort((a, b) => a.at - b.at)
        .slice(-CHAT_KEEP);
    } catch {
      // A damaged copy is ignored.
    }
  }

  async sendReaction(emoji: LiveReaction): Promise<void> {
    const now = Date.now();
    while (
      this.sentReactions.length > 0 &&
      now - this.sentReactions[0]! > REACTION_MS
    ) {
      this.sentReactions.shift();
    }
    if (this.sentReactions.length >= REACTION_BURST) return;
    this.sentReactions.push(now);
    this.addReaction(this.self.userId, this.self.name, emoji);
    await this.send({
      t: "reaction",
      userId: this.self.userId,
      name: this.self.name,
      emoji,
    });
  }

  async setHand(up: boolean): Promise<void> {
    window.clearTimeout(this.handSpeakTimer);
    this.handSpeakTimer = undefined;
    const at = Date.now();
    this.applyHand(this.self.userId, this.self.name, up, at);
    await this.send({
      t: "hand",
      userId: this.self.userId,
      name: this.self.name,
      up,
      at,
    });
  }

  private handSpeakTimer: number | undefined;

  /**
   * As in Meet: once someone with a raised hand has been talking for a few
   * seconds they have had their turn, and the hand goes down by itself.
   */
  private lowerHandAfterSpeaking(): void {
    const speaking =
      this.handRaised && this.micOn && this.room.localParticipant.isSpeaking;
    // Only talking that goes on counts: a cough or a pause starts over.
    if (!speaking) {
      window.clearTimeout(this.handSpeakTimer);
      this.handSpeakTimer = undefined;
      return;
    }
    if (this.handSpeakTimer !== undefined) return;
    this.handSpeakTimer = window.setTimeout(() => {
      this.handSpeakTimer = undefined;
      if (this.disposed || !this.handRaised) return;
      void this.setHand(false);
      this.notice = "Your hand was lowered because you spoke.";
      this.bump();
    }, HAND_LOWER_AFTER_SPEAKING_MS);
  }

  async askToJoin(): Promise<void> {
    this.myAsk = "asking";
    this.bump();
    await this.send(this.askMessage());
  }

  async cancelAsk(): Promise<void> {
    this.myAsk = "idle";
    this.bump();
    await this.send({ t: "ask-cancel", userId: this.self.userId });
  }

  /** Host: tell everyone a request was answered (the API moved the seat). */
  async answerAsk(userId: string, admitted: boolean): Promise<void> {
    this.asks.delete(userId);
    this.bump();
    await this.send({ t: "ask-answer", userId, admitted });
  }

  /** Host: takes a request off the list at once (Admit pressed). */
  takeAsk(userId: string): LiveRequest | undefined {
    const request = this.asks.get(userId);
    this.asks.delete(userId);
    this.bump();
    return request;
  }

  /** Host: puts a request back (letting them in failed). */
  restoreAsk(request: LiveRequest): void {
    this.asks.set(request.userId, request);
    this.bump();
  }

  /** Host: lower someone's hand. */
  async lowerHand(userId: string): Promise<void> {
    this.hands.delete(userId);
    this.bump();
    await this.send({ t: "lower-hand", userId });
  }

  /** Host: lower every hand at once. */
  async lowerAllHands(): Promise<void> {
    const ids = [...this.hands.keys()];
    this.hands.clear();
    this.bump();
    for (const userId of ids) await this.send({ t: "lower-hand", userId });
  }

  takeNotice(): string | null {
    const notice = this.notice;
    this.notice = null;
    return notice;
  }

  private askMessage(): LiveMessage {
    return {
      t: "ask",
      userId: this.self.userId,
      name: this.self.name,
      at: Date.now(),
    };
  }

  private async send(
    message: LiveMessage,
    to?: string[],
    quiet = false,
  ): Promise<boolean> {
    if (this.room.state !== "connected") return false;
    try {
      await this.room.localParticipant.publishData(encodeLiveMessage(message), {
        reliable: message.t !== "reaction",
        topic: LIVE_DATA_TOPIC,
        destinationIdentities: to,
      });
      return true;
    } catch {
      if (!quiet) {
        this.notice = "Couldn't send. Check your connection.";
        this.bump();
      }
      return false;
    }
  }

  private addChat(message: LiveChatMessage): void {
    if (this.chat.some((item) => item.id === message.id)) return;
    this.chat = [...this.chat, message].slice(-CHAT_KEEP);
    if (!this.chatVisible && !message.mine) {
      this.unreadChat += 1;
      // Meet shows the newest message for a few seconds by the chat button.
      this.chatPreview = message;
      window.clearTimeout(this.previewTimer);
      this.previewTimer = window.setTimeout(() => {
        this.chatPreview = null;
        this.bump();
      }, 6_000);
    }
    this.saveChat();
    this.bump();
  }

  /** The newest message from someone else while chat is closed. */
  chatPreview: LiveChatMessage | null = null;
  private previewTimer: number | undefined;

  dismissChatPreview(): void {
    window.clearTimeout(this.previewTimer);
    this.chatPreview = null;
    this.bump();
  }

  private addReaction(userId: string, name: string, emoji: LiveReaction): void {
    const event = {
      id: crypto.randomUUID(),
      userId,
      name,
      emoji,
      at: Date.now(),
    };
    // A screenful at most: a burst from many people stays readable.
    this.reactions = [...this.reactions, event].slice(-24);
    this.bump();
    window.setTimeout(() => {
      this.reactions = this.reactions.filter((item) => item.id !== event.id);
      this.bump();
    }, REACTION_MS);
  }

  private applyHand(
    userId: string,
    name: string,
    up: boolean,
    at: number,
  ): void {
    if (up) this.hands.set(userId, { userId, name, at });
    else this.hands.delete(userId);
    this.bump();
  }

  private onMessage(
    payload: Uint8Array,
    sender: RemoteParticipant | undefined,
    topic: string | undefined,
  ): void {
    if (topic !== LIVE_DATA_TOPIC) return;
    const message = decodeLiveMessage(payload);
    if (!message) return;
    const fromHost = sender
      ? participantInfo(sender).role !== "participant"
      : false;
    switch (message.t) {
      case "chat":
        // Chat is off for learners: a page that still sends is ignored.
        if (!fromHost && !this.locks.chat) return;
        this.addChat({
          id: message.id,
          userId: message.userId,
          name: message.name,
          text: message.text,
          at: message.at,
          mine: false,
          status: "sent",
          reactions: {},
        });
        return;
      case "chat-react":
        this.applyChatReaction(
          message.id,
          message.userId,
          message.emoji,
          message.on,
        );
        return;
      case "chat-history":
        this.mergeChat(message.messages);
        return;
      case "hand":
        if (message.up && this.isHost && !this.hands.has(message.userId)) {
          this.notice = `${message.name} raised a hand`;
        }
        this.applyHand(message.userId, message.name, message.up, message.at);
        return;
      case "ask":
        if (!this.isHost) return;
        if (!this.asks.has(message.userId)) {
          this.notice = `${message.name} wants to join the call`;
        }
        this.asks.set(message.userId, {
          userId: message.userId,
          name: message.name,
          at: message.at,
        });
        this.bump();
        return;
      case "ask-cancel":
        this.asks.delete(message.userId);
        this.bump();
        return;
      case "ask-answer":
        if (!fromHost) return;
        this.asks.delete(message.userId);
        if (message.userId === this.self.userId && !message.admitted) {
          this.myAsk = "denied";
          this.notice =
            "The host didn't let you onto the call. You can keep watching.";
        }
        this.bump();
        return;
      case "lower-hand":
        if (!fromHost) return;
        if (message.userId === this.self.userId && this.handRaised) {
          this.notice = "The host lowered your hand.";
        }
        this.hands.delete(message.userId);
        this.bump();
        return;
      case "reaction":
        this.addReaction(message.userId, message.name, message.emoji);
        return;
      case "host-muted": {
        if (!fromHost) return;
        const forMe =
          message.userId === this.self.userId ||
          (message.userId === undefined && !this.isHost);
        if (!forMe) return;
        this.wants[message.what] = false;
        this.notice =
          message.what === "microphone"
            ? `${message.by} muted you`
            : `${message.by} turned off your camera`;
        this.bump();
        return;
      }
      case "ask-unmute": {
        if (!fromHost || this.seat !== "live") return;
        const forMe =
          message.userId === this.self.userId ||
          (message.userId === undefined && !this.isHost);
        if (!forMe) return;
        const already = message.what === "microphone" ? this.micOn : this.camOn;
        if (already) return;
        this.prompt = { what: message.what, by: message.by };
        this.bump();
        return;
      }
      case "sync": {
        // Answer only for ourselves, and only to the one who asked. A
        // hidden viewer is not in the room's list, so the message names
        // where to answer: their place in the room is not their user id.
        const asker = sender?.identity ?? message.identity ?? message.userId;
        if (!asker || asker === this.room.localParticipant.identity) return;
        const to = [asker];
        const mine = this.hands.get(this.self.userId);
        if (mine) {
          void this.send(
            {
              t: "hand",
              userId: mine.userId,
              name: mine.name,
              up: true,
              at: mine.at,
            },
            to,
          );
        }
        if (this.myAsk === "asking") void this.send(this.askMessage(), to);
        if (this.isHost) this.sendChatHistory(asker);
        return;
      }
    }
  }

  private reconnectingSince = 0;
  private lastLocks: LiveLocks | null = null;
  private wasMicBlocked = false;

  /** The host changed what learners may use: say so, once per change. */
  private onLocksChanged(): void {
    const locks = this.locks;
    const before = this.lastLocks ?? {
      microphone: true,
      camera: true,
      chat: true,
      screen: locks.screen,
    };
    this.lastLocks = locks;
    if (!this.isHost) {
      const words: string[] = [];
      for (const key of ["microphone", "camera", "chat", "screen"] as const) {
        if (Boolean(locks[key]) === Boolean(before[key])) continue;
        const thing =
          key === "chat"
            ? "Chat"
            : key === "screen"
              ? "Screen sharing"
              : `${key[0]!.toUpperCase()}${key.slice(1)}s`;
        words.push(`${thing} ${locks[key] ? "turned back on" : "turned off"}`);
      }
      const blocked = this.micBlocked.has(this.self.userId);
      if (blocked !== this.wasMicBlocked) {
        this.wasMicBlocked = blocked;
        this.notice = blocked
          ? "The host turned off your microphone for the rest of this meeting."
          : "The host let you use your microphone again.";
      } else if (words.length > 0) {
        this.notice = `The host: ${words.join(", ")}`;
      }
    }
    this.bump();
  }

  /** Host: tell the people whose mic or camera was turned off who did it. */
  async announceHostMuted(what: LiveDevice, userId?: string): Promise<void> {
    await this.send({
      t: "host-muted",
      what,
      by: this.self.name,
      ...(userId ? { userId } : {}),
    });
  }

  /** Host: ask someone (or every learner) to turn their mic or camera on. */
  async askToTurnOn(what: LiveDevice, userId?: string): Promise<void> {
    await this.send({
      t: "ask-unmute",
      what,
      by: this.self.name,
      ...(userId ? { userId } : {}),
    });
    this.tell(
      userId
        ? `Asked to turn on their ${what}`
        : `Asked everyone to turn on their ${what}`,
    );
  }

  /** The host moved this person between the call and watching. */
  private onOwnPermissions(): void {
    const canPublish =
      this.room.localParticipant.permissions?.canPublish ?? false;
    const seat: LiveSeat = canPublish ? "live" : "viewer";
    if (seat === this.seat) return;
    this.seat = seat;
    if (seat === "live") {
      this.myAsk = "idle";
      this.notice =
        "You're on the call. Turn on your mic or camera when ready.";
      // The server subscribes on its own; this covers any track it missed.
      for (const participant of this.remotes) {
        for (const publication of participant.trackPublications.values()) {
          if (!publication.isSubscribed) publication.setSubscribed(true);
        }
      }
    } else {
      this.hands.delete(this.self.userId);
      this.notice = "The host moved you to watching the class.";
    }
    this.bump();
  }

  private attachAudio(track: RemoteTrack, sid: string): void {
    if (track.kind !== Track.Kind.Audio || this.audioElements.has(sid)) return;
    const element = track.attach();
    element.style.display = "none";
    document.body.append(element);
    this.audioElements.set(sid, element);
  }

  private detachAudio(track: RemoteTrack, sid: string): void {
    const element = this.audioElements.get(sid);
    if (!element) return;
    track.detach(element);
    element.remove();
    this.audioElements.delete(sid);
  }

  private onOnline = (): void => {
    this.offline = false;
    this.bump();
  };

  private onOffline = (): void => {
    this.offline = true;
    this.bump();
  };

  private onDeviceChange = (): void => {
    void this.refreshDevices();
  };

  private onLocalTrackEnded(publication: LocalTrackPublication): void {
    // A camera or mic unplugged mid-call, or taken by another app.
    if (publication.source === Track.Source.Camera) {
      this.notice =
        "Your camera stopped. Check it's plugged in, then turn it on again.";
    } else if (publication.source === Track.Source.Microphone) {
      this.notice =
        "Your microphone stopped. Check it's plugged in, or pick another one.";
    }
    this.bump();
  }

  private listen(): void {
    const room = this.room;
    window.addEventListener("online", this.onOnline);
    window.addEventListener("offline", this.onOffline);
    navigator.mediaDevices?.addEventListener?.(
      "devicechange",
      this.onDeviceChange,
    );
    room
      .on(RoomEvent.ParticipantConnected, this.bump)
      .on(RoomEvent.ParticipantDisconnected, (participant) => {
        const { userId } = participantInfo(participant);
        // Their hand and request stay while another of their devices does.
        // This device counts too: `remotes` leaves it out.
        const stillHere =
          userId === this.self.userId ||
          this.remotes.some(
            (other) =>
              other !== participant && participantInfo(other).userId === userId,
          );
        if (!stillHere) {
          this.hands.delete(userId);
          this.asks.delete(userId);
        }
        this.presentingSince.delete(participant.identity);
        this.bump();
      })
      .on(
        RoomEvent.TrackSubscribed,
        (
          track: RemoteTrack,
          publication: RemoteTrackPublication,
          participant: RemoteParticipant,
        ) => {
          // The same person on another device is not played here: they
          // would hear themselves, and two open mics howl.
          if (participantInfo(participant).userId !== this.self.userId) {
            this.attachAudio(track, publication.trackSid);
          }
          if (publication.source === Track.Source.ScreenShare) {
            this.presentingSince.set(participant.identity, Date.now());
          }
          this.bump();
        },
      )
      .on(
        RoomEvent.TrackUnsubscribed,
        (track: RemoteTrack, publication: RemoteTrackPublication) => {
          this.detachAudio(track, publication.trackSid);
          this.bump();
        },
      )
      .on(RoomEvent.TrackPublished, this.bump)
      .on(RoomEvent.TrackUnpublished, this.bump)
      .on(RoomEvent.TrackMuted, this.bump)
      .on(RoomEvent.TrackUnmuted, this.bump)
      .on(RoomEvent.LocalTrackPublished, (publication) => {
        publication.track?.once("ended", () =>
          this.onLocalTrackEnded(publication),
        );
        this.bump();
      })
      .on(RoomEvent.LocalTrackUnpublished, this.bump)
      .on(RoomEvent.ActiveSpeakersChanged, () => {
        this.lowerHandAfterSpeaking();
        this.bump();
      })
      .on(RoomEvent.ParticipantNameChanged, this.bump)
      .on(RoomEvent.ParticipantMetadataChanged, this.bump)
      .on(RoomEvent.ConnectionQualityChanged, this.bump)
      .on(RoomEvent.ActiveDeviceChanged, this.bump)
      .on(RoomEvent.MediaDevicesChanged, this.onDeviceChange)
      .on(RoomEvent.AudioPlaybackStatusChanged, () => {
        this.audioBlocked = !room.canPlaybackAudio;
        this.bump();
      })
      .on(RoomEvent.ParticipantPermissionsChanged, (_previous, participant) => {
        if (participant === room.localParticipant) this.onOwnPermissions();
        else this.bump();
      })
      .on(RoomEvent.Reconnecting, () => {
        this.connection = "reconnecting";
        this.reconnectingSince = performance.now();
        this.report("reconnecting");
        this.bump();
      })
      .on(RoomEvent.RoomMetadataChanged, () => this.onLocksChanged())
      .on(RoomEvent.Reconnected, () => {
        this.connection = "connected";
        this.report(
          "reconnected",
          undefined,
          performance.now() - this.reconnectingSince,
        );
        // Anything sent while the line was down is asked for again.
        this.askForRoomState();
        this.bump();
      })
      .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
        this.releaseReload?.();
        this.releaseReload = undefined;
        this.connection = "disconnected";
        if (this.leaveReason !== "left") {
          this.leaveReason =
            reason === DisconnectReason.ROOM_DELETED
              ? "ended"
              : reason === DisconnectReason.PARTICIPANT_REMOVED
                ? "removed"
                : reason === DisconnectReason.DUPLICATE_IDENTITY
                  ? "replaced"
                  : reason === DisconnectReason.CLIENT_INITIATED
                    ? "left"
                    : "lost";
        }
        for (const element of this.audioElements.values()) element.remove();
        this.audioElements.clear();
        if (this.leaveReason === "lost") {
          this.report("disconnected", `reason ${reason ?? "unknown"}`);
        }
        this.bump();
      })
      .on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
        this.onMessage(payload, participant, topic);
      });
  }
}
