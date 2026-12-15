import type { TranscodingProfile } from "@veolms/contracts";
import { useState } from "react";
import { SettingsSection } from "../../home-page-settings/homePageSettingsControls";
import { getApiError } from "../../lib/api-error";
import { useTranscodingPreview } from "../../services/media-processing";
import {
  rowDividerClassName,
  StatusChip,
  tableHeaderClassName,
} from "../../team/TeamBits";
import type { ThemedSelectOption } from "../../ThemedSelect";
import { formatBitrate, SelectField } from "./videoProcessingControls";

const SOURCE_SIZES: readonly ThemedSelectOption[] = [
  ["3840x2160", "3840 × 2160 (4K)"],
  ["2560x1440", "2560 × 1440"],
  ["1920x1080", "1920 × 1080 (Full HD)"],
  ["1280x720", "1280 × 720"],
  ["854x480", "854 × 480"],
];

/**
 * What the saved profile makes from a source of a chosen size: each planned
 * rendition (or why it is skipped) and the FFmpeg arguments the worker runs.
 */
export function TranscodingPreviewPanel({
  profile,
  hasUnsavedChanges,
}: {
  profile: TranscodingProfile;
  hasUnsavedChanges: boolean;
}) {
  const [size, setSize] = useState("1920x1080");
  const [width, height] = size.split("x").map(Number) as [number, number];
  const preview = useTranscodingPreview(
    {
      profileId: profile.id,
      sourceWidth: width,
      sourceHeight: height,
      sourceFps: 30,
      hasAudio: true,
    },
    profile.updatedAt,
  );

  return (
    <SettingsSection
      id="transcoding-preview-heading"
      title="Preview"
      description={
        hasUnsavedChanges
          ? "Shows the saved profile. Save to preview your changes."
          : "What this profile makes from a 30 fps source with sound."
      }
    >
      <div className="sm:max-w-72">
        <SelectField
          id="transcoding-preview-source"
          label="Source size"
          value={size}
          options={SOURCE_SIZES}
          onChange={setSize}
        />
      </div>
      {preview.isError ? (
        <p role="alert" className="text-sm text-rose-500">
          {getApiError(preview.error).message ||
            "The preview could not be loaded."}
        </p>
      ) : !preview.data ? (
        <p role="status" className="text-sm text-(--muted)">
          Loading the preview…
        </p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-xl border border-(--border)">
            <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
              <thead className={tableHeaderClassName}>
                <tr>
                  <th scope="col" className="px-3 py-2.5">
                    Quality
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Size
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    FPS
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Video
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Peak / buffer
                  </th>
                  <th scope="col" className="px-3 py-2.5">
                    Audio
                  </th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {preview.data.renditions.map((rendition) => (
                  <tr key={rendition.quality} className={rowDividerClassName}>
                    <td className="px-3 py-2 font-semibold text-(--text)">
                      {rendition.quality}
                      {rendition.status === "not_applicable" ? (
                        <span className="ml-2">
                          <StatusChip tone="neutral">
                            Skipped: taller than source
                          </StatusChip>
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2">
                      {rendition.width} × {rendition.height}
                    </td>
                    <td className="px-3 py-2">{rendition.fps}</td>
                    <td className="px-3 py-2">
                      {formatBitrate(rendition.videoBitrateKbps)}
                    </td>
                    <td className="px-3 py-2">
                      {formatBitrate(rendition.maxBitrateKbps)} /{" "}
                      {formatBitrate(rendition.bufferSizeKbps)}
                    </td>
                    <td className="px-3 py-2">
                      {rendition.audioBitrateKbps} kbps
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="min-w-0">
            <p className="mb-1.5 text-[13px] font-medium text-(--text)">
              FFmpeg arguments
            </p>
            <pre className="m-0 max-h-72 overflow-auto rounded-xl bg-[color-mix(in_srgb,var(--text)_6%,transparent)] p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all text-(--text-secondary)">
              {preview.data.ffmpegArgs.join(" ")}
            </pre>
          </div>
        </>
      )}
    </SettingsSection>
  );
}
