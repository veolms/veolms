/** A fixed hue, held readable as words or an icon in every theme (see
    `--tone-min-l` in theme-contract.css). */
export function readableTone(color: string): string {
  return `oklch(from ${color} clamp(var(--tone-min-l), l, var(--tone-max-l)) c h)`;
}
