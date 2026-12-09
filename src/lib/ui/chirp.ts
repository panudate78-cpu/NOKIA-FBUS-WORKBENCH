"use client";

/**
 * Short confirmation tones, played through Web Audio with a square wave so
 * they sit somewhere near the piezo buzzer the handset itself uses.
 */

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!ctx) ctx = new Ctor();
  // Browsers start the context suspended until a gesture; uploads are always
  // behind a click, so this resolves by the time anything plays.
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

function beep(ac: AudioContext, freq: number, start: number, length: number, gain = 0.07) {
  const osc = ac.createOscillator();
  const vol = ac.createGain();
  osc.type = "square";
  osc.frequency.setValueAtTime(freq, start);
  // tiny ramps so the note does not click on and off
  vol.gain.setValueAtTime(0, start);
  vol.gain.linearRampToValueAtTime(gain, start + 0.008);
  vol.gain.setValueAtTime(gain, start + length - 0.012);
  vol.gain.linearRampToValueAtTime(0, start + length);
  osc.connect(vol);
  vol.connect(ac.destination);
  osc.start(start);
  osc.stop(start + length + 0.02);
}

/** Rising two-note chirp for a completed transfer. */
export function chirpSuccess() {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime + 0.01;
  beep(ac, 1318.5, t, 0.07); // E6
  beep(ac, 1975.5, t + 0.08, 0.11); // B6
}

/** Falling pair for a refused or failed transfer. */
export function chirpFailure() {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime + 0.01;
  beep(ac, 440, t, 0.1);
  beep(ac, 311.1, t + 0.11, 0.16);
}
