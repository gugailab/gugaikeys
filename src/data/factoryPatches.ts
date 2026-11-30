import { MixerChannel, SoundPatch } from '../types/audio';

export const FACTORY_PATCHES: SoundPatch[] = [];

export const INITIAL_CHANNELS: MixerChannel[] = [
  { index: 0, patchId: '', volume: 0, muted: false, octaveShift: 0, ccNumber: 71 },
  { index: 1, patchId: '', volume: 0, muted: false, octaveShift: 0, ccNumber: 72 },
  { index: 2, patchId: '', volume: 0, muted: false, octaveShift: 0, ccNumber: 73 },
  { index: 3, patchId: '', volume: 0, muted: false, octaveShift: 0, ccNumber: 74 },
  { index: 4, patchId: '', volume: 0, muted: false, octaveShift: 0, ccNumber: 75 },
];

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToNoteName(midi: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const octave = Math.floor(clamped / 12) - 1;
  return `${NOTE_NAMES[clamped % 12]}${octave}`;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
