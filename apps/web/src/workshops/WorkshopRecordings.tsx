import { ArrowSquareOutIcon as ArrowSquareOut } from "@phosphor-icons/react/ArrowSquareOut";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { ClockIcon as Clock } from "@phosphor-icons/react/Clock";
import { DotsThreeIcon as DotsThree } from "@phosphor-icons/react/DotsThree";
import { FilmStripIcon as FilmStrip } from "@phosphor-icons/react/FilmStrip";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import {
  MEDIA_MAX_SIZES,
  type WorkshopAdmin,
  type WorkshopSessionAdmin,
} from "@veolms/contracts";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "../components/Button";
import {
  VideoSourceTabs,
  YoutubeImportPanel,
  type VideoSource,
} from "../components/youtube-import/YoutubeImportPanel";
import { LoadingSpinnerIcon } from "../components/LoadingSpinner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu";
import { useBeforeUnloadWarning } from "../hooks/useBeforeUnloadWarning";
import {
  useUploadVideo,
  useVideoJobProgress,
  useYoutubeImportAvailability,
} from "../services/media";
import {
  useSetWorkshopRecording,
  useWorkshopCourseSections,
} from "../services/workshops";
import { askFirst } from "../shell/askFirst";
import { SmallWindow } from "../tasks/SmallWindow";
import { taskFieldClasses } from "../tasks/taskPageStyles";
import { ThemedSelect } from "../ThemedSelect";
import {
  fieldLabelClasses,
  MenuAction,
  noButton,
  panelCardClasses,
  panelLineClasses,
  WindowButtons,
  type SayDone,
} from "./LivePanelParts";
import { onDay } from "./liveTimes";
import { selectTriggerClass } from "./workshopHelpers";

function videoProblem(file: File): string | null {
  if (!file.type.toLowerCase().startsWith("video/"))
    return "Please choose a video file.";
  if (file.size <= 0) return "The selected video is empty.";
  if (file.size > MEDIA_MAX_SIZES.video)
    return "Video files must be 5 GB or smaller.";
  return null;
}

/** The recording of each day: one row each. */
export function WorkshopRecordings({
  workshop,
  canManage,
  now,
  say,
  onUploading,
}: {
  workshop: WorkshopAdmin;
  canManage: boolean;
  now: number;
  say: SayDone;
  /** An upload started or ended: leaving now would stop it. */
  onUploading: (sessionId: string, uploading: boolean) => void;
}) {
  const recorded = workshop.sessions.some(
    (session) => session.delivery === "live" && session.liveRecord,
  );
  return (
    <>
      <ul
        aria-label="Recordings"
        className={`m-0 list-none p-0 ${panelCardClasses}`}
      >
        {workshop.sessions.map((session, index) => (
          <RecordingRow
            key={session.id}
            workshop={workshop}
            session={session}
            name={
              session.title ??
              (workshop.sessions.length > 1
                ? `Day ${index + 1}`
                : workshop.title)
            }
            canManage={canManage}
            now={now}
            say={say}
            onUploading={onUploading}
          />
        ))}
        {workshop.sessions.length === 0 ? (
          <li className="px-3.5 py-5 text-sm text-(--muted)">No day yet.</li>
        ) : null}
      </ul>
      {canManage ? (
        <p className="m-0 text-[0.8125rem]/5 text-(--muted)">
          {recorded
            ? "Sessions held here are recorded by themselves. Upload one only when you want a different video, up to 5 GB."
            : "Upload the recording once it is over, up to 5 GB."}
        </p>
      ) : null}
    </>
  );
}

function RecordingRow({
  workshop,
  session,
  name,
  canManage,
  now,
  say,
  onUploading,
}: {
  workshop: WorkshopAdmin;
  session: WorkshopSessionAdmin;
  name: string;
  canManage: boolean;
  now: number;
  say: SayDone;
  onUploading: (sessionId: string, uploading: boolean) => void;
}) {
  const inCourse = Boolean(workshop.courseId);
  const mediaId = session.recordingMediaId;
  const working = mediaId !== null && !session.recordingReadyAt;
  const progress = useVideoJobProgress(working ? mediaId : null);
  const [picks, setPicks] = useState(false);
  const [source, setSource] = useState<VideoSource>("upload");
  // Empty: a "Workshop recordings" section, made if the course has none.
  const [sectionId, setSectionId] = useState("");
  const [percent, setPercent] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const rowRef = useRef<HTMLLIElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const upload = useUploadVideo();
  const attach = useSetWorkshopRecording();
  const attachUpload = useSetWorkshopRecording({ uploaded: true });
  const youtube = useYoutubeImportAvailability(true);
  const picksSection = inCourse && !session.recordingLessonId;
  const sections = useWorkshopCourseSections(workshop.id, {
    enabled: picksSection && picks,
  });

  const uploading = upload.isPending;
  useBeforeUnloadWarning(uploading);
  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => {
    onUploading(session.id, uploading);
    return () => onUploading(session.id, false);
  }, [onUploading, session.id, uploading]);

  const save = (
    next: string | null,
    onSaved?: () => void,
    { mutate } = attach,
  ) => {
    setProblem(null);
    mutate(
      {
        workshopId: workshop.id,
        sessionId: session.id,
        mediaId: next,
        ...(inCourse && next ? { sectionId: sectionId || null } : {}),
      },
      {
        onSuccess: onSaved,
        onError: (error) =>
          setProblem(error.message || "The recording could not be saved."),
      },
    );
  };
  const start = (file: File | undefined) => {
    if (!file || uploading) return;
    const invalid = videoProblem(file);
    setProblem(invalid);
    setPicks(false);
    if (invalid) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setPercent(0);
    upload.mutate(
      {
        file,
        onProgress: (sent) => setPercent(sent.percent),
        signal: controller.signal,
      },
      {
        onSuccess: (id) => save(id, undefined, attachUpload),
        onError: (error) => {
          if (error.name !== "AbortError")
            setProblem(error.message || "The video could not be uploaded.");
        },
      },
    );
  };
  const remove = () => {
    if (!inCourse)
      return save(null, () =>
        // Nobody is told of the same video twice.
        say("Recording removed.", () =>
          attach.mutateAsync({
            workshopId: workshop.id,
            sessionId: session.id,
            mediaId,
          }),
        ),
      );
    // Brought back, it would become a second lesson.
    askFirst(
      {
        title: "Remove this recording?",
        description:
          "It goes from the workshop. Its lesson stays in the course until you delete it there.",
        confirmLabel: "Remove recording",
      },
      () => save(null, () => say("Recording removed.")),
    );
  };

  const over = session.state === "ended";
  const job = progress.data;
  const failed = job?.status === "failed" || job?.status === "cancelled";
  const wait = <LoadingSpinnerIcon size={18} />;
  const [icon, line]: [ReactNode, string] = uploading
    ? [wait, `Uploading, ${percent}%`]
    : working && failed
      ? [
          <WarningCircle
            key="failed"
            size={20}
            aria-hidden="true"
            className="text-rose-500"
          />,
          job?.error ?? "The video could not be processed. Upload it again.",
        ]
      : working
        ? [
            wait,
            `Getting ready${job ? `, ${job.progressPercent ?? 0}%` : ""}. Learners are told once it is there.`,
          ]
        : mediaId
          ? [
              <CheckCircle
                key="ready"
                size={20}
                weight="fill"
                aria-hidden="true"
                className="text-emerald-500"
              />,
              inCourse
                ? "Learners can watch it in the course"
                : "Learners can watch it",
            ]
          : !over && session.delivery === "live" && session.liveRecord
            ? [
                <Clock key="later" size={20} aria-hidden="true" />,
                `Comes after ${onDay(session.startsAt, now)
                  .replace(/^today$/u, "it ends today")
                  .replace(/^on /u, "")}`,
              ]
            : [
                <FilmStrip key="none" size={20} aria-hidden="true" />,
                "No recording yet",
              ];
  const busy = uploading || attach.isPending || attachUpload.isPending;

  return (
    <li
      ref={rowRef}
      className={`border-0 border-t first:border-t-0 ${panelLineClasses}`}
    >
      <div className="flex min-h-18 items-center gap-3 px-3.5 py-2">
        <span className="grid size-6 shrink-0 place-items-center text-(--muted)">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.9375rem] font-semibold text-(--text)">
            {name}
          </span>
          <span className="block text-[0.84375rem]/5 text-(--muted) tabular-nums">
            {line}
          </span>
        </span>
        {uploading ? (
          <Button
            variant="quiet"
            motion="static"
            elevation="flat"
            className="text-sm! font-semibold!"
            onClick={() => abortRef.current?.abort()}
          >
            Stop
          </Button>
        ) : canManage && over && !mediaId ? (
          <Button
            variant="quiet"
            motion="static"
            elevation="flat"
            className="text-sm! font-semibold!"
            aria-label={`Upload the recording of ${name}`}
            disabled={busy}
            onClick={() => setPicks(true)}
          >
            Upload
          </Button>
        ) : canManage || session.recordingLessonPath ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${name}: more`}
              disabled={busy}
              className="-mr-1.5 grid size-10 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
            >
              <DotsThree size={20} weight="bold" aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-56">
              {session.recordingLessonPath ? (
                <DropdownMenuItem
                  className="min-h-10 gap-2.5 font-semibold"
                  render={
                    <a
                      href={session.recordingLessonPath}
                      target="_blank"
                      rel="noreferrer"
                    />
                  }
                >
                  <ArrowSquareOut size={17} aria-hidden="true" />
                  Open its lesson
                </DropdownMenuItem>
              ) : null}
              {canManage ? (
                <MenuAction
                  icon={UploadSimple}
                  label={mediaId ? "Upload a different one" : "Upload one"}
                  onPick={() => setPicks(true)}
                />
              ) : null}
              {canManage && mediaId ? (
                <MenuAction
                  icon={Trash}
                  danger
                  label="Remove recording"
                  onPick={remove}
                />
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
      {problem ? (
        <p role="alert" className="m-0 px-3.5 pb-3 text-sm text-rose-500">
          {problem}
        </p>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        accept="video/*"
        aria-label={`Video of ${name}`}
        className="hidden"
        onChange={(event) => {
          start(event.target.files?.[0]);
          event.target.value = "";
        }}
      />
      <SmallWindow
        anchor={rowRef}
        open={picks}
        onOpenChange={setPicks}
        icon={UploadSimple}
        title={mediaId ? "A different recording" : "Upload the recording"}
        line={
          inCourse
            ? `It becomes a lesson of ${workshop.courseTitle ?? "the course"}.`
            : "Learners watch it on the workshop's page."
        }
        trigger={noButton}
      >
        {(shut) => (
          <>
            {picksSection ? (
              <div className="grid gap-1.5">
                <span className={fieldLabelClasses}>
                  Section the lesson goes in
                </span>
                <div className={`${taskFieldClasses} flex items-center`}>
                  <ThemedSelect
                    value={sectionId}
                    onValueChange={setSectionId}
                    options={[
                      ["", "Workshop recordings"],
                      ...(sections.data?.items ?? []).map(
                        ({ id, title }) => [id, title] as const,
                      ),
                    ]}
                    ariaLabel="Section the lesson goes in"
                    triggerClassName={selectTriggerClass}
                  />
                </div>
              </div>
            ) : null}
            {youtube ? (
              <VideoSourceTabs
                value={source}
                onChange={setSource}
                disabled={busy}
              />
            ) : null}
            {youtube && source === "youtube" ? (
              <YoutubeImportPanel
                courseId={null}
                lessonId={null}
                isReplacement={mediaId !== null}
                context="workshop"
                disabled={busy}
                onImportStarted={(id) => {
                  save(id);
                  shut();
                }}
                onReuseExisting={(id) => {
                  save(id);
                  shut();
                }}
              />
            ) : (
              <WindowButtons
                no="Cancel"
                yes="Pick a video"
                onNo={shut}
                onYes={() => inputRef.current?.click()}
              />
            )}
          </>
        )}
      </SmallWindow>
    </li>
  );
}
