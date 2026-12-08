import { useCallback, useEffect, useRef, useState } from "react";
import {
  createLocalAudioTrack,
  createLocalVideoTrack,
  type LocalAudioTrack,
  type LocalVideoTrack,
  Room,
  VideoPresets,
} from "livekit-client";
import type { LiveJoinResponse } from "@veolms/contracts";
import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { MicrophoneSlashIcon as MicrophoneSlash } from "@phosphor-icons/react/MicrophoneSlash";
import { SpeakerHighIcon as SpeakerHigh } from "@phosphor-icons/react/SpeakerHigh";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { VideoCameraSlashIcon as VideoCameraSlash } from "@phosphor-icons/react/VideoCameraSlash";
import { WarningIcon as Warning } from "@phosphor-icons/react/Warning";

import { AccentGlow } from "../components/AccentGlow";
import { Button } from "../components/Button";
import { DeviceSelect } from "./LiveDialogs";
import {
  describeDeviceError,
  loadDevicePreferences,
  saveDevicePreference,
  useMicrophoneLevel,
  type LiveDeviceIssue,
  type LiveDeviceKind,
} from "./liveDevices";
import { LiveInitials, LiveTrackVideo } from "./LiveTile";

export interface LiveJoinChoices {
  microphone: boolean;
  camera: boolean;
  /** The preview tracks, handed to the call so nothing opens twice. */
  cameraTrack: LocalVideoTrack | null;
  microphoneTrack: LocalAudioTrack | null;
}

function startTime(iso: string): string {
  return new Date(iso).toLocaleString([], {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** A round preview button as on Meet's green room: outlined, red when off. */
function PreviewButton({
  on,
  label,
  warning,
  onClick,
  children,
}: {
  on: boolean;
  label: string;
  warning: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`relative inline-flex size-14 cursor-pointer items-center justify-center rounded-full text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
        on
          ? "border border-white/80 hover:bg-white/15"
          : "bg-rose-500 hover:bg-rose-600"
      }`}
    >
      {children}
      {warning ? (
        <span
          aria-hidden
          className="absolute -top-0.5 -right-0.5 inline-flex size-5 items-center justify-center rounded-full bg-amber-400 text-[#202124]"
        >
          <Warning size={12} weight="bold" />
        </span>
      ) : null}
    </button>
  );
}

/** The level meter at the preview's bottom left: Meet's "your mic works". */
function LevelMeter({ level }: { level: number }) {
  return (
    <span
      aria-hidden
      className="inline-flex size-8 items-center justify-center gap-0.5 rounded-full bg-[#202124]/60"
    >
      {[0.55, 1, 0.55].map((scale, index) => (
        <span
          key={index}
          className="w-1 rounded-full bg-(--accent) transition-[height] duration-75"
          style={{
            height: `${Math.max(4, Math.min(16, 4 + level * 14 * scale))}px`,
          }}
        />
      ))}
    </span>
  );
}

/**
 * The screen before the call (Meet's green room): your own preview with
 * your name, mic and camera switches and a level meter; the microphone,
 * speaker and camera pickers below it; "Ready to join?" with Join now.
 * Before the host starts it says so and the host gets Start class; when
 * the call is full the learner is told they will watch the class.
 */
export function LiveLobby({
  peek,
  name,
  colourKey,
  phone,
  busy,
  onJoin,
  onStart,
  onBack,
  backLabel,
}: {
  peek: LiveJoinResponse;
  name: string;
  colourKey: string;
  phone: boolean;
  busy: boolean;
  /** Resolves false when joining failed; the preview then reopens. */
  onJoin: (choices: LiveJoinChoices) => Promise<boolean>;
  onStart: (choices: LiveJoinChoices) => Promise<boolean>;
  onBack: () => void;
  backLabel: string;
}) {
  const isHost = peek.role !== "participant";
  const willWatch = peek.state === "live" && peek.seat === "viewer";
  // Hosts start with the mic on; learners join quietly, as a big class needs.
  const [microphone, setMicrophone] = useState(isHost);
  // Hosts start with camera and mic on, as in Meet; learners start with
  // both off so a full class doesn't open a hundred cameras at once.
  const [camera, setCamera] = useState(isHost);
  const [videoTrack, setVideoTrack] = useState<LocalVideoTrack | null>(null);
  const [audioTrack, setAudioTrack] = useState<LocalAudioTrack | null>(null);
  const [issues, setIssues] = useState<{
    microphone?: LiveDeviceIssue;
    camera?: LiveDeviceIssue;
  }>({});
  const [devices, setDevices] = useState<
    Record<LiveDeviceKind, MediaDeviceInfo[]>
  >({ audioinput: [], videoinput: [], audiooutput: [] });
  const [chosen, setChosen] = useState(loadDevicePreferences);
  const handedOver = useRef(false);
  // Bumped when joining fails: the page has stopped the handed-over
  // tracks, so the previews open again.
  const [attempt, setAttempt] = useState(0);
  const level = useMicrophoneLevel(audioTrack?.mediaStreamTrack ?? null);

  const refreshDevices = useCallback(async () => {
    const kinds: LiveDeviceKind[] = ["audioinput", "videoinput", "audiooutput"];
    const lists = await Promise.all(
      kinds.map((kind) => Room.getLocalDevices(kind, false).catch(() => [])),
    );
    setDevices({
      audioinput: lists[0] ?? [],
      videoinput: lists[1] ?? [],
      audiooutput: lists[2] ?? [],
    });
  }, []);

  useEffect(() => {
    void refreshDevices();
    const onChange = () => void refreshDevices();
    navigator.mediaDevices?.addEventListener?.("devicechange", onChange);
    return () =>
      navigator.mediaDevices?.removeEventListener?.("devicechange", onChange);
  }, [refreshDevices]);

  // The camera preview: opened while the switch is on, closed when off.
  useEffect(() => {
    if (!camera || willWatch) return;
    let cancelled = false;
    let created: LocalVideoTrack | null = null;
    createLocalVideoTrack({
      resolution: VideoPresets.h360.resolution,
      deviceId: chosen.videoinput,
    })
      .then((next) => {
        if (cancelled) {
          next.stop();
          return;
        }
        created = next;
        setIssues((current) => ({ ...current, camera: undefined }));
        setVideoTrack(next);
        void refreshDevices();
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setIssues((current) => ({
          ...current,
          camera: describeDeviceError(error),
        }));
        setCamera(false);
      });
    return () => {
      cancelled = true;
      if (created && !handedOver.current) created.stop();
      setVideoTrack(null);
    };
  }, [camera, willWatch, chosen.videoinput, refreshDevices, attempt]);

  // The mic preview: lets the meter move, and joins the call as it is.
  useEffect(() => {
    if (!microphone || willWatch) return;
    let cancelled = false;
    let created: LocalAudioTrack | null = null;
    createLocalAudioTrack({
      deviceId: chosen.audioinput,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    })
      .then((next) => {
        if (cancelled) {
          next.stop();
          return;
        }
        created = next;
        setIssues((current) => ({ ...current, microphone: undefined }));
        setAudioTrack(next);
        void refreshDevices();
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setIssues((current) => ({
          ...current,
          microphone: describeDeviceError(error),
        }));
        setMicrophone(false);
      });
    return () => {
      cancelled = true;
      if (created && !handedOver.current) created.stop();
      setAudioTrack(null);
    };
  }, [microphone, willWatch, chosen.audioinput, refreshDevices, attempt]);

  const choose = (kind: LiveDeviceKind, deviceId: string) => {
    saveDevicePreference(kind, deviceId);
    setChosen((current) => ({ ...current, [kind]: deviceId }));
  };

  const handOver = async (
    go: (choices: LiveJoinChoices) => Promise<boolean>,
  ) => {
    handedOver.current = true;
    const joined = await go({
      microphone,
      camera,
      cameraTrack: camera ? videoTrack : null,
      microphoneTrack: microphone ? audioTrack : null,
    });
    if (!joined) {
      handedOver.current = false;
      setAttempt((value) => value + 1);
    }
  };
  const join = () => void handOver(onJoin);
  const start = () => void handOver(onStart);

  const others = peek.liveSeatsUsed;
  let heading: string;
  let note: string;
  let action: React.ReactNode;
  const big = "h-12 rounded-full px-8 text-[15px]";
  if (peek.state === "idle") {
    if (isHost) {
      heading = "Ready to start?";
      note = "Starting opens the class for everyone who's registered.";
      action = (
        <Button className={big} disabled={busy} onClick={start}>
          {busy ? "Starting…" : "Start class"}
        </Button>
      );
    } else {
      heading = "Waiting for the host";
      note = `The class starts ${startTime(peek.startsAt)}. This page lets you in as soon as the host starts. No need to refresh.`;
      action = (
        <Button className={big} disabled>
          Join now
        </Button>
      );
    }
  } else if (willWatch) {
    heading = "The call is full";
    note = `${peek.seatCap} ${peek.seatCap === 1 ? "person is" : "people are"} on the call. You can watch the class live, chat, and ask the host to join the call.`;
    action = (
      <Button className={big} disabled={busy} onClick={join}>
        {busy ? "Joining…" : "Watch the class"}
      </Button>
    );
  } else {
    heading = "Ready to join?";
    note =
      others === 0
        ? "No one else is here"
        : `${others} ${others === 1 ? "person is" : "people are"} on the call`;
    action = (
      <Button className={big} disabled={busy} onClick={join}>
        {busy ? "Joining…" : "Join now"}
      </Button>
    );
  }

  // One message for both devices: a blocked permission usually blocks both.
  const issue =
    issues.camera &&
    issues.microphone &&
    issues.camera.kind === issues.microphone.kind
      ? issues.camera.message("camera and microphone")
      : [
          issues.camera?.message("camera"),
          issues.microphone?.message("microphone"),
        ]
          .filter(Boolean)
          .join(" ");
  const canPickSpeakers =
    typeof HTMLMediaElement !== "undefined" &&
    "setSinkId" in HTMLMediaElement.prototype;

  return (
    <div className="relative isolate flex min-h-full items-center justify-center overflow-hidden bg-(--canvas) px-4 py-8 text-(--text) sm:px-8">
      <AccentGlow />
      <div
        className={`grid w-full items-center gap-8 ${
          willWatch
            ? "max-w-lg grid-cols-1 text-center"
            : "max-w-xl grid-cols-1 lg:max-w-6xl lg:grid-cols-[minmax(0,3fr)_minmax(280px,2fr)] lg:gap-12"
        }`}
      >
        {willWatch ? null : (
          <div className="min-w-0">
            <div
              className={`relative overflow-hidden rounded-xl bg-[#202124] shadow-[0_10px_30px_rgb(0_0_0/0.25)] ${phone ? "aspect-[4/3]" : "aspect-video"}`}
            >
              {videoTrack ? (
                <LiveTrackVideo track={videoTrack} mirror />
              ) : (
                <div className="flex size-full flex-col items-center justify-center gap-3 px-6 pb-16 text-center">
                  <LiveInitials
                    name={name}
                    colourKey={colourKey}
                    className="size-24 text-4xl"
                  />
                  <p className="m-0 text-sm text-white/75">
                    {issues.camera ? "Camera unavailable" : "Camera is off"}
                  </p>
                </div>
              )}
              <span className="absolute top-3 left-4 text-sm font-medium text-white [text-shadow:0_1px_2px_rgb(0_0_0/0.6)]">
                {name}
              </span>
              {audioTrack ? (
                <span className="absolute bottom-4 left-4">
                  <LevelMeter level={level} />
                </span>
              ) : null}
              <div className="absolute inset-x-0 bottom-4 flex justify-center gap-4">
                <PreviewButton
                  on={microphone}
                  label={
                    microphone ? "Turn off microphone" : "Turn on microphone"
                  }
                  warning={Boolean(issues.microphone)}
                  onClick={() => setMicrophone((value) => !value)}
                >
                  {microphone ? (
                    <Microphone size={24} weight="fill" />
                  ) : (
                    <MicrophoneSlash size={24} weight="fill" />
                  )}
                </PreviewButton>
                <PreviewButton
                  on={camera}
                  label={camera ? "Turn off camera" : "Turn on camera"}
                  warning={Boolean(issues.camera)}
                  onClick={() => setCamera((value) => !value)}
                >
                  {camera ? (
                    <VideoCamera size={24} weight="fill" />
                  ) : (
                    <VideoCameraSlash size={24} weight="fill" />
                  )}
                </PreviewButton>
              </div>
            </div>
            <div
              className={`mt-4 grid gap-2.5 ${canPickSpeakers ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2"}`}
            >
              <div className="flex min-w-0 items-center gap-2">
                <Microphone size={18} className="shrink-0 text-(--muted)" />
                <DeviceSelect
                  kind="audioinput"
                  label="Microphone"
                  compact
                  devices={devices.audioinput}
                  value={chosen.audioinput}
                  onChange={(id) => choose("audioinput", id)}
                />
              </div>
              {canPickSpeakers ? (
                <div className="flex min-w-0 items-center gap-2">
                  <SpeakerHigh size={18} className="shrink-0 text-(--muted)" />
                  <DeviceSelect
                    kind="audiooutput"
                    label="Speakers"
                    compact
                    devices={devices.audiooutput}
                    value={chosen.audiooutput}
                    onChange={(id) => choose("audiooutput", id)}
                  />
                </div>
              ) : null}
              <div className="flex min-w-0 items-center gap-2">
                <VideoCamera size={18} className="shrink-0 text-(--muted)" />
                <DeviceSelect
                  kind="videoinput"
                  label="Camera"
                  compact
                  devices={devices.videoinput}
                  value={chosen.videoinput}
                  onChange={(id) => choose("videoinput", id)}
                />
              </div>
            </div>
          </div>
        )}
        <div className={`flex min-w-0 flex-col gap-3 items-center text-center`}>
          <h1 className="m-0 text-[28px] leading-tight font-normal">
            {heading}
          </h1>
          <p className="m-0 max-w-sm text-sm text-(--muted)">{note}</p>
          <p className="m-0 max-w-sm truncate text-[13px] font-medium text-(--text-secondary)">
            {peek.title}
          </p>
          {issue && !willWatch ? (
            <p
              role="alert"
              className="m-0 max-w-sm rounded-xl bg-amber-500/12 px-3 py-2 text-[13px] text-(--text)"
            >
              {issue}
            </p>
          ) : null}
          <div className="mt-2 flex flex-col items-center gap-2">
            {action}
            <Button
              variant="quiet"
              className="h-10 rounded-full"
              onClick={onBack}
            >
              {backLabel}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
