import { useEffect, useRef, useState } from "react";
import {
  createLocalVideoTrack,
  type LocalVideoTrack,
  VideoPresets,
} from "livekit-client";
import type { LiveJoinResponse } from "@veolms/contracts";
import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { MicrophoneSlashIcon as MicrophoneSlash } from "@phosphor-icons/react/MicrophoneSlash";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { VideoCameraSlashIcon as VideoCameraSlash } from "@phosphor-icons/react/VideoCameraSlash";

import { Button } from "../components/Button";
import { surfaceClass } from "../workshops/workshopHelpers";
import { CallButton } from "./LiveControlBar";
import { LiveInitials, LiveTrackVideo } from "./LiveTile";

export interface LiveJoinChoices {
  microphone: boolean;
  camera: boolean;
  /** The preview camera, handed to the call so it isn't opened twice. */
  cameraTrack: LocalVideoTrack | null;
}

function startTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * The screen before the call (Meet's green room): your own preview with
 * mic and camera switches, the class name, and Join now. Before the host
 * starts it says so and the host gets Start class; when the call is full
 * the learner is told they will watch the stream.
 */
export function LiveLobby({
  peek,
  name,
  phone,
  busy,
  onJoin,
  onStart,
  onBack,
}: {
  peek: LiveJoinResponse;
  name: string;
  phone: boolean;
  busy: boolean;
  onJoin: (choices: LiveJoinChoices) => void;
  onStart: () => void;
  onBack: () => void;
}) {
  const isHost = peek.role !== "participant";
  const willWatch = peek.state === "live" && peek.seat === "viewer";
  const [microphone, setMicrophone] = useState(!willWatch && isHost);
  const [camera, setCamera] = useState(false);
  const [track, setTrack] = useState<LocalVideoTrack | null>(null);
  const [blocked, setBlocked] = useState(false);
  const handedOver = useRef(false);

  useEffect(() => {
    if (!camera || willWatch) return;
    let cancelled = false;
    let created: LocalVideoTrack | null = null;
    createLocalVideoTrack({ resolution: VideoPresets.h360.resolution })
      .then((next) => {
        if (cancelled) {
          next.stop();
          return;
        }
        created = next;
        setBlocked(false);
        setTrack(next);
      })
      .catch(() => {
        if (cancelled) return;
        setBlocked(true);
        setCamera(false);
      });
    return () => {
      cancelled = true;
      if (created && !handedOver.current) created.stop();
      setTrack(null);
    };
  }, [camera, willWatch]);

  const join = () => {
    handedOver.current = Boolean(track);
    onJoin({ microphone, camera, cameraTrack: camera ? track : null });
  };

  let action: React.ReactNode;
  let note: string;
  if (peek.state === "idle") {
    if (isHost) {
      note =
        "The class hasn't started. Starting it opens the room for everyone.";
      action = (
        <Button
          className="h-11 w-full sm:w-auto sm:px-8"
          disabled={busy}
          onClick={onStart}
        >
          {busy ? "Starting…" : "Start class"}
        </Button>
      );
    } else {
      note = `Waiting for the host to start this class. It starts at ${startTime(peek.startsAt)}.`;
      action = (
        <Button className="h-11 w-full sm:w-auto sm:px-8" disabled>
          Join now
        </Button>
      );
    }
  } else if (willWatch) {
    note = `The call is full (${peek.seatCap} ${peek.seatCap === 1 ? "person" : "people"}). You'll watch the class live and can ask to join the call.`;
    action = (
      <Button
        className="h-11 w-full sm:w-auto sm:px-8"
        disabled={busy}
        onClick={join}
      >
        {busy ? "Joining…" : "Watch the class"}
      </Button>
    );
  } else {
    note =
      peek.liveSeatsUsed === 0
        ? "No one else is here"
        : `${peek.liveSeatsUsed} ${peek.liveSeatsUsed === 1 ? "person is" : "people are"} on the call`;
    action = (
      <Button
        className="h-11 w-full sm:w-auto sm:px-8"
        disabled={busy}
        onClick={join}
      >
        {busy ? "Joining…" : "Join now"}
      </Button>
    );
  }

  return (
    <div className="flex min-h-full items-center justify-center bg-(--canvas) p-4 text-(--text) sm:p-8">
      <div
        className={`grid w-full max-w-5xl items-center gap-6 ${phone ? "grid-cols-1" : "grid-cols-[3fr_2fr]"}`}
      >
        {willWatch ? null : (
          <div
            className={`relative overflow-hidden rounded-2xl bg-[#202124] ${phone ? "aspect-[4/3]" : "aspect-video"}`}
          >
            {track ? (
              <LiveTrackVideo track={track} mirror />
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-3 px-6 text-center">
                <LiveInitials name={name} className="size-20 text-2xl" />
                <p className="m-0 text-sm text-white/75">
                  {blocked
                    ? "Allow access to your camera in the address bar, then try again."
                    : "Camera is off"}
                </p>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-3 flex justify-center gap-3">
              <CallButton
                phone={phone}
                label={
                  microphone ? "Turn off microphone" : "Turn on microphone"
                }
                off={!microphone}
                onClick={() => setMicrophone((value) => !value)}
              >
                {microphone ? (
                  <Microphone size={22} weight="fill" />
                ) : (
                  <MicrophoneSlash size={22} weight="fill" />
                )}
              </CallButton>
              <CallButton
                phone={phone}
                label={camera ? "Turn off camera" : "Turn on camera"}
                off={!camera}
                onClick={() => setCamera((value) => !value)}
              >
                {camera ? (
                  <VideoCamera size={22} weight="fill" />
                ) : (
                  <VideoCameraSlash size={22} weight="fill" />
                )}
              </CallButton>
            </div>
          </div>
        )}
        <div
          className={`flex flex-col gap-4 ${willWatch ? `${surfaceClass} col-span-full mx-auto max-w-lg p-6 text-center` : phone ? "text-center" : ""}`}
        >
          <h1 className="m-0 text-2xl font-semibold">{peek.title}</h1>
          <p className="m-0 text-sm text-(--muted)">{note}</p>
          <div
            className={`flex flex-wrap gap-3 ${phone || willWatch ? "justify-center" : ""}`}
          >
            {action}
            <Button variant="quiet" className="h-11" onClick={onBack}>
              Back to class page
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
