let audioContext: AudioContext | null = null;
let lastTickAt = 0;

/**
 * Makes the sound context, the first time the person touches the mosaic.
 * The browser only allows sound after a touch, and the mosaic must stay
 * silent on page load, so nothing else ever makes the context.
 */
function createAudioContext() {
  if (audioContext) return audioContext;
  const AudioContextConstructor =
    window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioContextConstructor) return null;
  audioContext = new AudioContextConstructor();
  return audioContext;
}

/**
 * A soft tick: a sine that falls from 1500 to 850 Hz in 30 ms. Quieter when
 * the ticks come fast, so a quick sweep is not harsh.
 */
function playTickSound(context: AudioContext) {
  const now = context.currentTime;
  const gap = now - lastTickAt;
  lastTickAt = now;
  const output = context.createGain();
  output.gain.value = Math.min(0.2, Math.max(0.05, gap * 4));
  output.connect(context.destination);

  const tone = context.createOscillator();
  tone.type = "sine";
  tone.frequency.setValueAtTime(1500, now);
  tone.frequency.exponentialRampToValueAtTime(850, now + 0.03);
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.9, now);
  envelope.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
  tone.connect(envelope).connect(output);
  tone.start(now);
  tone.stop(now + 0.04);
}

/** A soft, low thock: a sine that falls from 320 to 140 Hz in 70 ms. */
function playThockSound(context: AudioContext) {
  const now = context.currentTime;
  const tone = context.createOscillator();
  tone.type = "sine";
  tone.frequency.setValueAtTime(320, now);
  tone.frequency.exponentialRampToValueAtTime(140, now + 0.07);
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.22, now);
  envelope.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
  tone.connect(envelope).connect(context.destination);
  tone.start(now);
  tone.stop(now + 0.1);
}

/** Plays a sound on the primed context, waking it first if the browser put it to sleep. */
function playWhenPrimed(play: (context: AudioContext) => void) {
  try {
    const context = audioContext;
    if (!context) return;
    if (context.state === "suspended") {
      void context
        .resume()
        .then(() => play(context))
        .catch(() => undefined);
      return;
    }
    play(context);
  } catch {
    // The mosaic still works without its sound.
  }
}

/**
 * Wakes the mosaic's sound. Call it when the person first touches the
 * mosaic (pointer or key). Until then the tick and thock stay silent, so
 * nothing plays on page load.
 */
export function primePassMarkSound() {
  try {
    const context = createAudioContext();
    if (context?.state === "suspended")
      void context.resume().catch(() => undefined);
  } catch {
    // Without sound the mosaic still works.
  }
}

/** One soft tick, for each change of the whole percent. */
export function playPassMarkTick() {
  playWhenPrimed(playTickSound);
}

/** The soft thock on letting go, and when the 50% message opens. */
export function playPassMarkThock() {
  playWhenPrimed(playThockSound);
}
