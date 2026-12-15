import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { WarningIcon as Warning } from "@phosphor-icons/react/Warning";
import {
  updateTranscodingProfileRequestSchema,
  type TranscodingEncoderSettings,
  type TranscodingProfile,
  type TranscodingRung,
  type UpdateTranscodingProfileRequest,
} from "@veolms/contracts";
import { useState, type FormEvent } from "react";
import { Button } from "../../components/Button";
import {
  fieldClass,
  SettingsSection,
  TextField,
} from "../../home-page-settings/homePageSettingsControls";
import { getApiError } from "../../lib/api-error";
import {
  useMediaWorkers,
  useUpdateTranscodingProfile,
} from "../../services/media-processing";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import { chipClassName, StatusChip } from "../../team/TeamBits";
import { TranscodingEncoderOptions } from "./TranscodingEncoderOptions";
import {
  AdvancedLadderTable,
  BuiltinQualityList,
} from "./TranscodingLadderTable";
import { TranscodingPreviewPanel } from "./TranscodingPreviewPanel";
import {
  InlineCode,
  issuesByPath,
  useCanUpdateMediaProcessingSettings,
  useIsPlatformAdmin,
  VideoNotice,
} from "./videoProcessingControls";

interface ProfileDraft {
  name: string;
  ladder: TranscodingRung[];
  encoder: TranscodingEncoderSettings;
  /** One FFmpeg argument per line. */
  extraArgsText: string;
}

const draftOf = (profile: TranscodingProfile): ProfileDraft => ({
  name: profile.name,
  ladder: profile.ladder,
  encoder: profile.encoder,
  extraArgsText: profile.extraArgs.join("\n"),
});

/**
 * What a save sends. A built-in takes only its ticked rungs (the full
 * ladder, other values unchanged); an Advanced profile everything, and its
 * extra arguments only from an administrator.
 */
function requestOf(
  profile: TranscodingProfile,
  draft: ProfileDraft,
  isAdmin: boolean,
): UpdateTranscodingProfileRequest {
  if (profile.kind === "builtin") return { ladder: draft.ladder };
  return {
    name: draft.name,
    ladder: draft.ladder,
    encoder: draft.encoder,
    ...(isAdmin
      ? {
          extraArgs: draft.extraArgsText
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean),
        }
      : {}),
  };
}

/** One profile's editor, opened from Platform → Transcoding profiles. */
export function TranscodingProfileEditor({
  profile,
  isSiteProfile,
  onBack,
  setNotice,
}: {
  profile: TranscodingProfile;
  isSiteProfile: boolean;
  onBack: () => void;
  setNotice?: (message: string) => void;
}) {
  const isAdmin = useIsPlatformAdmin();
  const canChange = useCanUpdateMediaProcessingSettings();
  const isBuiltin = profile.kind === "builtin";
  const workers = useMediaWorkers();
  const update = useUpdateTranscodingProfile();
  const [draft, setDraft] = useState(() => draftOf(profile));
  const [confirmLeave, setConfirmLeave] = useState(false);

  const request = requestOf(profile, draft, isAdmin);
  const isDirty =
    JSON.stringify(request) !==
    JSON.stringify(requestOf(profile, draftOf(profile), isAdmin));
  const parsed = updateTranscodingProfileRequestSchema.safeParse(request);
  const problems = parsed.success
    ? new Map<string, string>()
    : issuesByPath(parsed.error.issues);
  const ladderProblem = problems.get("ladder");
  const firstProblem = problems.values().next().value ?? null;
  const saveError = update.isError ? getApiError(update.error).message : null;

  const change = (next: (current: ProfileDraft) => ProfileDraft) => {
    update.reset();
    setDraft(next);
  };
  const changeRung = (index: number, changes: Partial<TranscodingRung>) =>
    change((current) => ({
      ...current,
      ladder: current.ladder.map((rung, at) =>
        at === index ? { ...rung, ...changes } : rung,
      ),
    }));
  const changeEncoder = (changes: Partial<TranscodingEncoderSettings>) =>
    change((current) => ({
      ...current,
      encoder: { ...current.encoder, ...changes },
    }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canChange || !parsed.success || !isDirty || update.isPending) return;
    update.mutate(
      { id: profile.id, changes: parsed.data },
      // The tab opens a fresh editor on the saved profile.
      { onSuccess: () => setNotice?.(`${profile.name} saved.`) },
    );
  };

  return (
    <>
      <header className="settings-detail__header">
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => (isDirty ? setConfirmLeave(true) : onBack())}
            className="mb-2 inline-flex cursor-pointer items-center gap-1.5 rounded-lg text-xs font-semibold text-(--muted) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
          >
            <ArrowLeft size={14} weight="bold" aria-hidden="true" />
            All profiles
          </button>
          <h2 className="flex flex-wrap items-center gap-2">
            {profile.name}
            <span className={chipClassName}>
              {isBuiltin ? "Built-in" : "Advanced"}
            </span>
            {isSiteProfile ? (
              <StatusChip tone="accent">Site profile</StatusChip>
            ) : null}
          </h2>
          <p>
            {isBuiltin
              ? "Tick the qualities this profile makes. To change sizes, bitrates or encoder options, duplicate it as Advanced."
              : "Every size, bitrate and encoder option of this profile. Videos already processed keep their qualities."}
          </p>
        </div>
      </header>

      <form onSubmit={submit} className="grid gap-4" noValidate>
        {canChange ? null : (
          <VideoNotice
            tone="info"
            title="Only administrators can change transcoding profiles."
          />
        )}
        <fieldset
          disabled={!canChange}
          className="m-0 grid min-w-0 gap-4 border-0 p-0"
        >
          {isBuiltin ? (
            <SettingsSection
              id="transcoding-qualities-heading"
              title="Qualities"
              description="The player switches between these to suit each learner's connection. A quality taller than the source is skipped."
            >
              <BuiltinQualityList ladder={draft.ladder} onChange={changeRung} />
              {ladderProblem ? (
                <p role="alert" className="text-xs text-rose-500">
                  {ladderProblem}
                </p>
              ) : null}
            </SettingsSection>
          ) : (
            <>
              <SettingsSection
                id="transcoding-name-heading"
                title="Name"
                description="How the profile is listed in Video processing."
              >
                <TextField
                  id="transcoding-profile-name"
                  label="Name"
                  required
                  value={draft.name}
                  maxLength={80}
                  onChange={(name) =>
                    change((current) => ({ ...current, name }))
                  }
                />
              </SettingsSection>
              <SettingsSection
                id="transcoding-ladder-heading"
                title="Qualities"
                description="Tick the qualities to make. Leave width, peak, buffer or FPS cap empty for auto: the source's shape, 1.15 × and 2 × the bitrate, and the profile's cap."
              >
                <AdvancedLadderTable
                  ladder={draft.ladder}
                  onChange={changeRung}
                  problems={problems}
                />
                {ladderProblem ? (
                  <p role="alert" className="text-xs text-rose-500">
                    {ladderProblem}
                  </p>
                ) : null}
              </SettingsSection>
              <details className="group rounded-xl border border-(--border) bg-(--surface) [&_summary::-webkit-details-marker]:hidden">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 text-base font-semibold text-(--text) sm:px-6">
                  Advanced options
                  <span className="text-xs font-normal text-(--muted)">
                    Codec, rate control, segments, audio, hardware and limits
                  </span>
                </summary>
                <div className="border-t border-(--border) p-5 sm:p-6">
                  <TranscodingEncoderOptions
                    encoder={draft.encoder}
                    onChange={changeEncoder}
                    problems={problems}
                    workers={workers.data?.workers}
                  />
                </div>
              </details>
              {isAdmin ? (
                <ExtraArgsSection
                  value={draft.extraArgsText}
                  problem={
                    [...problems.entries()].find(([key]) =>
                      key.startsWith("extraArgs"),
                    )?.[1]
                  }
                  onChange={(extraArgsText) =>
                    change((current) => ({ ...current, extraArgsText }))
                  }
                />
              ) : null}
            </>
          )}
        </fieldset>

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
        {canChange ? (
          <div className="flex justify-end gap-2">
            {isDirty ? (
              <Button
                variant="quiet"
                motion="static"
                onClick={() => {
                  update.reset();
                  setDraft(draftOf(profile));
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
              Save profile
            </Button>
          </div>
        ) : null}
      </form>

      <TranscodingPreviewPanel profile={profile} hasUnsavedChanges={isDirty} />

      <ConfirmActionModal
        id="transcoding-profile-leave"
        isOpen={confirmLeave}
        onClose={() => setConfirmLeave(false)}
        onConfirm={() => {
          setConfirmLeave(false);
          onBack();
        }}
        icon={Warning}
        tone="danger"
        title="Leave without saving?"
        description="Your changes to this profile will be lost."
        cancelLabel="Keep editing"
        confirmLabel="Discard changes"
        pendingLabel="Leaving…"
      />
    </>
  );
}

/** Admins only: raw FFmpeg arguments, used only where a worker allows them. */
function ExtraArgsSection({
  value,
  problem,
  onChange,
}: {
  value: string;
  problem: string | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <SettingsSection
      id="transcoding-extra-args-heading"
      title="Extra FFmpeg arguments"
      description="Added to every encode with this profile, one argument per line (for example -x264-params on one line and its value on the next)."
    >
      <VideoNotice tone="warning" title="Only used where a worker allows it">
        A worker ignores these unless it is started with{" "}
        <InlineCode>MEDIA_WORKER_ALLOW_RAW_ARGS=true</InlineCode>. A wrong
        argument makes every encode with this profile fail.
      </VideoNotice>
      <div className="min-w-0">
        <label
          htmlFor="transcoding-extra-args"
          className="mb-1.5 block text-[13px] font-medium text-(--text)"
        >
          Arguments
        </label>
        <textarea
          id="transcoding-extra-args"
          rows={5}
          value={value}
          spellCheck={false}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={problem ? true : undefined}
          aria-describedby="transcoding-extra-args-hint"
          className={`${fieldClass} resize-y py-2.5 font-mono text-xs leading-relaxed`}
        />
        <p
          id="transcoding-extra-args-hint"
          className={`mt-1.5 text-xs ${problem ? "text-rose-500" : "text-(--muted)"}`}
        >
          {problem
            ? `${problem} Up to 40 arguments of up to 200 characters each.`
            : "Up to 40 arguments of up to 200 characters each."}
        </p>
      </div>
    </SettingsSection>
  );
}
