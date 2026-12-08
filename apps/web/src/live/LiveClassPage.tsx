import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useNavigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import type { LiveStream } from "@veolms/contracts";
import { SpeakerSlashIcon as SpeakerSlash } from "@phosphor-icons/react/SpeakerSlash";

import { Button } from "../components/Button";
import {
  CenteredLoadingSpinner,
  LoadingSpinnerIcon,
} from "../components/LoadingSpinner";
import { useSidePanelVariant } from "../components/useSidePanelVariant";
import { Drawer, DrawerContent, DrawerTitle } from "../components/ui/drawer";
import { getApiError } from "../lib/api-error";
import { ToastNotification } from "../ToastNotification";
import { useCurrentUser } from "../services/auth";
import { liveClassService, useWorkshopPublic } from "../services/workshops";
import { surfaceClass } from "../workshops/workshopHelpers";
import { WORKSHOPS_PATH } from "../workshops/WorkshopsPage";
import { LiveControlBar, type LivePanel } from "./LiveControlBar";
import { LiveLobby, type LiveJoinChoices } from "./LiveLobby";
import {
  LiveChatPanel,
  LiveHostPanel,
  LivePanelFrame,
  LivePeoplePanel,
} from "./LivePanels";
import { LiveRoomController, type LiveLeaveReason } from "./liveRoomController";
import { LiveStage } from "./LiveStage";
import { LiveStreamPlayer } from "./LiveStreamPlayer";
import { useLiveRoom } from "./useLiveRoom";

/** The class page: /workshops/:workshopSlug/live/:sessionId */
export function liveClassPath(workshopSlug: string, sessionId: string): string {
  return `${WORKSHOPS_PATH}/${workshopSlug}/live/${sessionId}`;
}

type Dialog =
  | { kind: "leave" }
  | { kind: "end" }
  | { kind: "remove"; userId: string; name: string };

function LiveDialog({
  title,
  message,
  onClose,
  children,
}: {
  title: string;
  message: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div
      className="delete-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-dialog-title"
      onClick={onClose}
    >
      <div
        className="delete-modal-card"
        onClick={(event) => event.stopPropagation()}
      >
        <h3
          id="live-dialog-title"
          className="m-0 mb-1.5 text-[1.1rem] font-bold text-(--text)"
        >
          {title}
        </h3>
        <p className="m-0 mb-5 text-[0.86rem] leading-normal text-(--muted)">
          {message}
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  );
}

const leaveWords: Record<LiveLeaveReason, string> = {
  left: "You left the class",
  ended: "The host ended the class",
  removed: "You were removed from the class",
  replaced: "You joined from another device",
  lost: "You lost your connection to the class",
};

/**
 * A live class in our own room (prd-v2/02, /15): the pre-join screen, the
 * call (or the class stream for people above the seat cap), and the screen
 * after it. Covers the whole window like a call app; the shell stays
 * mounted behind it.
 */
export function LiveClassPage() {
  const { workshopSlug, sessionId } = useParams();
  const navigate = useNavigate();
  const variant = useSidePanelVariant();
  const phone = variant === "phone";
  const { data: user } = useCurrentUser();
  const workshop = useWorkshopPublic(workshopSlug);
  const workshopId = workshop.data?.id;
  const [phase, setPhase] = useState<"lobby" | "call" | "after">("lobby");
  const [controller, setController] = useState<LiveRoomController | null>(null);
  const [stream, setStream] = useState<LiveStream | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [panel, setPanel] = useState<LivePanel | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [leftReason, setLeftReason] = useState<LiveLeaveReason | null>(null);
  const controllerRef = useRef<LiveRoomController | null>(null);

  const peek = useQuery({
    queryKey: ["live", "peek", sessionId],
    queryFn: () => liveClassService.peek(workshopId!, sessionId!),
    enabled: Boolean(workshopId && sessionId) && phase !== "call",
    refetchInterval: (query) =>
      query.state.data?.state === "idle" ? 10_000 : 30_000,
  });

  useEffect(
    () => () => {
      controllerRef.current?.dispose();
      controllerRef.current = null;
    },
    [],
  );

  const backToClassPage = useCallback(() => {
    void navigate(
      workshopSlug ? `${WORKSHOPS_PATH}/${workshopSlug}` : WORKSHOPS_PATH,
    );
  }, [navigate, workshopSlug]);

  const join = useCallback(
    async (choices: LiveJoinChoices) => {
      if (!workshopId || !sessionId || !user) return;
      setBusy(true);
      try {
        const access = await liveClassService.join(workshopId, sessionId);
        if (access.state !== "live" || !access.serverUrl || !access.token) {
          choices.cameraTrack?.stop();
          await peek.refetch();
          setNotice(
            access.state === "ended"
              ? "This class has ended."
              : "The class hasn't started yet.",
          );
          return;
        }
        controllerRef.current?.dispose();
        const next = new LiveRoomController({
          userId: user.id,
          name: user.displayName || user.username || "Me",
          role: access.role,
        });
        controllerRef.current = next;
        await next.connect(
          access.serverUrl,
          access.token,
          access.seat ?? "viewer",
          {
            microphone: choices.microphone,
            camera: choices.camera,
            tracks: choices.cameraTrack ? [choices.cameraTrack] : [],
          },
        );
        if (access.seat === "viewer" && peek.data?.seat === "live") {
          setNotice(
            "The call filled up just now. You're watching the class and can ask to join.",
          );
        }
        setStream(access.stream);
        setController(next);
        setPanel(null);
        setPhase("call");
      } catch (error) {
        choices.cameraTrack?.stop();
        setNotice(
          getApiError(error).message ||
            "Couldn't join the class. Check your connection and try again.",
        );
      } finally {
        setBusy(false);
      }
    },
    [peek, sessionId, user, workshopId],
  );

  const start = useCallback(async () => {
    if (!workshopId || !sessionId) return;
    setBusy(true);
    try {
      await liveClassService.start(workshopId, sessionId);
      await peek.refetch();
    } catch (error) {
      setNotice(getApiError(error).message || "Couldn't start the class.");
    } finally {
      setBusy(false);
    }
  }, [peek, sessionId, workshopId]);

  if (!sessionId || !workshopSlug) return null;

  let body: ReactNode;
  if (workshop.isError || peek.isError) {
    const error = getApiError(workshop.error ?? peek.error);
    body = (
      <Centered>
        <h1 className="m-0 text-xl font-semibold">
          {error.status === 403
            ? "You don't have access to this class"
            : error.status === 404
              ? "This class wasn't found"
              : "Couldn't open the class"}
        </h1>
        <p className="m-0 text-sm text-(--muted)">{error.message}</p>
        <Button variant="quiet" onClick={backToClassPage}>
          Back to class page
        </Button>
      </Centered>
    );
  } else if (phase === "call" && controller) {
    body = (
      <LiveCall
        controller={controller}
        workshopId={workshopId!}
        sessionId={sessionId}
        title={peek.data?.title ?? workshop.data?.title ?? "Class"}
        stream={stream}
        phone={phone}
        variant={variant}
        panel={panel}
        setPanel={setPanel}
        setNotice={setNotice}
        setDialog={setDialog}
        onGone={(reason) => {
          setLeftReason(reason);
          setPhase("after");
          void peek.refetch();
        }}
        onRejoinLive={() =>
          void join({ microphone: false, camera: false, cameraTrack: null })
        }
      />
    );
  } else if (!peek.data || !user) {
    body = (
      <CenteredLoadingSpinner
        className="min-h-full"
        label="Opening the class"
      />
    );
  } else if (phase === "after" || peek.data.state === "ended") {
    const ended = peek.data.state === "ended";
    body = (
      <Centered wide={Boolean(ended && peek.data.stream)}>
        <h1 className="m-0 text-xl font-semibold">
          {leftReason && !(ended && leftReason === "left")
            ? leaveWords[leftReason]
            : ended
              ? "This class has ended"
              : "You left the class"}
        </h1>
        {ended && peek.data.stream ? (
          <div className="aspect-video w-full">
            <LiveStreamPlayer
              stream={peek.data.stream}
              live={false}
              refreshToken={() =>
                liveClassService.streamToken(workshopId!, sessionId)
              }
            />
          </div>
        ) : null}
        <div className="flex flex-wrap justify-center gap-3">
          {!ended && leftReason !== "removed" && leftReason !== "ended" ? (
            <Button
              onClick={() => {
                setLeftReason(null);
                setPhase("lobby");
              }}
            >
              Rejoin
            </Button>
          ) : null}
          <Button variant="quiet" onClick={backToClassPage}>
            Return to class page
          </Button>
        </div>
      </Centered>
    );
  } else {
    body = (
      <LiveLobby
        peek={peek.data}
        name={user.displayName || user.username || "You"}
        phone={phone}
        busy={busy}
        onJoin={(choices) => void join(choices)}
        onStart={() => void start()}
        onBack={backToClassPage}
      />
    );
  }

  const live = controllerRef.current;
  // On document.body: the shell around the page would otherwise stay on top.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-170 overflow-y-auto bg-(--canvas)">
      {body}
      <ToastNotification message={notice} onDismiss={() => setNotice(null)} />
      {dialog?.kind === "leave" && live ? (
        <LiveDialog
          title="Leave call?"
          message="You can leave and let the class go on, or end it for everyone."
          onClose={() => setDialog(null)}
        >
          <button
            type="button"
            className="delete-modal-cancel"
            onClick={() => setDialog(null)}
          >
            Cancel
          </button>
          <Button
            variant="quiet"
            onClick={() => {
              setDialog(null);
              void live.leave();
            }}
          >
            Leave class
          </Button>
          <Button variant="danger" onClick={() => setDialog({ kind: "end" })}>
            End class for all
          </Button>
        </LiveDialog>
      ) : null}
      {dialog?.kind === "end" && workshopId ? (
        <LiveDialog
          title="End class for all?"
          message="Everyone leaves the call and the class stream stops. The replay stays on this page."
          onClose={() => setDialog(null)}
        >
          <button
            type="button"
            className="delete-modal-cancel"
            onClick={() => setDialog(null)}
          >
            Cancel
          </button>
          <Button
            variant="danger"
            onClick={() => {
              setDialog(null);
              liveClassService
                .end(workshopId, sessionId)
                .catch(() => setNotice("Couldn't end the class. Try again."));
            }}
          >
            End class for all
          </Button>
        </LiveDialog>
      ) : null}
      {dialog?.kind === "remove" && workshopId ? (
        <LiveDialog
          title={`Remove ${dialog.name}?`}
          message="They leave the class at once. They can join again from the class page."
          onClose={() => setDialog(null)}
        >
          <button
            type="button"
            className="delete-modal-cancel"
            onClick={() => setDialog(null)}
          >
            Cancel
          </button>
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
        </LiveDialog>
      ) : null}
    </div>,
    document.body,
  );
}

function Centered({
  children,
  wide = false,
}: {
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="flex min-h-full items-center justify-center p-4 text-(--text)">
      <div
        className={`${surfaceClass} flex w-full flex-col items-center gap-4 p-6 text-center ${wide ? "max-w-3xl" : "max-w-md"}`}
      >
        {children}
      </div>
    </div>
  );
}

/** The call itself: the stage (or the class stream), the bar, a side panel. */
function LiveCall({
  controller,
  workshopId,
  sessionId,
  title,
  stream,
  phone,
  variant,
  panel,
  setPanel,
  setNotice,
  setDialog,
  onGone,
  onRejoinLive,
}: {
  controller: LiveRoomController;
  workshopId: string;
  sessionId: string;
  title: string;
  stream: LiveStream | null;
  phone: boolean;
  variant: "desktop" | "tablet" | "phone";
  panel: LivePanel | null;
  setPanel: (panel: LivePanel | null) => void;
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
    controller.connection === "disconnected" ? controller.leaveReason : null;
  useEffect(() => {
    if (gone) onGone(gone);
  }, [gone, onGone]);

  const sendToWatching = (userId: string, name: string) => {
    liveClassService
      .setSeat(workshopId, sessionId, userId, "viewer")
      .then(() => setNotice(`${name} now watches the class stream.`))
      .catch(() => setNotice("Couldn't move them. Try again."));
  };
  const remove = (userId: string, name: string) =>
    setDialog({ kind: "remove", userId, name });
  const admit = (userId: string, name: string) => {
    liveClassService
      .setSeat(workshopId, sessionId, userId, "live")
      .then(() => {
        void controller.answerAsk(userId, true);
        setNotice(`${name} joined the call.`);
      })
      .catch(() => setNotice(`Couldn't let ${name} in. They may have left.`));
  };
  const askToJoin = async () => {
    if (controller.myAsk === "asking") {
      await controller.cancelAsk();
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
      setNotice("The host didn't let you in. You can keep watching.");
      return;
    }
    await controller.askToJoin();
    setNotice(
      "You asked to join. You'll be on the call when the host lets you in.",
    );
  };
  const leave = () => {
    if (controller.isHost && onCall) setDialog({ kind: "leave" });
    else void controller.leave();
  };
  const togglePanel = (next: LivePanel) =>
    setPanel(panel === next ? null : next);

  const panelBody =
    panel === "people" ? (
      <LivePeoplePanel
        controller={controller}
        onSendToWatching={sendToWatching}
        onRemove={remove}
      />
    ) : panel === "chat" ? (
      <LiveChatPanel controller={controller} />
    ) : panel === "host" ? (
      <LiveHostPanel
        controller={controller}
        workshopId={workshopId}
        sessionId={sessionId}
        onAdmit={admit}
        onDeny={(userId) => void controller.answerAsk(userId, false)}
        onEndForAll={() => setDialog({ kind: "end" })}
        setNotice={setNotice}
      />
    ) : null;

  return (
    <div className="flex h-dvh flex-col bg-[#16171a]">
      {controller.connection === "reconnecting" ? (
        <div className="flex shrink-0 items-center justify-center gap-2 bg-amber-500 px-3 py-1.5 text-[13px] font-semibold text-[#1f1f1f]">
          <LoadingSpinnerIcon size={14} className="text-[#1f1f1f]" />
          Reconnecting…
        </div>
      ) : null}
      {controller.audioBlocked && onCall ? (
        <button
          type="button"
          onClick={() => void controller.startAudio()}
          className="flex shrink-0 cursor-pointer items-center justify-center gap-2 bg-white px-3 py-2 text-[13px] font-semibold text-[#1f1f1f]"
        >
          <SpeakerSlash size={16} weight="bold" />
          {phone ? "Tap to turn on sound" : "Click to turn on sound"}
        </button>
      ) : null}
      {phone ? (
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 pt-[max(10px,env(safe-area-inset-top))] pb-1 text-white">
          <p className="m-0 truncate text-sm font-medium">{title}</p>
        </div>
      ) : null}
      <div className="relative flex min-h-0 flex-1 gap-3 px-3 pt-3">
        <div className="min-h-0 min-w-0 flex-1">
          {onCall ? (
            <LiveStage
              controller={controller}
              phone={phone}
              onSendToWatching={sendToWatching}
              onRemove={remove}
            />
          ) : stream ? (
            <LiveStreamPlayer
              stream={stream}
              live
              refreshToken={() =>
                liveClassService.streamToken(workshopId, sessionId)
              }
            />
          ) : (
            <div className="flex size-full items-center justify-center text-sm text-white/70">
              The class stream isn&apos;t available right now.
            </div>
          )}
        </div>
        {panel && panelBody && variant === "desktop" ? (
          <aside className="w-90 shrink-0 overflow-hidden rounded-xl">
            <LivePanelFrame panel={panel} onClose={() => setPanel(null)}>
              {panelBody}
            </LivePanelFrame>
          </aside>
        ) : null}
        {panel && panelBody && variant === "tablet" ? (
          <aside className="absolute inset-y-3 right-3 z-10 w-90 overflow-hidden rounded-xl shadow-[0_18px_48px_rgb(0_0_0/0.4)]">
            <LivePanelFrame panel={panel} onClose={() => setPanel(null)}>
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
              <LivePanelFrame panel={panel} onClose={() => setPanel(null)}>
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
      />
    </div>
  );
}
