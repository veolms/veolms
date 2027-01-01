import { useCallback, useEffect, useRef, useState } from "react";
import {
  createLocalAudioTrack,
  createLocalVideoTrack,
  type LocalAudioTrack,
  type LocalVideoTrack,
  Room,
  VideoPresets,
} from "livekit-client";
import type { AvatarImageVariant, LiveJoinResponse } from "@veolms/contracts";
import { CalendarBlankIcon as CalendarBlank } from "@phosphor-icons/react/CalendarBlank";
import { HourglassIcon as Hourglass } from "@phosphor-icons/react/Hourglass";
import { MicrophoneIcon as Microphone } from "@phosphor-icons/react/Microphone";
import { MicrophoneSlashIcon as MicrophoneSlash } from "@phosphor-icons/react/MicrophoneSlash";
import { SpeakerHighIcon as SpeakerHigh } from "@phosphor-icons/react/SpeakerHigh";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { VideoCameraSlashIcon as VideoCameraSlash } from "@phosphor-icons/react/VideoCameraSlash";
import { WarningIcon as Warning } from "@phosphor-icons/react/Warning";

import { AccentGlow } from "../components/AccentGlow";
import { Button } from "../components/Button";
import { DeviceSelect } from "./LiveDialogs";
import {
  describeDeviceError,
  forgetDevicePreference,
  isMissingDeviceError,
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
      className={`relative inline-flex size-14 cursor-pointer shadow-[0_4px_14px_rgb(0_0_0/0.3)] sm:size-15 items-center justify-center rounded-full text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white ${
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
  avatar,
  avatarSrcSet,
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
  avatar: string | null;
  avatarSrcSet: readonly AvatarImageVariant[];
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
        // The saved camera is gone: fall back to the default one.
        if (chosen.videoinput && isMissingDeviceError(error)) {
          forgetDevicePreference("videoinput");
          setChosen(({ videoinput: _gone, ...rest }) => rest);
          return;
        }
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
        // The saved mic is gone: fall back to the default one.
        if (chosen.audioinput && isMissingDeviceError(error)) {
          forgetDevicePreference("audioinput");
          setChosen(({ audioinput: _gone, ...rest }) => rest);
          return;
        }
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
  const big =
    "h-14 min-w-52 rounded-full px-10 text-base font-semibold sm:min-w-60";
  if (peek.meeting && peek.state !== "live") {
    // A meeting opens for whoever joins first.
    heading = "Ready to join?";
    note = "No one else is here yet.";
    action = (
      <Button className={big} disabled={busy} onClick={join}>
        {busy ? "Joining…" : "Join now"}
      </Button>
    );
  } else if (peek.state === "idle") {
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
      note =
        "This page lets you in as soon as the host starts. No need to refresh.";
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
        ? "No one else is here yet."
        : `${others} ${others === 1 ? "person is" : "people are"} on the call.`;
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
  const live = peek.state === "live";

  return (
    <div className="relative isolate flex min-h-full flex-col overflow-hidden bg-(--canvas) pt-(--app-inset-top) pb-(--app-inset-bottom) text-(--text)">
      <AccentGlow />
      {/* Meet's top bar: what you are joining on the left, who you are on
          the right. */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-4 px-4 sm:h-18 sm:px-8">
        <div className="flex min-w-0 items-center gap-3">
          <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-(--accent) text-(--on-accent)">
            <VideoCamera size={22} weight="fill" />
          </span>
          <div className="min-w-0">
            <p className="m-0 truncate text-[15px] leading-tight font-semibold sm:text-base">
              {peek.title}
            </p>
            <p className="m-0 truncate text-[13px] text-(--muted)">
              {peek.meeting ? "Meeting" : "Live class"}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="hidden max-w-48 truncate text-sm font-medium text-(--muted) sm:inline">
            {name}
          </span>
          <LiveInitials
            name={name}
            colourKey={colourKey}
            src={avatar}
            srcSet={avatarSrcSet}
            pixels={40}
            className="size-9 text-[13px]"
          />
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pt-2 pb-10 sm:px-8 lg:pb-16">
        <div
          className={`grid w-full items-center ${phone ? "gap-5" : "gap-8"} ${
            willWatch
              ? "max-w-xl grid-cols-1"
              : "max-w-2xl grid-cols-1 lg:max-w-310 lg:grid-cols-[minmax(0,1.6fr)_minmax(340px,1fr)] lg:gap-14 xl:gap-20"
          }`}
        >
          {willWatch ? null : (
            <div className="min-w-0">
              <div
                className={`relative overflow-hidden rounded-3xl bg-[#202124] shadow-[0_24px_60px_-12px_rgb(0_0_0/0.45)] ring-1 ring-black/10 ${phone ? "aspect-[16/10]" : "aspect-video"}`}
              >
                {videoTrack ? (
                  <LiveTrackVideo track={videoTrack} mirror />
                ) : (
                  <div className="flex size-full flex-col items-center justify-center gap-4 px-6 pb-20 text-center">
                    <LiveInitials
                      name={name}
                      colourKey={colourKey}
                      src={avatar}
                      srcSet={avatarSrcSet}
                      pixels={160}
                      className="size-24 text-4xl sm:size-32 sm:text-5xl"
                    />
                    <p
                      className={`m-0 text-[15px] font-medium text-white/80 ${phone ? "hidden" : ""}`}
                    >
                      {issues.camera ? "Camera unavailable" : "Camera is off"}
                    </p>
                  </div>
                )}
                <span className="absolute top-4 left-4 inline-flex max-w-[calc(100%-2rem)] items-center rounded-full bg-black/45 px-3 py-1 text-sm font-medium text-white backdrop-blur-sm">
                  <span className="truncate">{name}</span>
                </span>
                {audioTrack ? (
                  <span className="absolute bottom-5 left-5">
                    <LevelMeter level={level} />
                  </span>
                ) : null}
                <div className="absolute inset-x-0 bottom-5 flex justify-center gap-4">
                  <PreviewButton
                    on={microphone}
                    label={
                      microphone ? "Turn off microphone" : "Turn on microphone"
                    }
                    warning={Boolean(issues.microphone)}
                    onClick={() => setMicrophone((value) => !value)}
                  >
                    {microphone ? (
                      <Microphone size={26} weight="fill" />
                    ) : (
                      <MicrophoneSlash size={26} weight="fill" />
                    )}
                  </PreviewButton>
                  <PreviewButton
                    on={camera}
                    label={camera ? "Turn off camera" : "Turn on camera"}
                    warning={Boolean(issues.camera)}
                    onClick={() => setCamera((value) => !value)}
                  >
                    {camera ? (
                      <VideoCamera size={26} weight="fill" />
                    ) : (
                      <VideoCameraSlash size={26} weight="fill" />
                    )}
                  </PreviewButton>
                </div>
              </div>
              {/* Phones: the Join button stays in view; devices are in the
                  call's Settings. */}
              <div
                className={`mt-4 gap-2.5 ${phone ? "hidden" : "grid"} ${canPickSpeakers ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-2"}`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <Microphone size={20} className="shrink-0 text-(--muted)" />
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
                    <SpeakerHigh
                      size={20}
                      className="shrink-0 text-(--muted)"
                    />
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
                  <VideoCamera size={20} className="shrink-0 text-(--muted)" />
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

          <div
            className={`flex min-w-0 flex-col items-center text-center ${phone ? "gap-4" : "gap-5"}`}
          >
            <span
              className={`inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[13px] font-semibold ${
                live
                  ? "bg-rose-500/12 text-rose-600 dark:text-rose-400"
                  : "bg-(--surface-strong) text-(--muted)"
              }`}
            >
              {live ? (
                <span className="relative inline-flex size-2">
                  <span className="absolute inset-0 animate-ping rounded-full bg-rose-500 opacity-60" />
                  <span className="relative size-2 rounded-full bg-rose-500" />
                </span>
              ) : (
                <Hourglass size={15} weight="bold" />
              )}
              {live ? "Live now" : `Starts ${startTime(peek.startsAt)}`}
            </span>
            <div className="flex flex-col gap-2.5">
              <h1 className="m-0 text-[28px] leading-[1.1] font-semibold tracking-tight sm:text-[40px]">
                {heading}
              </h1>
              <p className="m-0 max-w-md text-base leading-relaxed text-(--muted) sm:text-[17px]">
                {note}
              </p>
            </div>
            <dl className="m-0 grid w-full max-w-sm gap-px overflow-hidden rounded-2xl bg-(--border) text-left ring-1 ring-(--border)">
              <div className="flex items-center gap-3 bg-(--surface) px-4 py-3">
                <CalendarBlank
                  size={20}
                  className="shrink-0 text-(--muted)"
                  aria-hidden
                />
                <dt className="sr-only">Starts</dt>
                <dd className="m-0 text-[15px]">{startTime(peek.startsAt)}</dd>
              </div>
              <div className="flex items-center gap-3 bg-(--surface) px-4 py-3">
                <Users
                  size={20}
                  className="shrink-0 text-(--muted)"
                  aria-hidden
                />
                <dt className="sr-only">On the call</dt>
                <dd className="m-0 text-[15px]">
                  {live
                    ? `${others} of ${peek.seatCap} on the call`
                    : `Up to ${peek.seatCap} on the call`}
                </dd>
              </div>
            </dl>
            {issue && !willWatch ? (
              <p
                role="alert"
                className="m-0 max-w-sm rounded-2xl bg-amber-500/12 px-4 py-3 text-sm text-(--text)"
              >
                {issue}
              </p>
            ) : null}
            <div className="flex flex-col items-center gap-2">
              {action}
              <Button
                variant="quiet"
                className="h-11 rounded-full px-6 text-[15px]"
                onClick={onBack}
              >
                {backLabel}
              </Button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
