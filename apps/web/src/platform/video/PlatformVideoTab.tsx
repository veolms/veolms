import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import {
  mediaProcessingSettingsSchema,
  type MediaProcessingSettings,
  type PlayableWhen,
  type TranscodingProfile,
  type UpdateMediaProcessingSettingsRequest,
} from "@veolms/contracts";
import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "../../components/Button";
import { Checkbox } from "../../components/Checkbox";
import {
  ChoiceCards,
  surfaceClass,
  Switch,
  TextField,
} from "../../home-page-settings/homePageSettingsControls";
import { getApiError } from "../../lib/api-error";
import {
  useMediaProcessingSettings,
  useMediaWorkers,
  useTranscodingProfiles,
  useUpdateMediaProcessingSettings,
} from "../../services/media-processing";
import type { ThemedSelectOption } from "../../ThemedSelect";
import { PlatformSettingsStatus } from "../PlatformSettingsStatus";
import {
  issuesByPath,
  NumberField,
  ProcessingMethodNotice,
  SelectField,
  useCanUpdateMediaProcessingSettings,
  VideoNotice,
} from "./videoProcessingControls";

/** The audio bitrates on offer; the contract allows one to four of them. */
const AUDIO_BITRATE_CHOICES = [32, 48, 64, 96, 128, 192] as const;
const MAX_AUDIO_BITRATES = 4;

const PLAYABLE_WHEN_OPTIONS: readonly (readonly [
  PlayableWhen,
  string,
  string,
])[] = [
  [
    "all_ready",
    "All selected qualities ready",
    "Learners can play the lesson once every quality has been made. Recommended.",
  ],
  [
    "first_ready",
    "First quality ready",
    "The lowest quality is made first and the lesson plays right away; higher qualities are added as they finish.",
  ],
];

const CHANNEL_OPTIONS: readonly (readonly [
  MediaProcessingSettings["audio"]["channels"],
  string,
  string,
])[] = [
  ["mono", "Mono", "Half the size; right for a single voice."],
  ["stereo", "Stereo", "For music or recordings with stereo sound."],
];

const CODEC_OPTIONS: readonly (readonly [
  MediaProcessingSettings["audio"]["codec"],
  string,
  string,
])[] = [
  ["aac", "AAC", "Plays in every browser and device. Recommended."],
  [
    "opus",
    "Opus",
    "Smaller at the same quality. iPhones and Macs before iOS / macOS 17 play the original file instead.",
  ],
];

const formatWidths = (widths: readonly number[]) => widths.join(", ");

/** "320, 640 960" → [320, 640, 960]; anything unreadable is NaN for the schema. */
const parseWidths = (text: string) =>
  text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));

const SETTINGS_GROUPS = ["video", "audio", "images"] as const;

const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Only the fields that differ from the saved settings, so a save never puts
 * back a value someone else has changed since the form was opened.
 */
function changedFields(
  draft: MediaProcessingSettings,
  saved: MediaProcessingSettings,
): UpdateMediaProcessingSettingsRequest {
  return Object.fromEntries(
    SETTINGS_GROUPS.flatMap((group) => {
      const before: Record<string, unknown> = saved[group];
      const fields = Object.entries(draft[group]).filter(
        ([key, value]) => !sameValue(value, before[key]),
      );
      return fields.length ? [[group, Object.fromEntries(fields)]] : [];
    }),
  );
}

/** Newly loaded settings, keeping the fields this person has edited. */
function rebaseDraft(
  draft: MediaProcessingSettings,
  from: MediaProcessingSettings,
  to: MediaProcessingSettings,
): MediaProcessingSettings {
  const edits = changedFields(draft, from);
  return {
    video: { ...to.video, ...edits.video },
    audio: { ...to.audio, ...edits.audio },
    images: { ...to.images, ...edits.images },
  };
}

/**
 * Platform → Video processing: which processing method the API uses, the
 * site's transcoding profile, when learners can play a new video, and how
 * audio lessons and images are prepared. Administrators save it; the rest
 * of the team sees it read-only.
 */
export function PlatformVideoTab({
  setNotice,
}: {
  setNotice?: (message: string) => void;
}) {
  const settingsQuery = useMediaProcessingSettings();
  const profilesQuery = useTranscodingProfiles();
  const workersQuery = useMediaWorkers();
  const canSave = useCanUpdateMediaProcessingSettings();
  const update = useUpdateMediaProcessingSettings();
  const saved = settingsQuery.data?.settings;
  const profiles = profilesQuery.data?.profiles;

  return (
    <div className="settings-content">
      <header className="settings-detail__header">
        <div>
          <h2>Video processing</h2>
          <p>
            How new videos, audio lessons and images are prepared for learners.
            A change applies to uploads from now on; videos already processed
            keep their qualities until they are processed again.
          </p>
        </div>
      </header>
      <ProcessingMethodNotice
        dispatchStrategy={workersQuery.data?.dispatchStrategy}
      />
      {saved && profiles ? (
        <VideoProcessingForm
          saved={saved}
          profiles={profiles}
          readOnly={!canSave}
          update={update}
          setNotice={setNotice}
        />
      ) : (
        <PlatformSettingsStatus
          isError={settingsQuery.isError || profilesQuery.isError}
          onRetry={() => {
            void settingsQuery.refetch();
            void profilesQuery.refetch();
          }}
        />
      )}
    </div>
  );
}

/**
 * One titled group of the processing settings card (Videos, Audio lessons,
 * Images); groups after the first are set off by a rule.
 */
function SettingsGroup({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="grid gap-4 not-first:border-t not-first:border-(--border) not-first:pt-6"
    >
      <div>
        <h3 id={id} className="text-base font-semibold text-(--text)">
          {title}
        </h3>
        <p className="mt-1 text-sm text-(--muted)">{description}</p>
      </div>
      {children}
    </section>
  );
}

function VideoProcessingForm({
  saved,
  profiles,
  readOnly,
  update,
  setNotice,
}: {
  saved: MediaProcessingSettings;
  profiles: readonly TranscodingProfile[];
  readOnly: boolean;
  update: ReturnType<typeof useUpdateMediaProcessingSettings>;
  setNotice?: (message: string) => void;
}) {
  const [draft, setDraft] = useState(saved);
  const [widthsText, setWidthsText] = useState(() =>
    formatWidths(saved.images.variantWidths),
  );

  // The settings the draft was made from: a refetch moves the untouched
  // fields on to the new values.
  const [base, setBase] = useState(saved);
  if (base !== saved) {
    setBase(saved);
    setDraft(rebaseDraft(draft, base, saved));
    if (sameValue(draft.images.variantWidths, base.images.variantWidths)) {
      setWidthsText(formatWidths(saved.images.variantWidths));
    }
  }

  const isDirty = !sameValue(draft, saved);
  const parsed = mediaProcessingSettingsSchema.safeParse(draft);
  const problems = parsed.success
    ? new Map<string, string>()
    : issuesByPath(parsed.error.issues);
  const firstProblem = problems.values().next().value ?? null;
  const saveError = update.isError ? getApiError(update.error).message : null;

  // Hidden profiles are not offered, except the one in use.
  const profileOptions: ThemedSelectOption[] = profiles
    .filter(
      (profile) =>
        !profile.isHidden || profile.id === draft.video.transcodingProfileId,
    )
    .map((profile) => [
      profile.id,
      profile.name,
      {
        subtitle: `${profile.kind === "builtin" ? "Built-in" : "Advanced"} · ${profile.ladder
          .filter((rung) => rung.enabled)
          .map((rung) => rung.quality)
          .join(", ")}`,
      },
    ]);

  const change = (
    next: (current: MediaProcessingSettings) => MediaProcessingSettings,
  ) => {
    update.reset();
    setDraft(next);
  };
  const setVideo = (changes: Partial<MediaProcessingSettings["video"]>) =>
    change((current) => ({
      ...current,
      video: { ...current.video, ...changes },
    }));
  const setAudio = (changes: Partial<MediaProcessingSettings["audio"]>) =>
    change((current) => ({
      ...current,
      audio: { ...current.audio, ...changes },
    }));
  const setImages = (changes: Partial<MediaProcessingSettings["images"]>) =>
    change((current) => ({
      ...current,
      images: { ...current.images, ...changes },
    }));

  const toggleBitrate = (kbps: number, on: boolean) =>
    setAudio({
      bitratesKbps: on
        ? [...draft.audio.bitratesKbps, kbps].sort((a, b) => a - b)
        : draft.audio.bitratesKbps.filter((value) => value !== kbps),
    });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (readOnly || !parsed.success || !isDirty || update.isPending) return;
    update.mutate(changedFields(parsed.data, saved), {
      onSuccess: (response) => {
        setDraft(response.settings);
        setWidthsText(formatWidths(response.settings.images.variantWidths));
        setNotice?.("Video processing settings saved.");
      },
    });
  };

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      {readOnly ? (
        <VideoNotice
          tone="info"
          title="Only administrators can change these settings."
        />
      ) : null}
      <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
        <section
          aria-label="Processing settings"
          className={`${surfaceClass} grid gap-6 p-5 sm:p-6`}
        >
          <SettingsGroup
            id="platform-video-profile-heading"
            title="Videos"
            description="Every new video is encoded with the site profile. Manage the profiles in Transcoding profiles."
          >
            {/* A third of the row is plenty for a profile name. */}
            <div className="grid gap-4 sm:grid-cols-3">
              <SelectField
                id="platform-video-site-profile"
                label="Site profile"
                value={draft.video.transcodingProfileId}
                options={profileOptions}
                disabled={readOnly}
                onChange={(transcodingProfileId) =>
                  setVideo({ transcodingProfileId })
                }
                hint="Changing it affects new uploads only."
                problem={problems.get("video.transcodingProfileId")}
              />
            </div>
            <ChoiceCards
              name="platform-video-playable-when"
              legend="When learners can play"
              options={PLAYABLE_WHEN_OPTIONS}
              value={draft.video.playableWhen}
              onChange={(playableWhen) => setVideo({ playableWhen })}
            />
          </SettingsGroup>

          <SettingsGroup
            id="platform-video-audio-heading"
            title="Audio lessons"
            description="Audio lessons are streamed at each bitrate below; the player picks one for the learner's connection."
          >
            <fieldset className="m-0 min-w-0 border-0 p-0">
              <legend className="mb-1.5 text-[13px] font-medium text-(--text)">
                Bitrates
              </legend>
              <div className="flex flex-wrap gap-1">
                {AUDIO_BITRATE_CHOICES.map((kbps) => {
                  const checked = draft.audio.bitratesKbps.includes(kbps);
                  return (
                    <Checkbox
                      key={kbps}
                      id={`platform-video-audio-bitrate-${kbps}`}
                      checked={checked}
                      disabled={
                        readOnly ||
                        (!checked &&
                          draft.audio.bitratesKbps.length >= MAX_AUDIO_BITRATES)
                      }
                      onCheckedChange={(on) => toggleBitrate(kbps, on)}
                      label={`${kbps} kbps`}
                    />
                  );
                })}
              </div>
              <p
                className={`mt-1.5 text-xs ${problems.has("audio.bitratesKbps") ? "text-rose-500" : "text-(--muted)"}`}
              >
                {problems.has("audio.bitratesKbps")
                  ? "Choose between one and four bitrates."
                  : "One to four. 64 and 128 kbps suit most spoken lessons."}
              </p>
            </fieldset>
            <ChoiceCards
              name="platform-video-audio-channels"
              legend="Channels"
              options={CHANNEL_OPTIONS}
              value={draft.audio.channels}
              onChange={(channels) => setAudio({ channels })}
            />
            <ChoiceCards
              name="platform-video-audio-codec"
              legend="Codec"
              options={CODEC_OPTIONS}
              value={draft.audio.codec}
              onChange={(codec) => setAudio({ codec })}
            />
            <label className="flex items-center justify-between gap-4 text-sm font-medium text-(--text)">
              <span>
                Even out loudness
                <span className="block text-xs font-normal text-(--muted)">
                  Brings every lesson to the same volume (EBU R128).
                </span>
              </span>
              <Switch
                checked={draft.audio.normalize}
                onChange={(normalize) => setAudio({ normalize })}
                label="Even out the loudness of audio lessons"
              />
            </label>
          </SettingsGroup>

          <SettingsGroup
            id="platform-video-images-heading"
            title="Images"
            description="Uploaded images are also saved as WebP at these widths, so pages load a size that fits. Leave the widths empty to make sizes only when they are asked for."
          >
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
              <TextField
                id="platform-video-image-widths"
                label="Widths (pixels)"
                value={widthsText}
                maxLength={80}
                placeholder="320, 640, 960, 1280, 1920"
                hint={
                  problems.has("images.variantWidths") ||
                  [...problems.keys()].some((key) =>
                    key.startsWith("images.variantWidths."),
                  )
                    ? "Up to 12 widths, each 16 to 4096 pixels, separated by commas."
                    : "Separated by commas, up to 12."
                }
                onChange={(text) => {
                  setWidthsText(text);
                  setImages({ variantWidths: parseWidths(text) });
                }}
              />
              <NumberField
                id="platform-video-image-quality"
                label="Quality"
                value={draft.images.quality}
                min={30}
                max={100}
                onChange={(quality) =>
                  setImages({ quality: quality ?? Number.NaN })
                }
                hint="30 to 100; 80 is a good balance."
                problem={
                  problems.has("images.quality")
                    ? "Enter a quality from 30 to 100."
                    : undefined
                }
                disabled={readOnly}
              />
            </div>
          </SettingsGroup>
          {/* One Save for the whole card, at its foot, as on the General tab. */}
          {firstProblem && isDirty ? (
            <p className="text-xs text-rose-500" role="alert">
              {firstProblem}
            </p>
          ) : null}
          {saveError ? (
            <p className="text-xs text-rose-500" role="alert">
              {saveError}
            </p>
          ) : null}

          {readOnly ? null : (
            <div className="flex justify-end gap-2 border-t border-(--border) pt-5">
              {isDirty ? (
                <Button
                  variant="quiet"
                  motion="static"
                  onClick={() => {
                    update.reset();
                    setDraft(saved);
                    setWidthsText(formatWidths(saved.images.variantWidths));
                  }}
                >
                  Discard
                </Button>
              ) : null}
              <Button
                type="submit"
                motion="static"
                disabled={!isDirty || !parsed.success || update.isPending}
              >
                {update.isPending ? (
                  <CircleNotch size={16} className="animate-spin" />
                ) : null}
                Save video processing
              </Button>
            </div>
          )}
        </section>
      </fieldset>
    </form>
  );
}
