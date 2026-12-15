import type { TranscodingRung } from "@veolms/contracts";
import { Checkbox, CheckboxIndicator } from "../../components/Checkbox";
import { insetRowClass } from "../../home-page-settings/homePageSettingsControls";
import { tableHeaderClassName, rowDividerClassName } from "../../team/TeamBits";
import { formatBitrate, NumberField } from "./videoProcessingControls";

type RungChange = (index: number, changes: Partial<TranscodingRung>) => void;

/**
 * A built-in profile's qualities: staff tick which are made; the sizes and
 * bitrates are the profile's own and shown for reference.
 */
export function BuiltinQualityList({
  ladder,
  onChange,
}: {
  ladder: readonly TranscodingRung[];
  onChange: RungChange;
}) {
  return (
    <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">
      {ladder.map((rung, index) => (
        <li key={rung.quality} className={`${insetRowClass} px-1.5 py-1`}>
          <Checkbox
            id={`transcoding-rung-${rung.quality}`}
            checked={rung.enabled}
            onCheckedChange={(enabled) => onChange(index, { enabled })}
            className="w-full"
            label={
              <span className="flex w-full flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold text-(--text)">
                  {rung.quality}
                </span>
                <span className="text-xs text-(--muted) tabular-nums">
                  {formatBitrate(rung.videoBitrateKbps)} video ·{" "}
                  {rung.audioBitrateKbps} kbps audio
                </span>
              </span>
            }
          />
        </li>
      ))}
    </ul>
  );
}

const cell = "px-2 py-2 align-middle";

/**
 * An Advanced profile's ladder, every rung editable. Empty means "auto":
 * the width follows the source's shape, the peak is 1.15 × the bitrate,
 * the buffer 2 ×, and the frame rate the profile's cap.
 */
export function AdvancedLadderTable({
  ladder,
  onChange,
  problems,
}: {
  ladder: readonly TranscodingRung[];
  onChange: RungChange;
  problems: ReadonlyMap<string, string>;
}) {
  const problem = (index: number, field: keyof TranscodingRung) =>
    problems.get(`ladder.${index}.${field}`);
  const number = (
    index: number,
    field: Exclude<keyof TranscodingRung, "quality" | "enabled">,
    label: string,
    bounds: { min: number; max: number },
    nullable = false,
  ) => {
    const rung = ladder[index]!;
    return (
      <NumberField
        compact
        id={`transcoding-rung-${rung.quality}-${field}`}
        label={`${rung.quality} ${label}`}
        value={rung[field]}
        nullable={nullable}
        placeholder={nullable ? "auto" : undefined}
        min={bounds.min}
        max={bounds.max}
        problem={problem(index, field)}
        onChange={(value) =>
          onChange(index, {
            [field]: nullable ? value : (value ?? Number.NaN),
          } as Partial<TranscodingRung>)
        }
      />
    );
  };

  return (
    <div className="-mx-5 overflow-x-auto sm:-mx-6">
      <table className="w-full min-w-[56rem] border-collapse text-left text-sm">
        <thead className={tableHeaderClassName}>
          <tr>
            <th scope="col" className="py-2.5 pr-2 pl-5 sm:pl-6">
              Quality
            </th>
            <th scope="col" className={cell}>
              Height
            </th>
            <th scope="col" className={cell}>
              Width
            </th>
            <th scope="col" className={cell}>
              Video kbps
            </th>
            <th scope="col" className={cell}>
              Peak kbps
            </th>
            <th scope="col" className={cell}>
              Buffer kbps
            </th>
            <th scope="col" className={cell}>
              Audio kbps
            </th>
            <th scope="col" className={`${cell} pr-5 sm:pr-6`}>
              FPS cap
            </th>
          </tr>
        </thead>
        <tbody>
          {ladder.map((rung, index) => (
            <tr key={rung.quality} className={rowDividerClassName}>
              <th scope="row" className="py-2 pr-2 pl-3 text-left sm:pl-4">
                <label
                  htmlFor={`transcoding-rung-${rung.quality}-enabled`}
                  className="relative inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-2 font-semibold text-(--text) hover:bg-(--hover)"
                >
                  <input
                    id={`transcoding-rung-${rung.quality}-enabled`}
                    type="checkbox"
                    checked={rung.enabled}
                    onChange={(event) =>
                      onChange(index, { enabled: event.target.checked })
                    }
                    className="sr-only"
                  />
                  <CheckboxIndicator checked={rung.enabled} />
                  {rung.quality}
                </label>
              </th>
              <td className={cell}>
                {number(index, "height", "height", { min: 64, max: 4320 })}
              </td>
              <td className={cell}>
                {number(index, "width", "width", { min: 64, max: 7680 }, true)}
              </td>
              <td className={cell}>
                {number(index, "videoBitrateKbps", "video bitrate", {
                  min: 30,
                  max: 100_000,
                })}
              </td>
              <td className={cell}>
                {number(
                  index,
                  "maxBitrateKbps",
                  "peak bitrate",
                  { min: 30, max: 120_000 },
                  true,
                )}
              </td>
              <td className={cell}>
                {number(
                  index,
                  "bufferSizeKbps",
                  "buffer size",
                  { min: 30, max: 240_000 },
                  true,
                )}
              </td>
              <td className={cell}>
                {number(index, "audioBitrateKbps", "audio bitrate", {
                  min: 16,
                  max: 320,
                })}
              </td>
              <td className={`${cell} pr-5 sm:pr-6`}>
                {number(
                  index,
                  "fpsCap",
                  "frame-rate cap",
                  { min: 1, max: 120 },
                  true,
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
