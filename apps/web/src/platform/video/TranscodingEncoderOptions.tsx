import type {
  MediaWorker,
  TranscodingEncoderSettings,
} from "@veolms/contracts";
import type { ReactNode } from "react";
import {
  Switch,
  TextField,
} from "../../home-page-settings/homePageSettingsControls";
import {
  AUDIO_CHANNEL_OPTIONS,
  AUDIO_CODEC_OPTIONS,
  CODEC_OPTIONS,
  CODEC_SUPPORT_WARNING,
  DEINTERLACE_OPTIONS,
  FPS_CAP_OPTIONS,
  fpsCapFromOption,
  hwaccelOptions,
  PIXEL_FORMAT_OPTIONS,
  PRESET_OPTIONS,
  RATE_CONTROL_OPTIONS,
  SEGMENT_FORMAT_OPTIONS,
  SEGMENT_SECONDS_OPTIONS,
  TUNE_OPTIONS,
} from "./transcodingOptions";
import { NumberField, SelectField } from "./videoProcessingControls";

type Encoder = TranscodingEncoderSettings;

/** A switch with its words, as the Invoice tab lays one out. */
function SwitchRow({
  label,
  note,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  note: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex items-center justify-between gap-4 text-sm font-medium text-(--text)">
      <span>
        {label}
        <span className="block text-xs font-normal text-(--muted)">{note}</span>
      </span>
      <Switch
        checked={checked}
        onChange={onChange}
        label={label}
        disabled={disabled}
      />
    </label>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0">
      <legend className="mb-3 text-xs font-bold tracking-wider text-(--muted) uppercase">
        {title}
      </legend>
      {children}
    </fieldset>
  );
}

/**
 * Every typed encoder option of an Advanced profile (the contract's
 * `transcodingEncoderSettingsSchema`), grouped as video, delivery, audio,
 * hardware and limits.
 */
export function TranscodingEncoderOptions({
  encoder,
  onChange,
  problems,
  workers,
}: {
  encoder: Encoder;
  onChange: (changes: Partial<Encoder>) => void;
  problems: ReadonlyMap<string, string>;
  workers: readonly MediaWorker[] | undefined;
}) {
  const problem = (field: keyof Encoder) => problems.get(`encoder.${field}`);
  const hwaccel = hwaccelOptions(workers, encoder.hwaccel);
  const id = (field: keyof Encoder) => `transcoding-encoder-${field}`;
  const whole = (field: keyof Encoder) => (value: number | null) =>
    onChange({ [field]: value ?? Number.NaN } as Partial<Encoder>);

  return (
    <div className="grid gap-7">
      <Group title="Video">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            id={id("videoCodec")}
            label="Codec"
            value={encoder.videoCodec}
            options={CODEC_OPTIONS}
            onChange={(videoCodec) => onChange({ videoCodec })}
            problem={problem("videoCodec")}
            hint={
              CODEC_SUPPORT_WARNING[encoder.videoCodec] ? (
                <span className="text-amber-500">
                  {CODEC_SUPPORT_WARNING[encoder.videoCodec]}
                </span>
              ) : undefined
            }
          />
          <SelectField
            id={id("rateControl")}
            label="Rate control"
            value={encoder.rateControl}
            options={RATE_CONTROL_OPTIONS}
            onChange={(rateControl) =>
              onChange(
                rateControl === "vbr"
                  ? { rateControl }
                  : { rateControl, twoPass: false },
              )
            }
            problem={problem("rateControl")}
          />
          <NumberField
            id={id("crf")}
            label="CRF"
            value={encoder.crf}
            min={16}
            max={35}
            onChange={whole("crf")}
            problem={problem("crf")}
            hint={
              encoder.rateControl === "capped_crf"
                ? "16 to 35; lower is better quality and larger files."
                : "Used with capped CRF only."
            }
          />
          <SelectField
            id={id("preset")}
            label="Preset"
            value={encoder.preset}
            options={PRESET_OPTIONS}
            onChange={(preset) => onChange({ preset })}
            problem={problem("preset")}
            hint="Slower presets make smaller files and take longer."
          />
          <SelectField
            id={id("tune")}
            label="Tune"
            value={encoder.tune}
            options={TUNE_OPTIONS}
            onChange={(tune) => onChange({ tune })}
            problem={problem("tune")}
          />
          <SelectField
            id={id("fpsCap")}
            label="Frame-rate cap"
            value={encoder.fpsCap === null ? "source" : String(encoder.fpsCap)}
            options={FPS_CAP_OPTIONS}
            onChange={(value) => onChange({ fpsCap: fpsCapFromOption(value) })}
            problem={problem("fpsCap")}
          />
          <SelectField
            id={id("pixelFormat")}
            label="Pixel format"
            value={encoder.pixelFormat}
            options={PIXEL_FORMAT_OPTIONS}
            onChange={(pixelFormat) => onChange({ pixelFormat })}
            problem={problem("pixelFormat")}
            hint="10-bit needs HEVC or AV1 to play on most devices."
          />
          <SelectField
            id={id("deinterlace")}
            label="Deinterlace"
            value={encoder.deinterlace}
            options={DEINTERLACE_OPTIONS}
            onChange={(deinterlace) => onChange({ deinterlace })}
            problem={problem("deinterlace")}
          />
        </div>
        <SwitchRow
          label="Two-pass encoding"
          note={
            encoder.rateControl === "vbr"
              ? "Better quality for the same size; takes about twice as long."
              : "Only with VBR rate control."
          }
          checked={encoder.twoPass}
          disabled={encoder.rateControl !== "vbr"}
          onChange={(twoPass) => onChange({ twoPass })}
        />
      </Group>

      <Group title="Delivery">
        <div className="grid gap-4 sm:grid-cols-3">
          <SelectField
            id={id("segmentSeconds")}
            label="Segment length"
            value={String(encoder.segmentSeconds)}
            options={SEGMENT_SECONDS_OPTIONS}
            onChange={(value) =>
              onChange({
                segmentSeconds: Number(value) as Encoder["segmentSeconds"],
              })
            }
            problem={problem("segmentSeconds")}
          />
          <SelectField
            id={id("segmentFormat")}
            label="Segment format"
            value={encoder.segmentFormat}
            options={SEGMENT_FORMAT_OPTIONS}
            onChange={(segmentFormat) => onChange({ segmentFormat })}
            problem={problem("segmentFormat")}
          />
          <NumberField
            id={id("keyframeIntervalSeconds")}
            label="Keyframe interval (s)"
            value={encoder.keyframeIntervalSeconds}
            min={1}
            max={10}
            onChange={whole("keyframeIntervalSeconds")}
            problem={problem("keyframeIntervalSeconds")}
            hint="1 to 10; usually the segment length."
          />
        </div>
      </Group>

      <Group title="Audio">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            id={id("audioCodec")}
            label="Audio codec"
            value={encoder.audioCodec}
            options={AUDIO_CODEC_OPTIONS}
            onChange={(audioCodec) => onChange({ audioCodec })}
            problem={problem("audioCodec")}
            hint={
              encoder.audioCodec === "opus"
                ? "Older iPhones and Safari versions cannot play Opus."
                : undefined
            }
          />
          <SelectField
            id={id("audioChannels")}
            label="Channels"
            value={encoder.audioChannels}
            options={AUDIO_CHANNEL_OPTIONS}
            onChange={(audioChannels) => onChange({ audioChannels })}
            problem={problem("audioChannels")}
          />
        </div>
        <SwitchRow
          label="Even out loudness"
          note="EBU R128, to −16 LUFS, so every lesson plays at the same volume."
          checked={encoder.loudnessNormalize}
          onChange={(loudnessNormalize) => onChange({ loudnessNormalize })}
        />
      </Group>

      <Group title="Workers">
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            id={id("hwaccel")}
            label="Hardware encoding"
            value={encoder.hwaccel}
            options={hwaccel.options}
            onChange={(value) => onChange({ hwaccel: value })}
            problem={problem("hwaccel")}
            hint={
              hwaccel.reported.length === 0
                ? "No online worker reports a hardware encoder, so only the CPU is offered. Start a worker with a GPU to choose one."
                : "Only workers with this encoder take the job."
            }
          />
          <TextField
            id={id("requiredTag")}
            label="Required worker tag"
            value={encoder.requiredTag ?? ""}
            maxLength={32}
            placeholder="Any worker"
            hint={
              problem("requiredTag") ??
              "Only workers started with this tag take the job. Lower-case letters, digits, - and _."
            }
            onChange={(value) =>
              onChange({ requiredTag: value.trim() === "" ? null : value })
            }
          />
        </div>
      </Group>

      <Group title="Thumbnails and limits">
        <SwitchRow
          label="Thumbnails and storyboard"
          note="A poster image, and preview frames shown while seeking."
          checked={encoder.thumbnails}
          onChange={(thumbnails) => onChange({ thumbnails })}
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <NumberField
            id={id("storyboardIntervalSeconds")}
            label="Storyboard every (s)"
            value={encoder.storyboardIntervalSeconds}
            min={2}
            max={60}
            disabled={!encoder.thumbnails}
            onChange={whole("storyboardIntervalSeconds")}
            problem={problem("storyboardIntervalSeconds")}
            hint="2 to 60 seconds."
          />
          <NumberField
            id={id("maxDurationMinutes")}
            label="Longest video (minutes)"
            value={encoder.maxDurationMinutes}
            min={1}
            max={24 * 60}
            onChange={whole("maxDurationMinutes")}
            problem={problem("maxDurationMinutes")}
            hint="Longer sources fail instead of encoding."
          />
          <NumberField
            id={id("maxSourceHeight")}
            label="Tallest source (pixels)"
            value={encoder.maxSourceHeight}
            min={144}
            max={4320}
            onChange={whole("maxSourceHeight")}
            problem={problem("maxSourceHeight")}
            hint="144 to 4320; 2160 is 4K."
          />
        </div>
      </Group>
    </div>
  );
}
