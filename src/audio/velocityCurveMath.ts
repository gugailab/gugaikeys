import { VelocityCurve } from '../types/audio';

export function clampMidiVelocity(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(127, Math.round(value)));
}

export function clampVelocityCurveAmount(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-50, Math.min(50, Math.round(value)));
}

/**
 * Symmetric exponential transfer curve on [0, 1]:
 * - curveAmount = 0  -> exact 1:1 linear diagonal (t' = t)
 * - curveAmount > 0  -> convex upward arch (lighter key touch produces stronger output)
 * - curveAmount < 0  -> concave downward arch (firmer key touch required for high output)
 * Exact mirror symmetry across the linear diagonal between +c and -c.
 */
export function shapeNormalizedVelocity(t: number, curveAmount: number): number {
  const clampedT = Math.max(0, Math.min(1, t));
  const c = clampVelocityCurveAmount(curveAmount);
  if (c === 0) return clampedT;

  const alpha = (c / 50) * 4.6;
  if (Math.abs(alpha) < 1e-4) return clampedT;

  const denom = 1 - Math.exp(-alpha);
  if (Math.abs(denom) < 1e-9) return clampedT;

  const shaped = (1 - Math.exp(-alpha * clampedT)) / denom;
  return Math.max(0, Math.min(1, shaped));
}

/**
 * Computes mapped MIDI velocity (1..127) from raw key velocity (1..127)
 * using Curve (-50..+50), Foot height (Min: 1..127), and Top height (Max: 1..127).
 * At defaults (curve = 0, min = 1, max = 127), returns rawInputVel 100% untouched.
 */
export function computeMappedMidiVelocity(
  rawInputVel: number,
  curveAmount: number,
  minVel: number,
  maxVel: number
): number {
  const vIn = clampMidiVelocity(rawInputVel);
  const foot = clampMidiVelocity(minVel);
  const top = clampMidiVelocity(maxVel);
  const c = clampVelocityCurveAmount(curveAmount);

  if (c === 0 && foot === 1 && top === 127) {
    return vIn;
  }

  const t = (vIn - 1) / 126;
  const shaped = shapeNormalizedVelocity(t, c);
  return clampMidiVelocity(foot + (top - foot) * shaped);
}

/**
 * Builds the 127-step discrete MIDI lookup table (indices 0..126 -> MIDI velocities 1..127).
 */
export function buildVelocityLookupTable(
  curveAmount: number,
  minVel: number,
  maxVel: number
): number[] {
  const table = new Array<number>(127);
  for (let v = 1; v <= 127; v++) {
    table[v - 1] = computeMappedMidiVelocity(v, curveAmount, minVel, maxVel);
  }
  return table;
}

export function presetToVelocityParams(preset: VelocityCurve): {
  velocityCurve: VelocityCurve;
  velocityCurveAmount: number;
  velocityMin: number;
  velocityMax: number;
} {
  switch (preset) {
    case 'soft':
      return {
        velocityCurve: 'soft',
        velocityCurveAmount: 24,
        velocityMin: 1,
        velocityMax: 127,
      };
    case 'hard':
      return {
        velocityCurve: 'hard',
        velocityCurveAmount: -24,
        velocityMin: 1,
        velocityMax: 127,
      };
    case 'fixed':
      return {
        velocityCurve: 'fixed',
        velocityCurveAmount: 0,
        velocityMin: 127,
        velocityMax: 127,
      };
    case 'linear':
    default:
      return {
        velocityCurve: 'linear',
        velocityCurveAmount: 0,
        velocityMin: 1,
        velocityMax: 127,
      };
  }
}

export function inferVelocityPreset(
  curveAmount: number,
  minVel: number,
  maxVel: number
): VelocityCurve {
  const c = clampVelocityCurveAmount(curveAmount);
  const lo = clampMidiVelocity(minVel);
  const hi = clampMidiVelocity(maxVel);

  if (lo === 127 && hi === 127) return 'fixed';
  if (c > 4) return 'soft';
  if (c < -4) return 'hard';
  return 'linear';
}
