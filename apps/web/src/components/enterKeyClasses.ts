/**
 * The action is drawn as the Enter key of a keyboard, in the accent's
 * colour: a cap with a lit top edge standing on a darker side, which it
 * sinks into while it is pressed, by the pointer or by the Enter key itself
 * (see `useEnterKeyAction`), with the sound of a mechanical keyboard's
 * (see `enterKeySound`). It is named for the key, "Enter", whatever the
 * learner is to do in the course; the line beside it says that. The key's
 * own sign follows its name on every screen, touch screens included.
 */
export const enterKeyClasses = [
  "[--key-side:color-mix(in_srgb,var(--accent)_56%,black)]",
  // An accent that is nearly black (the codex palette by day) has no darker
  // shade left to stand on: its side would vanish into the cap. There the
  // side is a slightly lighter shade of the same hue instead, so the key still reads
  // as raised. The step is 1 only when the darkened accent falls under 0.22
  // lightness, so every other palette keeps the side it has.
  "supports-[color:oklch(from_white_l_c_h)]:[--key-side:oklab(from_color-mix(in_srgb,var(--accent)_56%,black)_calc(l_+_0.2_*_clamp(0,(0.22_-_l)_*_1000,1))_a_b)]",
  "mb-1 rounded-[0.625rem]!",
  "shadow-[inset_0_1px_0_rgb(255_255_255/0.5),inset_0_-1px_0_rgb(0_0_0/0.14),0_4px_0_var(--key-side),0_10px_16px_-6px_rgb(0_0_0/0.65)]!",
  "transition-[background-color,box-shadow,translate]! duration-75! motion-reduce:transition-none!",
  "active:translate-y-0.75 active:shadow-[inset_0_1px_0_rgb(255_255_255/0.35),inset_0_-1px_0_rgb(0_0_0/0.14),0_1px_0_var(--key-side),0_3px_6px_-3px_rgb(0_0_0/0.6)]!",
  "data-pressed:translate-y-0.75 data-pressed:shadow-[inset_0_1px_0_rgb(255_255_255/0.35),inset_0_-1px_0_rgb(0_0_0/0.14),0_1px_0_var(--key-side),0_3px_6px_-3px_rgb(0_0_0/0.6)]!",
].join(" ");
