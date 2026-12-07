import { InfoIcon as Info } from "@phosphor-icons/react/Info";
import { WarningIcon as Warning } from "@phosphor-icons/react/Warning";
import { useState, type ReactNode } from "react";
import { fieldClass } from "../../home-page-settings/homePageSettingsControls";
import { useCurrentUser } from "../../services/auth";
import { useCapabilities } from "../../services/authorization/authorization.queries";
import { SETTINGS_SELECT_TRIGGER } from "../../settings/SettingsControls";
import { hasAdminRole } from "../../shell/workspaceRole";
import { ThemedSelect, type ThemedSelectOption } from "../../ThemedSelect";

/**
 * Small pieces shared by Platform → Video processing, Transcoding profiles
 * and Media workers. Fields follow the Invoice tab's (`fieldClass`, labels
 * above), so these tabs read like the rest of Platform.
 */

/** The one line that starts the worker beside the API (see ecosystem.config.cjs). */
export const MEDIA_WORKER_START_COMMAND =
  "pm2 start ecosystem.config.cjs --only veolms-media-worker";

/**
 * Whether the signed-in account is an administrator. The API keeps saving
 * the site's processing settings, and extra FFmpeg arguments, to them; the
 * page shows everyone else the same values without the controls to change
 * them.
 */
export function useIsPlatformAdmin(): boolean {
  const { data: currentUser } = useCurrentUser();
  return hasAdminRole(currentUser?.roles);
}

/**
 * Whether the account may save the site's processing settings: the API
 * asks for `platform.settings.update`, which administrators hold.
 */
export function useCanUpdateMediaProcessingSettings(): boolean {
  const isAdmin = useIsPlatformAdmin();
  const { data: capabilities } = useCapabilities();
  return (
    isAdmin ||
    (capabilities?.permissions ?? []).includes("platform.settings.update")
  );
}

/** A highlighted line above a section: a warning or a plain note. */
export function VideoNotice({
  tone,
  title,
  children,
}: {
  tone: "warning" | "info";
  title: string;
  children?: ReactNode;
}) {
  const Icon = tone === "warning" ? Warning : Info;
  return (
    <div
      role={tone === "warning" ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${
        tone === "warning"
          ? "border-amber-500/25 bg-amber-500/10"
          : "border-(--border) bg-(--surface)"
      }`}
    >
      <Icon
        size={20}
        weight="duotone"
        aria-hidden="true"
        className={`mt-px shrink-0 ${tone === "warning" ? "text-amber-500" : "text-(--accent)"}`}
      />
      <div className="min-w-0">
        <p className="font-semibold text-(--text)">{title}</p>
        {children ? (
          <div className="mt-1 leading-relaxed text-(--text-secondary)">
            {children}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A command or setting shown as code, selectable in one click. */
export function InlineCode({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-md bg-[color-mix(in_srgb,var(--text)_8%,transparent)] px-1.5 py-0.5 font-mono text-[0.8em] break-all text-(--text) select-all">
      {children}
    </code>
  );
}

const DISPATCH_STRATEGY_LABELS: Readonly<Record<string, string>> = {
  worker: "Built-in media worker",
  mediaconvert: "AWS MediaConvert",
  inbuilt: "AWS MediaConvert",
  direct: "On the API server",
  "api-server": "On the API server",
  distributed: "External workers",
  "worker-vm": "External worker VM",
  lambda: "AWS Lambda",
  fleet: "Fleet manager",
};

export const dispatchStrategyLabel = (strategy: string) =>
  DISPATCH_STRATEGY_LABELS[strategy] ?? strategy;

/**
 * Which processing method the API uses (`VIDEO_DISPATCH_STRATEGY`), and,
 * when it is not the built-in worker, that these settings wait for it.
 */
export function ProcessingMethodNotice({
  dispatchStrategy,
}: {
  dispatchStrategy: string | undefined;
}) {
  if (!dispatchStrategy) return null;
  if (dispatchStrategy === "worker") {
    return (
      <VideoNotice tone="info" title="Processing method: built-in media worker">
        New videos and audio lessons are encoded by your media workers with the
        settings below.
      </VideoNotice>
    );
  }
  return (
    <VideoNotice
      tone="warning"
      title={`Processing method: ${dispatchStrategyLabel(dispatchStrategy)}`}
    >
      The built-in media worker is not the active processing method, so these
      settings are saved but not used yet. To use it, set{" "}
      <InlineCode>VIDEO_DISPATCH_STRATEGY=worker</InlineCode> in the API&rsquo;s
      environment, restart the API and start a worker.
    </VideoNotice>
  );
}

/** A field's label, the hint or problem under it, and their ids. */
function FieldFrame({
  id,
  label,
  hint,
  problem,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  problem?: string | undefined;
  children: ReactNode;
}) {
  const note = problem ?? hint;
  return (
    <div className="min-w-0">
      <label
        htmlFor={id}
        className="mb-1.5 block text-[13px] font-medium text-(--text)"
      >
        {label}
      </label>
      {children}
      {note ? (
        <p
          id={`${id}-hint`}
          className={`mt-1.5 text-xs leading-relaxed ${problem ? "text-rose-500" : "text-(--muted)"}`}
        >
          {note}
        </p>
      ) : null}
    </div>
  );
}

const sameNumber = (a: number | null, b: number | null) =>
  a === b || (Number.isNaN(a) && Number.isNaN(b));

/**
 * A whole-number field. Empty means `null` when `nullable` (the field's
 * "auto"), and otherwise NaN, which the contract's schema then reports.
 * Keeps what is typed ("0", "12.") while it reads as the same number.
 */
export function NumberField({
  id,
  label,
  value,
  onChange,
  min,
  max,
  nullable = false,
  placeholder,
  hint,
  problem,
  disabled,
  compact = false,
}: {
  id: string;
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  nullable?: boolean;
  placeholder?: string;
  hint?: ReactNode;
  problem?: string | undefined;
  disabled?: boolean;
  /** In a table cell: no visible label (the column names it). */
  compact?: boolean;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const parse = (raw: string): number | null =>
    raw.trim() === "" ? (nullable ? null : Number.NaN) : Number(raw);
  const shown =
    typed !== null && sameNumber(parse(typed), value)
      ? typed
      : value === null || Number.isNaN(value)
        ? ""
        : String(value);

  const input = (
    <input
      id={id}
      type="number"
      inputMode="numeric"
      step={1}
      min={min}
      max={max}
      value={shown}
      disabled={disabled}
      placeholder={placeholder}
      aria-label={compact ? label : undefined}
      aria-invalid={problem ? true : undefined}
      aria-describedby={
        !compact && (problem ?? hint) ? `${id}-hint` : undefined
      }
      title={compact ? problem : undefined}
      onChange={(event) => {
        setTyped(event.target.value);
        onChange(parse(event.target.value));
      }}
      className={`${fieldClass} tabular-nums disabled:opacity-60 ${compact ? `h-9 min-w-20 px-2.5 ${problem ? "border-rose-500!" : ""}` : "h-11"}`}
    />
  );
  if (compact) return input;
  return (
    <FieldFrame id={id} label={label} hint={hint} problem={problem}>
      {input}
    </FieldFrame>
  );
}

/** A labelled picker for a form, drawn as Settings' selects are. */
export function SelectField<Value extends string>({
  id,
  label,
  value,
  options,
  onChange,
  hint,
  problem,
  disabled,
}: {
  id: string;
  label: string;
  value: Value;
  options: readonly ThemedSelectOption<Value>[];
  onChange: (value: Value) => void;
  hint?: ReactNode;
  problem?: string | undefined;
  disabled?: boolean;
}) {
  return (
    <FieldFrame id={id} label={label} hint={hint} problem={problem}>
      <ThemedSelect
        id={id}
        ariaLabel={label}
        value={value}
        options={options}
        disabled={disabled}
        onValueChange={onChange}
        triggerClassName={`${SETTINGS_SELECT_TRIGGER} w-full! min-h-11!`}
      />
    </FieldFrame>
  );
}

/** Turns a schema's issues into the first message for each field path. */
export function issuesByPath(
  issues: readonly { path: readonly PropertyKey[]; message: string }[],
): Map<string, string> {
  const problems = new Map<string, string>();
  for (const issue of issues) {
    const key = issue.path.map(String).join(".");
    if (!problems.has(key)) problems.set(key, issue.message);
  }
  return problems;
}

/** "2700 kbps", "1.2 Mbps". */
export function formatBitrate(kbps: number): string {
  return kbps >= 1000
    ? `${(kbps / 1000).toFixed(kbps % 1000 === 0 ? 0 : 1)} Mbps`
    : `${kbps} kbps`;
}
