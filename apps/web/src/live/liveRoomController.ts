import {
  DisconnectReason,
  type LocalTrack,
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
} from "./liveMessages";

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

/**
 * One class's connection to the live server, and what the page shows about
 * it: who is on the call, chat, raised hands, viewers asking to join.
 * React reads it through `useLiveRoom`; every change bumps `version`.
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
  myAsk: "idle" | "asking" | "denied" = "idle";
  audioBlocked = false;
  /** Shown once as a toast by the page, then cleared. */
  notice: string | null = null;

  private version = 0;
  private readonly listeners = new Set<() => void>();
  private readonly audioElements = new Map<string, HTMLMediaElement>();
  private disposed = false;

  constructor(self: LiveSelf) {
    this.self = self;
    this.room = new Room({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: { resolution: VideoPresets.h360.resolution },
      audioCaptureDefaults: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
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

  /** The person presenting, if anyone (one presentation at a time). */
  get presenter(): Participant | null {
    const local = this.room.localParticipant;
    if (local.isScreenShareEnabled) return local;
    return (
      this.remotes.find(
        (participant) =>
          participant.getTrackPublication(Track.Source.ScreenShare)?.track,
      ) ?? null
    );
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
    await this.room.connect(url, token, { autoSubscribe: true });
    this.connection = "connected";
    if (seat === "live") {
      for (const track of choices.tracks) {
        const wanted =
          track.source === Track.Source.Camera
            ? choices.camera
            : choices.microphone;
        if (wanted) {
          await this.room.localParticipant.publishTrack(track);
        } else {
          track.stop();
        }
      }
      const published = new Set(choices.tracks.map((track) => track.source));
      if (choices.microphone && !published.has(Track.Source.Microphone)) {
        await this.safely(() =>
          this.room.localParticipant.setMicrophoneEnabled(true),
        );
      }
      if (choices.camera && !published.has(Track.Source.Camera)) {
        await this.safely(() =>
          this.room.localParticipant.setCameraEnabled(true),
        );
      }
    } else {
      for (const track of choices.tracks) track.stop();
    }
    this.audioBlocked = !this.room.canPlaybackAudio;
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
    this.listeners.clear();
    this.disposed = true;
  }

  async toggleMicrophone(): Promise<void> {
    const local = this.room.localParticipant;
    await this.safely(() =>
      local.setMicrophoneEnabled(!local.isMicrophoneEnabled),
    );
  }

  async toggleCamera(): Promise<void> {
    const local = this.room.localParticipant;
    await this.safely(() => local.setCameraEnabled(!local.isCameraEnabled));
  }

  async togglePresenting(): Promise<void> {
    const local = this.room.localParticipant;
    if (!local.isScreenShareEnabled && this.presenter) {
      this.notice = "Someone else is presenting. Ask them to stop first.";
      this.bump();
      return;
    }
    await this.safely(
      () =>
        local.setScreenShareEnabled(!local.isScreenShareEnabled, {
          audio: true,
          contentHint: "detail",
          selfBrowserSurface: "exclude",
          surfaceSwitching: "include",
        }),
      // Pressing Cancel in the browser's picker is not an error.
      (error) => error instanceof Error && error.name === "NotAllowedError",
    );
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

  async sendChat(text: string): Promise<void> {
    const trimmed = text.trim().slice(0, LIVE_CHAT_MAX_LENGTH);
    if (!trimmed) return;
    const message = {
      t: "chat" as const,
      id: crypto.randomUUID(),
      userId: this.self.userId,
      name: this.self.name,
      text: trimmed,
      at: Date.now(),
    };
    await this.send(message);
    this.addChat({ ...message, mine: true });
  }

  async setHand(up: boolean): Promise<void> {
    const at = Date.now();
    await this.send({
      t: "hand",
      userId: this.self.userId,
      name: this.self.name,
      up,
      at,
    });
    this.applyHand(this.self.userId, this.self.name, up, at);
  }

  async askToJoin(): Promise<void> {
    this.myAsk = "asking";
    this.bump();
    await this.send({
      t: "ask",
      userId: this.self.userId,
      name: this.self.name,
      at: Date.now(),
    });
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

  takeNotice(): string | null {
    const notice = this.notice;
    this.notice = null;
    return notice;
  }

  private async send(message: LiveMessage): Promise<void> {
    if (this.room.state !== "connected") return;
    await this.room.localParticipant
      .publishData(encodeLiveMessage(message), {
        reliable: true,
        topic: LIVE_DATA_TOPIC,
      })
      .catch(() => {
        this.notice = "Couldn't send. Check your connection.";
        this.bump();
      });
  }

  private async safely(
    action: () => Promise<unknown>,
    ignore?: (error: unknown) => boolean,
  ): Promise<void> {
    try {
      await action();
    } catch (error) {
      if (ignore?.(error)) return;
      this.notice =
        error instanceof Error && error.name === "NotAllowedError"
          ? "Your browser blocked the camera or microphone. Allow it in the address bar."
          : "That didn't work. Try again.";
    } finally {
      this.bump();
    }
  }

  private addChat(message: LiveChatMessage): void {
    this.chat = [...this.chat, message].slice(-CHAT_KEEP);
    if (!this.chatVisible && !message.mine) this.unreadChat += 1;
    this.bump();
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
        this.applyHand(message.userId, message.name, message.up, message.at);
        if (message.up && this.isHost) {
          this.notice = `${message.name} raised a hand`;
          this.bump();
        }
        return;
      case "ask":
        if (!this.isHost) return;
        this.asks.set(message.userId, {
          userId: message.userId,
          name: message.name,
          at: message.at,
        });
        this.notice = `${message.name} wants to join the call`;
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
        }
        this.bump();
        return;
      case "lower-hand":
        if (!fromHost) return;
        this.hands.delete(message.userId);
        this.bump();
        return;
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

  private listen(): void {
    const room = this.room;
    room
      .on(RoomEvent.ParticipantConnected, this.bump)
      .on(RoomEvent.ParticipantDisconnected, (participant) => {
        this.hands.delete(participantInfo(participant).userId);
        this.bump();
      })
      .on(
        RoomEvent.TrackSubscribed,
        (track: RemoteTrack, publication: RemoteTrackPublication) => {
          this.attachAudio(track, publication.trackSid);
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
      .on(RoomEvent.LocalTrackPublished, this.bump)
      .on(RoomEvent.LocalTrackUnpublished, this.bump)
      .on(RoomEvent.ActiveSpeakersChanged, this.bump)
      .on(RoomEvent.ParticipantNameChanged, this.bump)
      .on(RoomEvent.ParticipantMetadataChanged, this.bump)
      .on(RoomEvent.ConnectionQualityChanged, this.bump)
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
