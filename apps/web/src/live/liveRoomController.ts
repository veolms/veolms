import {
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
import type { LiveRole, LiveSeat } from "@veolms/contracts";

import {
  decodeLiveMessage,
  encodeLiveMessage,
  LIVE_CHAT_MAX_LENGTH,
  LIVE_DATA_TOPIC,
  type LiveMessage,
  type LiveReaction,
} from "./liveMessages";
import {
  describeDeviceError,
  loadDevicePreferences,
  saveDevicePreference,
  type LiveDeviceIssue,
  type LiveDeviceKind,
} from "./liveDevices";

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
} {
  try {
    const meta = JSON.parse(participant.metadata || "{}") as {
      userId?: unknown;
      role?: unknown;
    };
    const role =
      meta.role === "host" || meta.role === "cohost"
        ? meta.role
        : "participant";
    return {
      userId:
        typeof meta.userId === "string" ? meta.userId : participant.identity,
      role,
    };
  } catch {
    return { userId: participant.identity, role: "participant" };
  }
}

const CHAT_KEEP = 500;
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
export class LiveRoomController {
  readonly room: Room;
  readonly self: LiveSelf;
  connection: LiveConnection = "idle";
  leaveReason: LiveLeaveReason | null = null;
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
  /** When each person started presenting: the newest one is shown. */
  private readonly presentingSince = new Map<string, number>();
  private readonly sentReactions: number[] = [];
  private disposed = false;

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

  private bump = (): void => {
    if (this.disposed) return;
    this.version += 1;
    for (const listener of this.listeners) listener();
  };

  get isHost(): boolean {
    return this.self.role !== "participant";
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
    // The first WebRTC handshake starts while the token request settles.
    this.room.prepareConnection(url, token);
    await this.room.connect(url, token, { autoSubscribe: true });
    this.connection = "connected";
    // The call shows as soon as the room answers; camera and mic go out
    // together in the background (one after the other added ~1-2 s).
    if (seat === "live") void this.publishChoices(choices);
    else for (const track of choices.tracks) track.stop();
    this.audioBlocked = !this.room.canPlaybackAudio;
    void this.refreshDevices();
    // Ask the room who has a hand up or is asking to join.
    void this.send({ t: "sync" });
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
    void this.room.disconnect();
    for (const element of this.audioElements.values()) element.remove();
    this.audioElements.clear();
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("offline", this.onOffline);
    navigator.mediaDevices?.removeEventListener?.(
      "devicechange",
      this.onDeviceChange,
    );
    this.listeners.clear();
    this.disposed = true;
  }

  async toggleMicrophone(): Promise<void> {
    await this.setDevice(
      "microphone",
      !this.room.localParticipant.isMicrophoneEnabled,
    );
  }

  async toggleCamera(): Promise<void> {
    await this.setDevice("camera", !this.room.localParticipant.isCameraEnabled);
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
    const local = this.room.localParticipant;
    try {
      if (device === "microphone") await local.setMicrophoneEnabled(on);
      else await local.setCameraEnabled(on);
      this.wants[device] = on;
      delete this.deviceIssues[device];
    } catch (error) {
      const issue = describeDeviceError(error);
      this.deviceIssues[device] = issue;
      this.notice = issue.message(device);
    } finally {
      this.bump();
    }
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
    if (visible) this.unreadChat = 0;
    this.bump();
  }

  async sendChat(text: string): Promise<boolean> {
    const trimmed = text.trim().slice(0, LIVE_CHAT_MAX_LENGTH);
    if (!trimmed) return false;
    const message = {
      t: "chat" as const,
      id: crypto.randomUUID(),
      userId: this.self.userId,
      name: this.self.name,
      text: trimmed,
      at: Date.now(),
    };
    const sent = await this.send(message);
    if (sent) this.addChat({ ...message, mine: true });
    return sent;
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

  private async send(message: LiveMessage, to?: string[]): Promise<boolean> {
    if (this.room.state !== "connected") {
      if (message.t === "chat") {
        this.notice = "Not sent: you're offline. Try again when you're back.";
        this.bump();
      }
      return false;
    }
    try {
      await this.room.localParticipant.publishData(encodeLiveMessage(message), {
        reliable: message.t !== "reaction",
        topic: LIVE_DATA_TOPIC,
        destinationIdentities: to,
      });
      return true;
    } catch {
      this.notice = "Couldn't send. Check your connection.";
      this.bump();
      return false;
    }
  }

  private addChat(message: LiveChatMessage): void {
    this.chat = [...this.chat, message].slice(-CHAT_KEEP);
    if (!this.chatVisible && !message.mine) this.unreadChat += 1;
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
        this.addChat({ ...message, mine: false });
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
      case "sync": {
        // Answer only for ourselves, and only to the one who asked.
        if (!sender) return;
        const to = [sender.identity];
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
        return;
      }
    }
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
        this.hands.delete(userId);
        this.asks.delete(userId);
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
          this.attachAudio(track, publication.trackSid);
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
      .on(RoomEvent.ActiveSpeakersChanged, this.bump)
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
        this.bump();
      })
      .on(RoomEvent.Reconnected, () => {
        this.connection = "connected";
        // Anything sent while the line was down is asked for again.
        void this.send({ t: "sync" });
        this.bump();
      })
      .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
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
        this.bump();
      })
      .on(RoomEvent.DataReceived, (payload, participant, _kind, topic) => {
        this.onMessage(payload, participant, topic);
      });
  }
}
