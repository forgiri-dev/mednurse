/**
 * Mock MusicService player. Synthesises gentle devotional-style melodies with
 * Web Audio (a tanpura-like drone plus a simple tune), so the prototype ships no
 * audio files. A real MusicService would return stream URLs instead.
 */

let ctx: AudioContext | null = null;
let stopCurrent: (() => void) | null = null;

/** Call from a tap so the browser lets us play sound later. */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
  } catch { /* no Web Audio */ }
}

/** [semitones above Sa, beats]. Traditional-style phrases, public domain melodic shapes. */
const TUNES: Record<string, [number, number][]> = {
  raghupati: [
    [0, 1], [2, 1], [4, 1], [4, 1], [4, 2], [2, 1], [4, 1], [5, 1], [4, 1], [2, 2],
    [0, 1], [2, 1], [4, 2], [2, 1], [0, 1], [-1, 1], [0, 3],
    [4, 1], [5, 1], [7, 2], [7, 1], [5, 1], [4, 1], [5, 1], [4, 1], [2, 2],
    [2, 1], [4, 1], [2, 1], [0, 1], [-1, 1], [0, 3],
  ],
  'om-jai': [
    [7, 1], [7, 1], [9, 1], [7, 1], [5, 1], [4, 2], [4, 1], [5, 1], [7, 1], [5, 1], [4, 1], [2, 2],
    [0, 1], [2, 1], [4, 1], [5, 1], [4, 1], [2, 1], [0, 3],
    [4, 1], [5, 1], [7, 2], [9, 1], [7, 1], [5, 1], [4, 1], [2, 1], [0, 3],
  ],
  shanti: [
    [0, 2], [2, 2], [4, 2], [7, 3], [9, 1], [7, 2], [4, 2], [2, 4],
    [4, 2], [7, 2], [9, 2], [12, 3], [9, 1], [7, 2], [4, 2], [0, 4],
  ],
};

const SA = 220; // A3 as Sa: a comfortable, warm register.
const BEAT = 0.5;

export function play(trackId: string, onEnd?: () => void) {
  stop();
  if (!ctx) unlockAudio();
  if (!ctx) return;
  const ac = ctx;
  const tune = TUNES[trackId] ?? TUNES.raghupati;
  const master = ac.createGain();
  master.gain.value = 0.0001;
  master.connect(ac.destination);
  const t0 = ac.currentTime + 0.1;
  master.gain.exponentialRampToValueAtTime(0.9, t0 + 1.5);

  // Drone on Sa and Pa.
  const drones = [SA / 2, (SA / 2) * 1.5, SA].map((f, i) => {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    g.gain.value = i === 2 ? 0.025 : 0.05;
    o.connect(g).connect(master);
    o.start(t0);
    return o;
  });

  // Melody, played three times.
  let t = t0 + 1;
  for (let rep = 0; rep < 3; rep++) {
    for (const [semi, beats] of tune) {
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.type = 'triangle';
      o.frequency.value = SA * Math.pow(2, semi / 12);
      const dur = beats * BEAT;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.22, t + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.95);
      o.connect(g).connect(master);
      o.start(t);
      o.stop(t + dur);
      t += dur;
    }
    t += BEAT * 2;
  }
  const end = t;
  master.gain.setValueAtTime(0.9, end - 1);
  master.gain.exponentialRampToValueAtTime(0.0001, end + 1);
  drones.forEach((o) => o.stop(end + 1.1));

  const timer = setTimeout(() => {
    stopCurrent = null;
    onEnd?.();
  }, (end + 1.2 - ac.currentTime) * 1000);

  stopCurrent = () => {
    clearTimeout(timer);
    const now = ac.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(master.gain.value, now);
    master.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
    setTimeout(() => master.disconnect(), 500);
  };
}

export function stop() {
  stopCurrent?.();
  stopCurrent = null;
}
