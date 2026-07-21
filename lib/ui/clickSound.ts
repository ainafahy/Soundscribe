/**
 * Tiny synthesized UI "clack" for button presses — a short band-passed noise
 * burst with a fast decay, evoking the typewriter theme. No audio assets: it's
 * generated on a lazily-created, shared AudioContext (unlocked by the first
 * user gesture, which is exactly when we play it).
 */

let ctx: AudioContext | null = null;

function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  return ctx;
}

export function playClick(volume = 0.22): void {
  const c = audioContext();
  if (!c) return;
  if (c.state === "suspended") void c.resume();

  const now = c.currentTime;
  const dur = 0.055;
  const buffer = c.createBuffer(1, Math.max(1, Math.floor(c.sampleRate * dur)), c.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    const t = i / data.length;
    // white noise shaped by a steep exponential decay → a crisp "tick"
    data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3);
  }

  const src = c.createBufferSource();
  src.buffer = buffer;

  const filter = c.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 2100;
  filter.Q.value = 0.9;

  const gain = c.createGain();
  gain.gain.value = volume;

  src.connect(filter).connect(gain).connect(c.destination);
  src.start(now);
  src.stop(now + dur);
}
