/**
 * A live server (LiveKit) for the flow tests, in memory. The API talks to
 * LiveKit over Twirp (JSON over HTTP POST); this answers the calls the
 * live classes module makes: rooms, participants and the class stream
 * (Egress). Nobody really connects: a test puts someone "in the room" with
 * `connect`, as the browser would after joining with its token.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeTrack {
  sid: string;
  source: "MICROPHONE" | "CAMERA";
  muted: boolean;
}

export interface FakeParticipant {
  identity: string;
  metadata: string;
  /** When they entered (seconds; here an order, later joins larger). */
  joinedAt: string;
  tracks: FakeTrack[];
  permission: {
    canPublish: boolean;
    canSubscribe: boolean;
    canPublishData: boolean;
    hidden: boolean;
    recorder?: boolean;
    canPublishSources?: string[];
  };
}

export interface FakeEgress {
  egressId: string;
  roomName: string;
  status:
    "EGRESS_STARTING" | "EGRESS_ACTIVE" | "EGRESS_ABORTED" | "EGRESS_COMPLETE";
  /** Where the pieces go (the playlist folder the API chose). */
  filenamePrefix: string;
}

export class FakeLiveKit {
  readonly apiKey = "flow-live-key";
  readonly apiSecret = "flow_live_secret_at_least_32_characters";
  readonly rooms = new Map<string, Map<string, FakeParticipant>>();
  /** Each room's metadata (locks, which stream run is current). */
  readonly roomMetadata = new Map<string, string>();
  readonly egresses = new Map<string, FakeEgress>();
  /** Every call, as "Service/Method", for tests that check what was asked. */
  readonly calls: string[] = [];
  /** Calls that fail for now, as when the live server is briefly away. */
  readonly failing = new Set<string>();
  /** Runs before a call is answered, so a test can act in the middle of it. */
  before: ((call: string) => Promise<void>) | null = null;
  private server: Server | null = null;
  private counter = 0;
  url = "";

  /** Listens on `port`, or on any free port when it is left out. */
  async start(port = 0): Promise<void> {
    this.server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk: Buffer) => {
        body += chunk.toString("utf8");
      });
      request.on("end", async () => {
        const match = /^\/twirp\/livekit\.(\w+)\/(\w+)$/u.exec(
          request.url ?? "",
        );
        const reply = (status: number, value: unknown) => {
          response.writeHead(status, { "content-type": "application/json" });
          response.end(JSON.stringify(value));
        };
        if (request.method !== "POST" || !match) {
          reply(404, { code: "bad_route", msg: "unknown route" });
          return;
        }
        const call = `${match[1]}/${match[2]}`;
        this.calls.push(call);
        try {
          await this.before?.(call);
          if (this.failing.has(call)) throw new Error("away");
          const result = this.handle(
            call,
            body ? (JSON.parse(body) as Record<string, unknown>) : {},
          );
          if (result === null) {
            reply(404, { code: "not_found", msg: "not found" });
          } else {
            reply(200, result);
          }
        } catch (error) {
          reply(500, { code: "internal", msg: String(error) });
        }
      });
    });
    await new Promise<void>((resolve) =>
      this.server!.listen(port, "127.0.0.1", resolve),
    );
    const address = this.server.address() as AddressInfo;
    this.url = `http://127.0.0.1:${address.port}`;
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()));
  }

  /** The LIVE_NODES value that points the API at this server. */
  nodesEnv(seats = 150): string {
    return JSON.stringify([
      {
        id: "flow",
        wsUrl: "wss://live.flow.test",
        apiUrl: this.url,
        apiKey: this.apiKey,
        apiSecret: this.apiSecret,
        seats,
      },
    ]);
  }

  /** Someone opens the room with the grants their token gave them. */
  connect(roomName: string, identity: string, seat: "live" | "viewer"): void {
    const room = this.rooms.get(roomName);
    if (!room) throw new Error(`No room ${roomName}`);
    const live = seat === "live";
    this.counter += 1;
    room.set(identity, {
      identity,
      metadata: "",
      joinedAt: String(this.counter),
      tracks: [],
      permission: {
        canPublish: live,
        canSubscribe: live,
        canPublishData: true,
        hidden: !live,
      },
    });
  }

  /** Someone on the call turns on their mic or camera. */
  publish(
    roomName: string,
    identity: string,
    source: FakeTrack["source"],
  ): FakeTrack {
    const participant = this.rooms.get(roomName)?.get(identity);
    if (!participant) throw new Error(`${identity} is not in ${roomName}`);
    this.counter += 1;
    const track: FakeTrack = {
      sid: `TR_${this.counter}`,
      source,
      muted: false,
    };
    participant.tracks.push(track);
    return track;
  }

  /** The room's metadata, read as JSON. */
  metadataOf(roomName: string): Record<string, unknown> {
    return JSON.parse(this.roomMetadata.get(roomName) || "{}") as Record<
      string,
      unknown
    >;
  }

  /** Egress gave up, as it does when nobody speaks soon after it starts. */
  abortStreams(): void {
    for (const egress of this.egresses.values()) {
      if (
        egress.status === "EGRESS_STARTING" ||
        egress.status === "EGRESS_ACTIVE"
      ) {
        egress.status = "EGRESS_ABORTED";
      }
    }
  }

  private handle(call: string, body: Record<string, unknown>): unknown {
    const roomName = String(body.room ?? body.name ?? body.roomName ?? "");
    switch (call) {
      case "RoomService/CreateRoom":
        if (!this.rooms.has(roomName)) {
          this.rooms.set(roomName, new Map());
          this.roomMetadata.set(roomName, String(body.metadata ?? ""));
        }
        return { name: roomName, sid: `RM_${roomName}` };
      case "RoomService/DeleteRoom":
        this.rooms.delete(roomName);
        this.roomMetadata.delete(roomName);
        return {};
      case "RoomService/ListRooms": {
        const names = (body.names as string[] | undefined) ?? [
          ...this.rooms.keys(),
        ];
        return {
          rooms: names
            .filter((name) => this.rooms.has(name))
            .map((name) => ({
              name,
              sid: `RM_${name}`,
              metadata: this.roomMetadata.get(name) ?? "",
            })),
        };
      }
      case "RoomService/UpdateRoomMetadata":
        if (!this.rooms.has(roomName)) return null;
        this.roomMetadata.set(roomName, String(body.metadata ?? ""));
        return { name: roomName, metadata: body.metadata };
      case "RoomService/MutePublishedTrack": {
        const track = this.rooms
          .get(roomName)
          ?.get(String(body.identity))
          ?.tracks.find((item) => item.sid === body.trackSid);
        if (!track) return null;
        track.muted = body.muted === true;
        return { track };
      }
      case "RoomService/ListParticipants":
        return {
          participants: [...(this.rooms.get(roomName)?.values() ?? [])],
        };
      case "RoomService/UpdateParticipant": {
        const participant = this.rooms
          .get(roomName)
          ?.get(String(body.identity));
        if (!participant) return null;
        if (typeof body.metadata === "string") {
          participant.metadata = body.metadata;
        }
        if (body.permission && typeof body.permission === "object") {
          // LiveKit replaces the whole permission, and JSON leaves out
          // fields that are false.
          participant.permission = {
            canPublish: false,
            canSubscribe: false,
            canPublishData: false,
            hidden: false,
            ...(body.permission as Partial<FakeParticipant["permission"]>),
          };
        }
        return participant;
      }
      case "RoomService/RemoveParticipant":
        if (!this.rooms.get(roomName)?.delete(String(body.identity))) {
          return null;
        }
        return {};
      case "Egress/StartRoomCompositeEgress": {
        this.counter += 1;
        const segments = (body.segmentOutputs ?? body.segments) as
          | { filenamePrefix?: string }[]
          | { filenamePrefix?: string }
          | undefined;
        const first = Array.isArray(segments) ? segments[0] : segments;
        const egress: FakeEgress = {
          egressId: `EG_flow_${this.counter}`,
          roomName,
          status: "EGRESS_STARTING",
          filenamePrefix: first?.filenamePrefix ?? "",
        };
        this.egresses.set(egress.egressId, egress);
        return egress;
      }
      case "Egress/ListEgress": {
        const items = [...this.egresses.values()].filter(
          (egress) =>
            (!body.egressId || egress.egressId === body.egressId) &&
            (!body.roomName || egress.roomName === body.roomName),
        );
        return { items };
      }
      case "Egress/StopEgress": {
        const egress = this.egresses.get(String(body.egressId));
        if (!egress) return null;
        egress.status = "EGRESS_COMPLETE";
        return egress;
      }
      default:
        return null;
    }
  }
}
