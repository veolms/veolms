import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type {
  LiveJoinResponse,
  LiveModerateRequest,
  LiveStream,
} from "@veolms/contracts";
import { Room } from "livekit-client";
import { CloudSlashIcon as CloudSlash } from "@phosphor-icons/react/CloudSlash";
import { DoorOpenIcon as DoorOpen } from "@phosphor-icons/react/DoorOpen";
import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { SpeakerSlashIcon as SpeakerSlash } from "@phosphor-icons/react/SpeakerSlash";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { VideoConferenceIcon as VideoConference } from "@phosphor-icons/react/VideoConference";
import { WifiSlashIcon as WifiSlash } from "@phosphor-icons/react/WifiSlash";

import { AccentGlow } from "../components/AccentGlow";
import { Button } from "../components/Button";
import { elevatedCardClasses } from "../components/ElevatedCard";
import {
  CenteredLoadingSpinner,
  LoadingSpinnerIcon,
} from "../components/LoadingSpinner";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import { Drawer, DrawerContent, DrawerTitle } from "../components/ui/drawer";
import { getApiError } from "../lib/api-error";
import { useBackDismiss } from "../navigation/useBackDismiss";
import { buildLoginPath } from "../routing/routeAccess";
import { ToastNotification } from "../ToastNotification";
import { useCurrentUser } from "../services/auth";
import { liveClassService, useWorkshopPublic } from "../services/workshops";
import {
  LiveControlBar,
  type LiveMenuDialog,
  type LivePanel,
} from "./LiveControlBar";
import {
  LiveLayoutDialog,
  LiveModal,
  LiveSettingsDialog,
  LiveShortcutsDialog,
} from "./LiveDialogs";
import { LiveLobby, type LiveJoinChoices } from "./LiveLobby";
import {
  LiveChatPanel,
  LiveHostPanel,
  LivePanelFrame,
  LivePeoplePanel,
  LiveSideRail,
  useLiveStatus,
} from "./LivePanels";
import { LiveReactionsOverlay } from "./LiveReactionsOverlay";
import { LiveInitials } from "./LiveTile";
import { LiveRoomController, type LiveLeaveReason } from "./liveRoomController";
import { LiveStage, type LiveLayout } from "./LiveStage";
import { loadLiveStreamPlayer, LiveStreamPlayer } from "./LiveStreamPlayer";
import { useLiveRoom } from "./useLiveRoom";

import { LIVE_WORKSHOPS_PATH as WORKSHOPS_PATH } from "./liveClassLink";
import {
  forgetOnCall,
  liveDeviceId,
  recallOnCall,
  rememberOnCall,
} from "./liveRejoinMemory";
import { FullScreenLayer } from "../components/layers/FullScreenLayer";

type Dialog =
  | { kind: "leave" }
  | { kind: "end" }
  | { kind: "remove"; userId: string; name: string }
  | { kind: LiveMenuDialog };

const LAYOUT_KEY = "veo-live-layout";

function savedLayout(): LiveLayout {
  try {
    const value = window.localStorage.getItem(LAYOUT_KEY);
    return value === "tiled" || value === "spotlight" || value === "sidebar"
      ? value
      : "auto";
  } catch {
    return "auto";
  }
}

/** "class" or "meeting": the words on the call screen follow what it is. */
function leaveWordsFor(
  noun: "class" | "meeting",
): Record<LiveLeaveReason, { title: string; note: string | null }> {
  return {
    left: { title: `You left the ${noun}`, note: null },
    ended: {
      title: `The host ended the ${noun}`,
      note:
        noun === "meeting"
          ? "Thanks for joining."
          : "Thanks for joining. The replay will be on the workshop page.",
    },
    removed: {
      title: `You were removed from the ${noun}`,
      note: "The host removed you. Ask them if you think this was a mistake.",
    },
    replaced: {
      title: "You joined from another window",
      note: `The ${noun} is open somewhere else. You can bring it back here.`,
    },
    lost: {
      title: "You lost your connection",
      note: "Check your internet connection, then rejoin.",
    },
  };
}

/** Waits until the browser is online again (at once when it is). */
function untilOnline(): Promise<void> {
  if (navigator.onLine) return Promise.resolve();
  return new Promise((resolve) =>
    window.addEventListener("online", () => resolve(), { once: true }),
  );
}

/** Pauses between automatic rejoin tries after the line drops. */
const REJOIN_WAITS_MS = [0, 1_500, 3_000, 6_000, 10_000];

/** Retries a request that failed for a passing reason (busy, network). */
async function withRetry<T>(request: () => Promise<T>): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await request();
    } catch (error) {
      const status = getApiError(error).status ?? 0;
      const passing = status === 0 || status === 429 || status >= 500;
      if (!passing || attempt >= 3) throw error;
      // 0.8 s, 1.6 s, 3.2 s, each with jitter, so a crowd spreads out.
      const wait = 800 * 2 ** attempt * (0.75 + Math.random() * 0.5);
      await new Promise((resolve) => window.setTimeout(resolve, wait));
      attempt += 1;
    }
  }
}

/**
 * A live class in our own room (prd-v2/16): the green room, the call (or
 * the class stream for people above the seat cap), and the screen after
 * it. A page of its own with no app shell, usually in a tab of its own.
 */
export function LiveClassPage() {
  const { workshopSlug, sessionId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const variant = useSidePanelVariant();
  const phone = variant === "phone";
  const currentUser = useCurrentUser();
  const user = currentUser.data;
  const workshop = useWorkshopPublic(workshopSlug);
  const workshopId = workshop.data?.id;
  // "rejoining": the line dropped mid-class and the page is bringing the
  // person back in by itself, mic and camera as they were.
  const [phase, setPhase] = useState<"lobby" | "call" | "rejoining" | "after">(
    "lobby",
  );
  const rejoinRef = useRef<{ microphone: boolean; camera: boolean } | null>(
    null,
  );
  const [controller, setController] = useState<LiveRoomController | null>(null);
  const [stream, setStream] = useState<LiveStream | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<LivePanel | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [leftReason, setLeftReason] = useState<LiveLeaveReason | null>(null);
  const [layout, setLayoutState] = useState<LiveLayout>(savedLayout);
  const [pinned, setPinned] = useState<string | null>(null);
  const controllerRef = useRef<LiveRoomController | null>(null);
  const inOwnWindow =
    typeof window !== "undefined" &&
    Boolean(window.opener) &&
    window.name.startsWith("veo-live-");

  // Signed out (or the session ran out): sign in, then come back here.
  useEffect(() => {
    if (currentUser.isSuccess && !user) {
      void navigate(buildLoginPath(location.pathname, "workshop"), {
        replace: true,
      });
    }
  }, [currentUser.isSuccess, location.pathname, navigate, user]);

  const peek = useQuery({
    queryKey: ["live", "peek", sessionId],
    queryFn: () => liveClassService.peek(workshopId!, sessionId!),
    enabled: Boolean(workshopId && sessionId && user) && phase !== "call",
    // Waiting for the host: every 8–12 s, spread so a full class does not
    // ask at the same moment. Paused while the window is in the background.
    refetchInterval: (query) =>
      (query.state.data?.state === "idle" ? 8_000 : 25_000) +
      Math.random() * 4_000,
    retry: (count, error) => {
      const status = getApiError(error).status ?? 0;
      return count < 4 && (status === 0 || status === 429 || status >= 500);
    },
  });

  // Once the class is live, warm up while the person is still in the
  // lobby: the browser opens the way to the live server and starts its
  // WebRTC engine (on a fresh browser that alone took ~2.5 s at Join).
  const warmUrl =
    phase === "lobby" && peek.data?.state === "live"
      ? peek.data.serverUrl
      : null;
  useEffect(() => {
    if (!warmUrl) return;
    const room = new Room();
    void room.prepareConnection(warmUrl).catch(() => undefined);
    try {
      new RTCPeerConnection().close();
    } catch {
      // No WebRTC here; joining says so.
    }
  }, [warmUrl]);

  // A release while people wait must not take the player before they join.
  const waiting = Boolean(peek.data);
  useEffect(() => {
    if (waiting) void loadLiveStreamPlayer().catch(() => undefined);
  }, [waiting]);

  useEffect(
    () => () => {
      controllerRef.current?.dispose();
      controllerRef.current = null;
    },
    [],
  );

  const setLayout = useCallback((next: LiveLayout) => {
    setLayoutState(next);
    try {
      window.localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      // Not saved; the layout still applies to this class.
    }
  }, []);

  const backToWorkshop = useCallback(() => {
    if (inOwnWindow) {
      window.close();
      return;
    }
    void navigate(
      workshopSlug ? `${WORKSHOPS_PATH}/${workshopSlug}` : WORKSHOPS_PATH,
    );
  }, [inOwnWindow, navigate, workshopSlug]);

  const connect = useCallback(
    async (
      choices: LiveJoinChoices,
      quiet = false,
    ): Promise<"joined" | "closed" | "failed"> => {
      if (!workshopId || !sessionId || !user) return "failed";
      const stopPreview = () => {
        choices.cameraTrack?.stop();
        choices.microphoneTrack?.stop();
      };
      setBusy(true);
      try {
        const deviceId = await liveDeviceId();
        const access: LiveJoinResponse = await withRetry(() =>
          liveClassService.join(workshopId, sessionId, {
            deviceId,
          }),
        );
        if (access.state !== "live" || !access.serverUrl || !access.token) {
          stopPreview();
          await peek.refetch();
          if (!quiet) {
            setNotice(
              access.state === "ended"
                ? "This class has ended."
                : "The class hasn't started yet.",
            );
          }
          return "closed";
        }
        controllerRef.current?.dispose();
        const next = new LiveRoomController({
          userId: user.id,
          name: user.displayName || user.username || "Me",
          role: access.role,
        });
        controllerRef.current = next;
        next.setReporter((events) =>
          liveClassService.report(workshopId, sessionId, events),
        );
        // The call shows now, while the browser connects to the live server
        // (1-2 s): people see the room at once instead of "Joining…". A
        // rejoin keeps its own screen until it is back in.
        const enter = () => {
          setStream(access.stream);
          setController(next);
          setPanel(null);
          setPinned(null);
          setPhase("call");
        };
        if (!quiet) enter();
        await next.connect(
          access.serverUrl,
          access.token,
          access.seat ?? "viewer",
          {
            microphone: choices.microphone,
            camera: choices.camera,
            tracks: [choices.cameraTrack, choices.microphoneTrack].filter(
              (track) => track !== null,
            ),
          },
        );
        if (access.seat === "viewer" && peek.data?.seat === "live") {
          setNotice(
            "The call filled up just now. You're watching the class and can ask to join.",
          );
        }
        rememberOnCall(sessionId, {
          microphone: choices.microphone,
          camera: choices.camera,
        });
        if (quiet) enter();
        return "joined";
      } catch (error) {
        // Leave pressed while the call was still connecting: they left.
        const leftOnPurpose = controllerRef.current?.leaveReason === "left";
        stopPreview();
        controllerRef.current?.dispose();
        controllerRef.current = null;
        if (leftOnPurpose) {
          forgetOnCall();
          setController(null);
          setLeftReason("left");
          setPhase("after");
          return "closed";
        }
        // Back to the lobby from the early call view.
        if (!quiet) {
          forgetOnCall();
          setController(null);
          setPhase((current) => (current === "call" ? "lobby" : current));
        }
        const apiError = getApiError(error);
        // For the server log: why this person couldn't get in.
        void liveClassService
          .report(workshopId, sessionId, [
            {
              kind: apiError.status ? "join-failed" : "connect-failed",
              detail:
                `${quiet ? "rejoin " : ""}${apiError.status ?? "network"} ${
                  error instanceof Error ? error.message : apiError.message
                }`.slice(0, 300),
            },
          ])
          .catch(() => undefined);
        if (!quiet) {
          setNotice(
            apiError.status
              ? apiError.message
              : "Couldn't connect to the class. Check your connection and try again.",
          );
        }
        // Refused (removed, no access): trying again won't help.
        return apiError.status &&
          apiError.status < 500 &&
          apiError.status !== 429
          ? "closed"
          : "failed";
      } finally {
        setBusy(false);
      }
    },
    [peek, sessionId, user, workshopId],
  );

  const join = useCallback(
    async (choices: LiveJoinChoices): Promise<boolean> =>
      (await connect(choices)) === "joined",
    [connect],
  );

  // The rejoin below keeps running while the page re-renders.
  const connectRef = useRef(connect);
  const refetchPeekRef = useRef(peek.refetch);
  useEffect(() => {
    connectRef.current = connect;
    refetchPeekRef.current = peek.refetch;
  });

  // This tab was on the call a moment ago (the page reloaded, e.g. after
  // allowing the camera in the browser's site settings): back in at once,
  // mic and camera as they were, instead of the lobby.
  const recalled = useRef(false);
  useEffect(() => {
    if (recalled.current || !sessionId || !workshopId || !user) return;
    recalled.current = true;
    const wants = recallOnCall(sessionId);
    if (!wants) return;
    rejoinRef.current = wants;
    setPhase("rejoining");
  }, [sessionId, user, workshopId]);

  // While on the call, keep what to come back with if the page reloads
  // (saved first when the connection is made, see connect). Leaving the
  // page inside the app forgets it: coming back shows the lobby.
  useEffect(() => {
    if (phase !== "call" || !controller || !sessionId) return;
    const save = () => {
      if (controller.connection === "connected") {
        rememberOnCall(sessionId, controller.wants);
      }
    };
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      forgetOnCall();
    };
  }, [controller, phase, sessionId]);

  // The line dropped for good mid-class: come back in by itself, as Meet
  // does, waiting for the network when it is gone. Only after every try
  // fails does the page show "You lost your connection".
  useEffect(() => {
    if (phase !== "rejoining") return;
    let cancelled = false;
    void (async () => {
      const wants = rejoinRef.current ?? { microphone: false, camera: false };
      for (const wait of REJOIN_WAITS_MS) {
        await new Promise((resolve) => window.setTimeout(resolve, wait));
        await untilOnline();
        if (cancelled) return;
        const result = await connectRef.current(
          { ...wants, cameraTrack: null, microphoneTrack: null },
          true,
        );
        if (cancelled || result === "joined") return;
        if (result === "closed") break;
      }
      if (cancelled) return;
      forgetOnCall();
      setLeftReason("lost");
      setPhase("after");
      void refetchPeekRef.current();
    })();
    return () => {
      cancelled = true;
    };
  }, [phase]);

  // Start class opens the room and goes straight in, as in Meet.
  const start = useCallback(
    async (choices: LiveJoinChoices): Promise<boolean> => {
      if (!workshopId || !sessionId) return false;
      setBusy(true);
      try {
        await withRetry(() => liveClassService.start(workshopId, sessionId));
      } catch (error) {
        choices.cameraTrack?.stop();
        choices.microphoneTrack?.stop();
        setBusy(false);
        setNotice(getApiError(error).message || "Couldn't start the class.");
        return false;
      }
      return await join(choices);
    },
    [join, sessionId, workshopId],
  );

  const closeDialog = useCallback(() => setDialog(null), []);

  // Back (a phone's button or swipe, or the browser's) never walks out of a
  // call. An open panel or menu closes first, as each holds its own history
  // entry; then a dialog; and with nothing open it asks before leaving.
  useBackDismiss({
    open: phase === "call",
    // `false`: Back never closes the call itself.
    onDismiss: () => {
      setDialog((current) => (current ? null : { kind: "leave" }));
      return false;
    },
  });

  if (!sessionId || !workshopSlug) return null;

  const title = peek.data?.title ?? workshop.data?.title ?? "Class";
  // A refused check has no data; the workshop's page still says which it is.
  const meeting = peek.data?.meeting ?? workshop.data?.kind === "meeting";
  const noun = meeting ? "meeting" : "class";
  // Meet's word: the class has a tab of its own, and Leave closes it.
  const backLabel = inOwnWindow
    ? "Leave"
    : `Back to the ${meeting ? "meeting" : "workshop"}`;
  let body: ReactNode;
  // A failed check never covers a running call, nor what is already shown
  // when it only failed to get through (network, busy server).
  const failed =
    phase === "call" && controller
      ? undefined
      : [workshop, peek].find((query) => {
          if (!query.isError) return false;
          if (!query.data) return true;
          const status = getApiError(query.error).status ?? 0;
          const passing = status === 0 || status === 429 || status >= 500;
          return phase !== "rejoining" && !passing;
        });
  if (failed) {
    const error = getApiError(failed.error);
    const reason =
      error.status === 403
        ? {
            icon: <DoorOpen size={26} weight="duotone" />,
            title: "You can't join this class",
            note:
              error.message ||
              "Register for the workshop first, then come back.",
          }
        : error.status === 404
          ? {
              icon: <VideoConference size={26} weight="duotone" />,
              title: "This class wasn't found",
              note: "It may have been moved, or the link is mistyped.",
            }
          : error.code === "WORKSHOP_SESSION_ENDED"
            ? {
                icon: <VideoConference size={26} weight="duotone" />,
                title: `This ${noun} has ended`,
                note: meeting
                  ? "The host ended it for everyone."
                  : "The replay will be on the workshop page once it's ready.",
              }
            : error.status === 409
              ? {
                  icon: <VideoConference size={26} weight="duotone" />,
                  title: `This ${noun} isn't open`,
                  note: error.message,
                }
              : {
                  icon: <WifiSlash size={26} weight="duotone" />,
                  title: "Couldn't open the class",
                  note: "Check your connection, then try again.",
                };
    body = (
      <StateScreen icon={reason.icon} title={reason.title} note={reason.note}>
        {error.status && error.status < 500 ? null : (
          <Button
            onClick={() => {
              void workshop.refetch();
              void peek.refetch();
            }}
          >
            Try again
          </Button>
        )}
        <Button variant="quiet" onClick={backToWorkshop}>
          {backLabel}
        </Button>
      </StateScreen>
    );
  } else if (phase === "call" && controller) {
    body = (
      <LiveCall
        controller={controller}
        workshopId={workshopId!}
        sessionId={sessionId}
        title={title}
        meeting={meeting}
        stream={stream}
        phone={phone}
        variant={variant}
        panel={panel}
        setPanel={setPanel}
        layout={layout}
        pinned={pinned}
        setPinned={setPinned}
        setNotice={setNotice}
        setDialog={setDialog}
        onGone={(reason) => {
          setDialog(null);
          if (reason === "lost") {
            rejoinRef.current = { ...controller.wants };
            setPhase("rejoining");
            return;
          }
          forgetOnCall();
          setLeftReason(reason);
          setPhase("after");
          void peek.refetch();
        }}
        onRejoinLive={() =>
          void join({
            microphone: false,
            camera: false,
            cameraTrack: null,
            microphoneTrack: null,
          })
        }
      />
    );
  } else if (phase === "rejoining") {
    body = (
      <StateScreen
        icon={<LoadingSpinnerIcon size={24} />}
        title="Rejoining the class…"
        note="You'll be back in as soon as the connection is ready."
      >
        <Button
          variant="quiet"
          onClick={() => {
            forgetOnCall();
            setLeftReason("lost");
            setPhase("after");
          }}
        >
          Stop
        </Button>
      </StateScreen>
    );
  } else if (!peek.data || !user) {
    body = (
      <div className="relative isolate h-full overflow-hidden">
        <AccentGlow />
        <CenteredLoadingSpinner
          className="min-h-full"
          label="Opening the class"
        />
      </div>
    );
  } else if (
    phase === "after" ||
    (peek.data.state === "ended" &&
      // A meeting can be opened again until its time is up.
      !(peek.data.meeting && Date.parse(peek.data.endsAt) > Date.now()))
  ) {
    const ended = peek.data.state === "ended";
    // Just left a class that ended: the replay is still being made, so
    // only someone opening the class later gets the player.
    const replay = ended && !leftReason ? peek.data.stream : null;
    const words =
      leftReason && !(ended && leftReason === "left")
        ? leaveWordsFor(noun)[leftReason]
        : ended
          ? {
              title: peek.data.meeting
                ? "This meeting has ended"
                : "This class has ended",
              note: peek.data.stream
                ? "Watch the replay below."
                : "The replay will be on the workshop page once it's ready.",
            }
          : leaveWordsFor(noun).left;
    const canRejoin =
      !ended && leftReason !== "removed" && leftReason !== "ended";
    body = (
      <StateScreen
        title={words.title}
        note={words.note}
        wide={Boolean(replay)}
        media={
          replay ? (
            <div className="aspect-video w-full overflow-hidden rounded-xl bg-black">
              <LiveStreamPlayer
                stream={replay}
                live={false}
                refreshToken={() =>
                  liveClassService.streamToken(workshopId!, sessionId)
                }
                onReport={(kind, detail, ms) =>
                  void liveClassService
                    .report(workshopId!, sessionId, [{ kind, detail, ms }])
                    .catch(() => undefined)
                }
              />
            </div>
          ) : null
        }
      >
        {canRejoin ? (
          <Button
            variant={leftReason === "left" ? "quiet" : "primary"}
            onClick={() => {
              setLeftReason(null);
              setPhase("lobby");
            }}
          >
            {leftReason === "replaced" ? "Use here" : "Rejoin"}
          </Button>
        ) : null}
        <Button
          variant={canRejoin && leftReason !== "left" ? "quiet" : "primary"}
          onClick={backToWorkshop}
        >
          {backLabel}
        </Button>
      </StateScreen>
    );
  } else {
    body = (
      <LiveLobby
        key={peek.data.state}
        peek={peek.data}
        name={user.displayName || user.username || "You"}
        colourKey={user.id}
        avatar={user.avatarDataUrl ?? null}
        avatarSrcSet={user.avatarSrcSet}
        phone={phone}
        busy={busy}
        onJoin={join}
        onStart={start}
        onBack={backToWorkshop}
        backLabel={backLabel}
      />
    );
  }

  const live = controllerRef.current;
  return (
    <FullScreenLayer
      layout="scroll"
      // The page's own header and control bar clear the status bar and the
      // home indicator (max of their own padding and the inset).
      insets="sides"
      className="bg-(--canvas)"
      // No reload for a missing file while on the call (chunk-reload.ts).
      data-live-class={
        phase === "call" || phase === "rejoining" ? "" : undefined
      }
    >
      {body}
      <ToastNotification message={notice} onDismiss={() => setNotice(null)} />
      {dialog?.kind === "leave" &&
      live &&
      !(live.isHost && live.seat === "live") ? (
        <LiveModal
          title={`Leave the ${noun}?`}
          description={`You can join again while the ${noun} is on.`}
          onClose={closeDialog}
          actions={
            <>
              <Button variant="quiet" onClick={closeDialog}>
                Stay
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setDialog(null);
                  void live.leave();
                }}
              >
                Leave
              </Button>
            </>
          }
        />
      ) : null}
      {dialog?.kind === "leave" &&
      live &&
      live.isHost &&
      live.seat === "live" ? (
        <LiveModal
          title={`Leave the ${noun}?`}
          description={`You can leave and let the ${noun} go on, or end it for everyone.`}
          onClose={closeDialog}
          actions={
            <>
              <Button variant="quiet" onClick={closeDialog}>
                Cancel
              </Button>
              <Button
                variant="quiet"
                onClick={() => {
                  setDialog(null);
                  void live.leave();
                }}
              >
                Just leave
              </Button>
              <Button
                variant="danger"
                onClick={() => setDialog({ kind: "end" })}
              >
                End {noun} for all
              </Button>
            </>
          }
        />
      ) : null}
      {dialog?.kind === "end" && workshopId ? (
        <LiveModal
          title={`End the ${noun} for everyone?`}
          description={
            meeting
              ? "Everyone leaves the call."
              : "Everyone leaves the call and the class stream stops. The replay stays on the workshop page."
          }
          onClose={closeDialog}
          actions={
            <>
              <Button variant="quiet" onClick={closeDialog}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setDialog(null);
                  liveClassService
                    .end(workshopId, sessionId)
                    .catch(() =>
                      setNotice(`Couldn't end the ${noun}. Try again.`),
                    );
                }}
              >
                End {noun} for all
              </Button>
            </>
          }
        />
      ) : null}
      {dialog?.kind === "remove" && workshopId ? (
        <LiveModal
          title={`Remove ${dialog.name}?`}
          description={
            meeting
              ? "They leave the meeting at once. They can join again with the link."
              : "They leave the class at once. They can join again from the workshop page."
          }
          onClose={closeDialog}
          actions={
            <>
              <Button variant="quiet" onClick={closeDialog}>
                Cancel
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  const target = dialog;
                  setDialog(null);
                  liveClassService
                    .remove(workshopId, sessionId, target.userId)
                    .then(() => setNotice(`${target.name} was removed.`))
                    .catch(() => setNotice("Couldn't remove them. Try again."));
                }}
              >
                Remove
              </Button>
            </>
          }
        />
      ) : null}
      {dialog?.kind === "settings" && live ? (
        <LiveSettingsDialog controller={live} onClose={closeDialog} />
      ) : null}
      {dialog?.kind === "layout" ? (
        <LiveLayoutDialog
          layout={layout}
          onLayout={setLayout}
          onClose={closeDialog}
        />
      ) : null}
      {dialog?.kind === "shortcuts" ? (
        <LiveShortcutsDialog onClose={closeDialog} />
      ) : null}
    </FullScreenLayer>
  );
}

/** A screen of its own (errors, after the call): the profile card's glow. */
function StateScreen({
  icon,
  title,
  note,
  media,
  wide = false,
  children,
}: {
  icon?: ReactNode;
  title: string;
  note?: string | null;
  media?: ReactNode;
  wide?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-h-full items-center justify-center p-4 text-(--text) sm:p-8">
      <div
        className={`${elevatedCardClasses} relative isolate flex w-full flex-col items-center gap-4 overflow-hidden px-6 py-10 text-center ${wide ? "max-w-3xl" : "max-w-lg"}`}
      >
        <AccentGlow />
        {icon ? (
          <span className="flex size-12 items-center justify-center rounded-2xl bg-(--accent)/15 text-(--accent-ink,var(--accent)) ring-1 ring-(--accent)/25">
            {icon}
          </span>
        ) : null}
        <div className="grid gap-1.5">
          <h1 className="m-0 text-2xl font-normal">{title}</h1>
          {note ? (
            <p className="m-0 max-w-md text-sm text-(--muted)">{note}</p>
          ) : null}
        </div>
        {media}
        {children ? (
          <div className="mt-1 flex flex-wrap justify-center gap-3">
            {children}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A banner across the top of the call (reconnecting, offline, sound). */
function CallBanner({
  tone,
  onClick,
  children,
}: {
  tone: "warning" | "info";
  onClick?: () => void;
  children: ReactNode;
}) {
  const className = `flex shrink-0 items-center justify-center gap-2 px-3 py-2 text-[13px] font-semibold ${
    tone === "warning"
      ? "bg-amber-400 text-[#202124]"
      : "bg-white text-[#202124]"
  }`;
  return onClick ? (
    <button
      type="button"
      onClick={onClick}
      className={`${className} cursor-pointer`}
    >
      {children}
    </button>
  ) : (
    <div role="status" className={className}>
      {children}
    </div>
  );
}

/** The call itself: the stage (or the class stream), the bar, a side panel. */
/**
 * The newest chat message while chat is closed, as Meet shows it beside
 * the chat button: who, the first line, and how many more are waiting.
 * Clicking it opens chat.
 */
function ChatPreview({
  controller,
  phone,
  onOpen,
}: {
  controller: LiveRoomController;
  phone: boolean;
  onOpen: () => void;
}) {
  const message = controller.chatPreview;
  if (!message) return null;
  const more = controller.unreadChat - 1;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`New message from ${message.name}: ${message.text}. Open chat`}
      className={`absolute z-30 flex w-[min(20rem,calc(100%-2rem))] cursor-pointer items-start gap-3 rounded-2xl bg-(--surface) p-3 text-left shadow-[0_18px_48px_rgb(0_0_0/0.35)] ring-1 ring-(--border) transition-transform hover:-translate-y-0.5 ${phone ? "inset-x-0 top-2 mx-auto" : "right-2 bottom-3"}`}
    >
      <LiveInitials
        name={message.name}
        colourKey={message.userId}
        src={controller.avatarOf(message.userId)}
        pixels={40}
        className="size-9 text-[13px]"
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="truncate text-[13px] font-semibold">
            {message.name}
          </span>
          {more > 0 ? (
            <span className="shrink-0 text-[12px] text-(--muted)">
              +{more} more
            </span>
          ) : null}
        </span>
        <span className="mt-0.5 line-clamp-2 text-sm leading-snug break-words text-(--text)">
          {message.text}
        </span>
      </span>
    </button>
  );
}

/**
 * A host asked this person to turn their mic or camera on: Meet's card,
 * since nobody can switch someone else's device on for them.
 */
function TurnOnPrompt({
  what,
  by,
  onAccept,
  onDismiss,
}: {
  what: "microphone" | "camera";
  by: string;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-label={`${by} asks you to turn on your ${what}`}
      className="absolute inset-x-0 bottom-4 z-30 mx-auto flex w-[min(26rem,calc(100%-2rem))] items-center gap-3 rounded-2xl bg-(--surface) p-3 pl-4 shadow-[0_18px_48px_rgb(0_0_0/0.35)] ring-1 ring-(--border)"
    >
      <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-(--accent)/15 text-(--accent-ink,var(--accent))">
        {what === "microphone" ? (
          <Microphone size={20} weight="fill" />
        ) : (
          <VideoCamera size={20} weight="fill" />
        )}
      </span>
      <p className="m-0 min-w-0 flex-1 text-sm leading-snug">
        <span className="font-semibold">{by}</span> asks you to turn on your{" "}
        {what}
      </p>
      <Button
        variant="quiet"
        className="h-9 rounded-full px-3"
        onClick={onDismiss}
      >
        Not now
      </Button>
      <Button className="h-9 rounded-full px-4" onClick={onAccept}>
        Turn on
      </Button>
    </div>
  );
}

function LiveCall({
  controller,
  workshopId,
  sessionId,
  title,
  meeting,
  stream,
  phone,
  variant,
  panel,
  setPanel,
  layout,
  pinned,
  setPinned,
  setNotice,
  setDialog,
  onGone,
  onRejoinLive,
}: {
  controller: LiveRoomController;
  workshopId: string;
  sessionId: string;
  title: string;
  meeting: boolean;
  stream: LiveStream | null;
  phone: boolean;
  variant: "desktop" | "tablet" | "phone";
  panel: LivePanel | null;
  setPanel: (panel: LivePanel | null) => void;
  layout: LiveLayout;
  pinned: string | null;
  setPinned: (identity: string | null) => void;
  setNotice: (message: string) => void;
  setDialog: (dialog: Dialog) => void;
  onGone: (reason: LiveLeaveReason) => void;
  onRejoinLive: () => void;
}) {
  useLiveRoom(controller);
  const onCall = controller.seat === "live";

  // Messages for a toast (hand raised, request to join, errors).
  const message = controller.notice;
  useEffect(() => {
    if (message) {
      const taken = controller.takeNotice();
      if (taken) setNotice(taken);
    }
  }, [controller, message, setNotice]);

  const gone =
    controller.connection === "disconnected" && controller.hasConnected
      ? controller.leaveReason
      : null;
  useEffect(() => {
    if (gone) onGone(gone);
  }, [gone, onGone]);

  // A pinned person who left is unpinned.
  const pinnedGone =
    pinned !== null &&
    pinned !== controller.room.localParticipant.identity &&
    !controller.remotes.some((participant) => participant.identity === pinned);
  useEffect(() => {
    if (pinnedGone) setPinned(null);
  }, [pinnedGone, setPinned]);

  const togglePanel = useCallback(
    (next: LivePanel) => setPanel(panel === next ? null : next),
    [panel, setPanel],
  );

  // Meet's shortcuts: Ctrl/⌘+D mic, Ctrl/⌘+E camera, Ctrl+Alt+H/C/P.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;
      const key = event.key.toLowerCase();
      const typing =
        event.target instanceof HTMLElement &&
        (event.target.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(event.target.tagName));
      if (!event.altKey && key === "d" && onCall) {
        event.preventDefault();
        void controller.toggleMicrophone();
      } else if (!event.altKey && key === "e" && onCall) {
        event.preventDefault();
        void controller.toggleCamera();
      } else if (event.altKey && !typing && key === "h") {
        event.preventDefault();
        void controller.setHand(!controller.handRaised);
      } else if (event.altKey && !typing && key === "c") {
        event.preventDefault();
        togglePanel("chat");
      } else if (
        event.altKey &&
        !typing &&
        key === "p" &&
        (onCall || controller.isHost)
      ) {
        event.preventDefault();
        togglePanel("people");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [controller, onCall, togglePanel]);

  // The tab title shows the class, and a dot when chat is waiting.
  useEffect(() => {
    const unread = controller.unreadChat > 0 ? "● " : "";
    document.title = `${unread}${title} · ${meeting ? "Meeting" : "Live class"}`;
  }, [controller.unreadChat, meeting, title]);

  const sendToWatching = (userId: string, name: string) => {
    liveClassService
      .setSeat(workshopId, sessionId, userId, "viewer")
      .then(() => setNotice(`${name} now watches the class stream.`))
      .catch(() => setNotice(`Couldn't move ${name}. They may have left.`));
  };
  const remove = (userId: string, name: string) =>
    setDialog({ kind: "remove", userId, name });
  // Admit leaves the waiting list at once; it comes back if the server
  // says no.
  const admit = (userId: string, name: string) => {
    const request = controller.takeAsk(userId);
    liveClassService
      .setSeat(workshopId, sessionId, userId, "live")
      .then(() => {
        void controller.answerAsk(userId, true);
        setNotice(`${name} joined the call.`);
      })
      .catch(() => {
        if (request) controller.restoreAsk(request);
        setNotice(`Couldn't let ${name} in. They may have left.`);
      });
  };
  const status = useLiveStatus(workshopId, sessionId, controller.isHost);
  // Host: turn off someone's mic or camera (or every learner's). LiveKit
  // shows it on every screen as soon as it happens; the person is told who.
  const moderate = (
    action: LiveModerateRequest["action"],
    target?: { userId: string; name: string },
  ) => {
    if (action === "block-mic" || action === "allow-mic") {
      if (!target) return;
      const block = action === "block-mic";
      liveClassService
        .moderate(workshopId, sessionId, { action, userId: target.userId })
        .then(() =>
          setNotice(
            block
              ? `${target.name} can't use their microphone for the rest of this meeting.`
              : `${target.name} can use their microphone again.`,
          ),
        )
        .catch(() =>
          setNotice(`Couldn't do that. ${target.name} may have left.`),
        );
      return;
    }
    const what = action === "mute" ? "microphone" : "camera";
    liveClassService
      .moderate(workshopId, sessionId, {
        action,
        ...(target ? { userId: target.userId } : {}),
      })
      .then(({ affected }) => {
        void controller.announceHostMuted(what, target?.userId);
        setNotice(
          target
            ? action === "mute"
              ? `Muted ${target.name}`
              : `Turned off ${target.name}'s camera`
            : affected === 0
              ? action === "mute"
                ? "Everyone is already muted"
                : "No learner has a camera on"
              : action === "mute"
                ? `Muted ${affected} ${affected === 1 ? "person" : "people"}`
                : `Turned off ${affected} ${affected === 1 ? "camera" : "cameras"}`,
        );
      })
      .catch(() =>
        setNotice(
          target
            ? `Couldn't do that. ${target.name} may have left.`
            : "Couldn't do that. Try again.",
        ),
      );
  };
  const askToTurnOn = (what: "microphone" | "camera", userId?: string) =>
    void controller.askToTurnOn(what, userId);
  const askToJoin = async () => {
    if (controller.myAsk === "asking") {
      await controller.cancelAsk();
      setNotice("Request cancelled.");
      return;
    }
    // A seat may have freed up: then join the call straight away.
    const peek = await liveClassService
      .peek(workshopId, sessionId)
      .catch(() => null);
    if (peek?.seat === "live") {
      await controller.leave();
      onRejoinLive();
      return;
    }
    if (controller.myAsk === "denied") {
      setNotice("The host didn't let you in this time. You can keep watching.");
      return;
    }
    await controller.askToJoin();
    setNotice("Asked to join. You'll join the call when the host lets you in.");
  };
  // Everyone is asked first: a stray click shouldn't drop them out.
  const leave = () => setDialog({ kind: "leave" });

  const panelBody =
    panel === "people" ? (
      <LivePeoplePanel
        controller={controller}
        watching={status.data?.viewers ?? null}
        pinned={pinned}
        onPin={setPinned}
        onSendToWatching={sendToWatching}
        onRemove={remove}
        onAdmit={admit}
        onDeny={(userId) => void controller.answerAsk(userId, false)}
        onModerate={moderate}
        onAskToTurnOn={askToTurnOn}
      />
    ) : panel === "chat" ? (
      <LiveChatPanel controller={controller} />
    ) : panel === "host" ? (
      <LiveHostPanel
        controller={controller}
        workshopId={workshopId}
        sessionId={sessionId}
        meeting={meeting}
        onEndForAll={() => setDialog({ kind: "end" })}
        onAdmit={admit}
        setNotice={setNotice}
      />
    ) : null;

  return (
    // Below the status bar: the banners, the phone header and the stage.
    <div className="flex h-dvh flex-col bg-(--canvas) pt-(--app-inset-top) text-(--text)">
      {controller.offline ? (
        <CallBanner tone="warning">
          <CloudSlash size={16} weight="bold" />
          You&apos;re offline. The class comes back when your connection does.
        </CallBanner>
      ) : controller.connection === "reconnecting" ? (
        <CallBanner tone="warning">
          <LoadingSpinnerIcon size={14} className="text-[#202124]" />
          Reconnecting…
        </CallBanner>
      ) : null}
      {controller.audioBlocked && onCall ? (
        <CallBanner tone="info" onClick={() => void controller.startAudio()}>
          <SpeakerSlash size={16} weight="bold" />
          {phone
            ? "Tap to turn on sound"
            : "Your browser paused the sound. Click here to hear the class."}
        </CallBanner>
      ) : null}
      {phone ? (
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 pt-[max(0px,calc(10px-var(--app-inset-top)))] pb-1 text-(--text)">
          <p className="m-0 truncate text-[15px] font-medium">{title}</p>
        </div>
      ) : null}
      <div className="relative flex min-h-0 flex-1 gap-4 px-4 pt-4 pb-2">
        <div className="relative min-h-0 min-w-0 flex-1">
          {onCall ? (
            <LiveStage
              controller={controller}
              phone={phone}
              layout={layout}
              pinned={pinned}
              onPin={setPinned}
              onSendToWatching={sendToWatching}
              onRemove={remove}
              onModerate={moderate}
            />
          ) : stream ? (
            <LiveStreamPlayer
              stream={stream}
              live
              run={controller.streamRun}
              refreshToken={() =>
                liveClassService.streamToken(workshopId, sessionId)
              }
              onReport={(kind, detail, ms) =>
                controller.report(kind, detail, ms)
              }
            />
          ) : (
            <div className="flex size-full items-center justify-center text-sm text-(--muted)">
              The class stream isn&apos;t available right now.
            </div>
          )}
          <LiveReactionsOverlay controller={controller} />
          {controller.chatPreview && panel !== "chat" ? (
            <ChatPreview
              controller={controller}
              phone={phone}
              onOpen={() => {
                controller.dismissChatPreview();
                setPanel("chat");
              }}
            />
          ) : null}
          {controller.prompt ? (
            <TurnOnPrompt
              what={controller.prompt.what}
              by={controller.prompt.by}
              onAccept={() =>
                void (controller.prompt?.what === "camera"
                  ? controller.toggleCamera()
                  : controller.toggleMicrophone())
              }
              onDismiss={() => controller.dismissPrompt()}
            />
          ) : null}
        </div>
        {panel && panelBody && variant === "desktop" ? (
          <LiveSideRail onClose={() => setPanel(null)}>
            <LivePanelFrame
              controller={controller}
              panel={panel}
              onPanel={setPanel}
              onClose={() => setPanel(null)}
            >
              {panelBody}
            </LivePanelFrame>
          </LiveSideRail>
        ) : null}
        {panel && panelBody && variant === "tablet" ? (
          <aside className="absolute inset-y-4 right-4 z-30 w-90 overflow-hidden rounded-2xl shadow-[0_18px_48px_rgb(0_0_0/0.45)] ring-1 ring-(--border)">
            <LivePanelFrame
              controller={controller}
              panel={panel}
              onPanel={setPanel}
              onClose={() => setPanel(null)}
            >
              {panelBody}
            </LivePanelFrame>
          </aside>
        ) : null}
      </div>
      {phone ? (
        <Drawer
          open={Boolean(panel)}
          onOpenChange={(open) => {
            if (!open) setPanel(null);
          }}
          swipeDirection="down"
          showSwipeHandle
        >
          <DrawerContent className="h-[85dvh] rounded-t-[22px]">
            <DrawerTitle className="sr-only">{panel ?? "Panel"}</DrawerTitle>
            {panel && panelBody ? (
              <LivePanelFrame
                controller={controller}
                panel={panel}
                onPanel={setPanel}
                onClose={() => setPanel(null)}
              >
                {panelBody}
              </LivePanelFrame>
            ) : null}
          </DrawerContent>
        </Drawer>
      ) : null}
      <LiveControlBar
        controller={controller}
        title={title}
        phone={phone}
        panel={panel}
        onPanel={togglePanel}
        onLeave={leave}
        onAskToJoin={() => void askToJoin()}
        onMenuDialog={(kind) => setDialog({ kind })}
      />
    </div>
  );
}
