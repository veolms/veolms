/**
 * Small HLS master-playlist helpers for the media worker: list a master's
 * variant playlists (to verify them in storage) and merge masters written
 * by separate FFmpeg runs (the `first_ready` flow).
 */

export interface MasterVariant {
  /** The `#EXT-X-STREAM-INF:` line. */
  info: string;
  /** The playlist URI line that follows it. */
  uri: string;
  bandwidth: number;
}

export function parseMasterVariants(master: string): MasterVariant[] {
  const lines = master.split(/\r?\n/).map((line) => line.trim());
  const variants: MasterVariant[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line.startsWith("#EXT-X-STREAM-INF:")) continue;
    let j = i + 1;
    while (j < lines.length && (lines[j] === "" || lines[j]!.startsWith("#")))
      j++;
    const uri = lines[j];
    if (!uri) continue;
    const bandwidth = Number(/[:,]BANDWIDTH=(\d+)/.exec(line)?.[1] ?? 0);
    variants.push({ info: line, uri, bandwidth });
    i = j;
  }
  return variants;
}

/** Every playlist a master points at (variants and media renditions). */
export function listMasterPlaylistUris(master: string): string[] {
  const uris = parseMasterVariants(master).map((variant) => variant.uri);
  for (const match of master.matchAll(/#EXT-X-MEDIA:[^\n]*URI="([^"]+)"/g)) {
    if (match[1]) uris.push(match[1]);
  }
  return [...new Set(uris)];
}

/**
 * One master from several: header tags of the first, every audio track
 * (`#EXT-X-MEDIA`, which the variants point at by group), then every
 * variant (later masters win on a duplicate URI), highest bandwidth first.
 */
export function mergeMasterPlaylists(masters: readonly string[]): string {
  const byUri = new Map<string, MasterVariant>();
  const media = new Map<string, string>();
  for (const master of masters) {
    for (const variant of parseMasterVariants(master)) {
      byUri.set(variant.uri, variant);
    }
    for (const line of master.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("#EXT-X-MEDIA:")) continue;
      media.set(/URI="([^"]+)"/.exec(trimmed)?.[1] ?? trimmed, trimmed);
    }
  }
  const header = (masters[0] ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) =>
        line === "#EXTM3U" ||
        line.startsWith("#EXT-X-VERSION:") ||
        line === "#EXT-X-INDEPENDENT-SEGMENTS",
    );
  if (!header.includes("#EXTM3U")) header.unshift("#EXTM3U");
  const variants = [...byUri.values()].sort(
    (a, b) => b.bandwidth - a.bandwidth,
  );
  return `${[
    ...header,
    ...media.values(),
    ...variants.flatMap((variant) => [variant.info, variant.uri]),
  ].join("\n")}\n`;
}
