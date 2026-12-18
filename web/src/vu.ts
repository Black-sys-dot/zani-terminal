// Loudness-meter maths shared by the Frequency face (the dial) and the audio
// side (the needle's target). The reading is relative to the song's own recent
// average, not a fixed dBFS: how loud the speaker monitor is depends on the
// player's volume, so an absolute 0 VU would be arbitrary.

/** Needle sweep on the loudness meter, degrees either side of vertical. */
export const VU_SWEEP = 50;
/** Printed VU scale: dB against 0 VU and where the needle sits (0..1). */
export const VU_SCALE: readonly [number, number][] = [
  [-20, 0],
  [-10, 0.28],
  [-7, 0.4],
  [-5, 0.52],
  [-3, 0.66],
  [0, 0.84],
  [3, 1],
];

/** Needle position (0..1) for a level in VU. */
export function vuPosition(vu: number): number {
  if (vu <= VU_SCALE[0][0]) return 0;
  for (let i = 1; i < VU_SCALE.length; i += 1) {
    const [d1, p1] = VU_SCALE[i];
    if (vu <= d1) {
      const [d0, p0] = VU_SCALE[i - 1];
      return p0 + ((vu - d0) / (d1 - d0)) * (p1 - p0);
    }
  }
  return 1;
}

/** Loudness of an RMS value in dB relative to full scale. */
export function rmsDb(rms: number): number {
  return 20 * Math.log10(rms + 1e-5);
}
