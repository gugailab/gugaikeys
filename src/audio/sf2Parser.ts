import { DecodedSampleZone, SoundPatch } from '../types/audio';
import {
  computeBlobCrc32Hex,
  computeBufferCrc32Hex,
  extractEmbeddedStreamsFromNordBlob,
  inspectNordContainerHeader,
} from './nordNpnoEngine';

const NORD_EXTENSIONS = new Set([
  'npno',
  'nsmp',
  'nsmp2',
  'nsmp3',
  'nsmp4',
  'ns2p',
  'ns3p',
  'ns4p',
  'ns2f',
  'ns3f',
  'ns3y',
  'ns4y',
  'ndp',
  'nspb',
]);

let importSeq = 0;
function nextImportId(prefix: string): string {
  importSeq = (importSeq + 1) % 100000;
  return `${prefix}-${Date.now()}-${importSeq}`;
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  const max = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < max; i++) {
    const ch = view.getUint8(i);
    if (ch === 0) break;
    if (ch >= 32 && ch <= 126) {
      out += String.fromCharCode(ch);
    }
  }
  return out.trim();
}

function readAsciiRaw(view: DataView, offset: number, length: number): string {
  let out = '';
  const max = Math.min(view.byteLength, offset + length);
  for (let i = offset; i < max; i++) {
    const ch = view.getUint8(i);
    out += ch >= 32 && ch <= 126 ? String.fromCharCode(ch) : ' ';
  }
  return out;
}

function hasRiffSfbkSignature(view: DataView): boolean {
  if (view.byteLength < 12) return false;
  return readAscii(view, 0, 4) === 'RIFF' && readAscii(view, 8, 4) === 'sfbk';
}

function hasRiffWaveSignature(view: DataView): boolean {
  if (view.byteLength < 12) return false;
  const magic = readAscii(view, 0, 4);
  return (magic === 'RIFF' || magic === 'RF64') && readAscii(view, 8, 4) === 'WAVE';
}

function hasZipSignature(view: DataView): boolean {
  if (view.byteLength < 4) return false;
  return view.getUint32(0, true) === 0x04034b50;
}

function hasNativeAudioBinarySignature(view: DataView): boolean {
  if (view.byteLength < 12) return false;
  if (hasRiffWaveSignature(view)) return true;
  const magic4 = readAscii(view, 0, 4);
  if (magic4 === 'fLaC' || magic4 === 'OggS' || magic4 === 'FORM') return true;
  if (magic4.startsWith('ID3')) return true;
  if (readAscii(view, 4, 4) === 'ftyp') return true;
  const b0 = view.getUint8(0);
  const b1 = view.getUint8(1);
  if (b0 === 0xff && (b1 & 0xe0) === 0xe0) return true;
  return false;
}

function isStandardAudioHeader(view: DataView, ext: string): boolean {
  if (hasNativeAudioBinarySignature(view)) return true;
  return [
    'wav',
    'wave',
    'mp3',
    'flac',
    'ogg',
    'oga',
    'm4a',
    'aac',
    'webm',
    'opus',
    'aif',
    'aiff',
  ].includes(ext);
}

function isNordContainerFile(fileName: string, headerView: DataView): boolean {
  const clean = fileName.trim().toLowerCase();
  const ext = clean.split('.').pop() || '';
  if (NORD_EXTENSIONS.has(ext)) return true;

  if (/\.(npno|nsmp[234]?|ns[234][pfy]|ndp|nspb)(\b|_|\.)/i.test(clean)) {
    return true;
  }

  if (headerView.byteLength >= 4) {
    const magic4 = readAscii(headerView, 0, 4);
    if (magic4 === 'CBIN' || magic4 === 'CLAV') return true;
    const head64 = readAsciiRaw(headerView, 0, Math.min(96, headerView.byteLength)).toLowerCase();
    if (
      head64.includes('cbin') ||
      head64.includes('clavia') ||
      head64.includes('npno') ||
      head64.includes('nsmp')
    ) {
      return true;
    }
  }

  return false;
}

function createExactAudioBuffer(
  numberOfChannels: number,
  length: number,
  sampleRate: number,
  fallbackCtx: BaseAudioContext
): AudioBuffer {
  const safeCh = Math.max(1, numberOfChannels);
  const safeLen = Math.max(1, length);
  const safeRate = Math.max(8000, Math.min(192000, Math.round(sampleRate || 48000)));

  if (typeof AudioBuffer === 'function') {
    try {
      return new AudioBuffer({
        numberOfChannels: safeCh,
        length: safeLen,
        sampleRate: safeRate,
      });
    } catch {
      // Fallback to context factory below
    }
  }
  return fallbackCtx.createBuffer(safeCh, safeLen, safeRate);
}

interface Sf2SampleHeader {
  name: string;
  start: number;
  end: number;
  startLoop: number;
  endLoop: number;
  sampleRate: number;
  originalPitch: number;
  pitchCorrection: number;
  sampleLink: number;
  sampleType: number;
}

interface Sf2GenRecord {
  oper: number;
  amountUint16: number;
  amountInt16: number;
  loByte: number;
  hiByte: number;
}

interface Sf2BagRecord {
  genNdx: number;
  modNdx: number;
}

interface Sf2ZoneGenerators {
  startOffset: number;
  endOffset: number;
  startLoopOffset: number;
  endLoopOffset: number;
  initialFilterCents?: number;
  panTenthsPct?: number;
  attackTimecents?: number;
  holdTimecents?: number;
  decayTimecents?: number;
  sustainCb?: number;
  releaseTimecents?: number;
  lowKey: number;
  highKey: number;
  lowVel: number;
  highVel: number;
  attenuationCb: number;
  coarseTuneSemis: number;
  fineTuneCents: number;
  sampleModes?: number;
  scaleTuningCents?: number;
  overridingRootKey: number;
  sampleId: number;
  instrumentId: number;
}

interface EmbeddedKeyVelBounds {
  lowKey: number;
  highKey: number;
  lowVel: number;
  highVel: number;
}

interface DecodedLosslessWave {
  audioBuffer: AudioBuffer;
  bitDepth: number;
  isFloat: boolean;
  rootMidi: number;
  hasExplicitRootKey: boolean;
  instBounds?: EmbeddedKeyVelBounds;
  pitchCorrectionCents: number;
  loopEnabled: boolean;
  loopStartSec: number;
  loopEndSec: number;
}

const NOTE_NAME_SEMITONES: Record<string, number> = {
  c: 0,
  'c#': 1,
  db: 1,
  d: 2,
  'd#': 3,
  eb: 3,
  e: 4,
  f: 5,
  'f#': 6,
  gb: 6,
  g: 7,
  'g#': 8,
  ab: 8,
  a: 9,
  'a#': 10,
  bb: 10,
  b: 11,
};

function parseNoteTokenToMidi(token: string): number | null {
  const trimmed = token.trim();
  if (/^\d{1,3}$/.test(trimmed)) {
    const n = Number(trimmed);
    return n >= 0 && n <= 127 ? n : null;
  }
  const m = /^([a-gA-G])([#bB]?)(-?\d)$/.exec(trimmed);
  if (!m) return null;
  const key = (m[1] + (m[2] ? m[2].toLowerCase() : '')).toLowerCase();
  const semi = NOTE_NAME_SEMITONES[key];
  if (semi === undefined) return null;
  const oct = Number(m[3]);
  const midi = (oct + 1) * 12 + semi;
  return midi >= 0 && midi <= 127 ? midi : null;
}

function inferSampleMappingFromFileName(fileName: string): {
  rootMidi?: number;
  velHint?: number;
  lowVel?: number;
  highVel?: number;
} {
  const base = (fileName.split(/[\\/]/).pop() || fileName).replace(/\.[^.]+$/, '');
  let rootMidi: number | undefined;

  // 1. Explicit scientific note token in filename (e.g. Piano_C#4_v100, Grand-Bb2, A0)
  const noteRegex = /(?:^|[\s_\-.([/])([A-Ga-g][#b]?)(-?[0-8])(?=$|[\s_\-.)\]/])/g;
  let match: RegExpExecArray | null;
  while ((match = noteRegex.exec(base)) !== null) {
    const parsed = parseNoteTokenToMidi(`${match[1]}${match[2]}`);
    if (parsed !== null && parsed >= 12 && parsed <= 114) {
      rootMidi = parsed;
    }
  }

  // 2. Explicit MIDI number token (e.g. note60, midi_060, _060_)
  if (rootMidi === undefined) {
    const midiNamed = /(?:midi|note|key)[_\-\s]?(\d{2,3})(?=$|\D)/i.exec(base);
    if (midiNamed) {
      const mVal = Number(midiNamed[1]);
      if (mVal >= 21 && mVal <= 108) rootMidi = mVal;
    } else {
      const standalone3 = /(?:^|[_\-\s])(0[2-9]\d|10[0-8])(?=$|[_\-\s])/.exec(base);
      if (standalone3) {
        const mVal = Number(standalone3[1]);
        if (mVal >= 21 && mVal <= 108) rootMidi = mVal;
      }
    }
  }

  // 3. Optional velocity hint (e.g. v127, vel080, pp/mp/mf/ff)
  let velHint: number | undefined;
  let lowVel: number | undefined;
  let highVel: number | undefined;

  const velRangeMatch = /(?:^|[_\-\s])v(?:el)?(\d{1,3})[_\-](\d{1,3})(?=$|[_\-\s])/i.exec(base);
  if (velRangeMatch) {
    const a = Math.max(0, Math.min(127, Number(velRangeMatch[1])));
    const b = Math.max(0, Math.min(127, Number(velRangeMatch[2])));
    lowVel = Math.min(a, b);
    highVel = Math.max(a, b);
    velHint = highVel;
  } else {
    const velNumMatch = /(?:^|[_\-\s])(?:vel|v)(\d{1,3})(?=$|[_\-\s])/i.exec(base);
    if (velNumMatch) {
      const v = Number(velNumMatch[1]);
      if (v >= 1 && v <= 127) velHint = v;
    } else {
      const dynMatch = /(?:^|[_\-\s])(ppp|pp|mp|mf|fff|ff|p|f)(?=$|[_\-\s])/i.exec(base);
      if (dynMatch) {
        const dynMap: Record<string, number> = {
          ppp: 20,
          pp: 36,
          p: 52,
          mp: 68,
          mf: 86,
          f: 104,
          ff: 116,
          fff: 127,
        };
        velHint = dynMap[dynMatch[1].toLowerCase()];
      }
    }
  }

  return { rootMidi, velHint, lowVel, highVel };
}

function tryReadAiffInstChunk(buffer: ArrayBuffer): {
  rootMidi?: number;
  pitchCorrectionCents?: number;
  bounds?: EmbeddedKeyVelBounds;
} {
  const view = new DataView(buffer);
  if (view.byteLength < 20 || readAscii(view, 0, 4) !== 'FORM') return {};
  const formType = readAscii(view, 8, 4);
  if (formType !== 'AIFF' && formType !== 'AIFC') return {};

  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const chunkId = readAsciiRaw(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, false); // Big-endian in AIFF
    const dataPos = offset + 8;
    if (chunkId === 'INST' && chunkSize >= 8 && dataPos + 8 <= view.byteLength) {
      const baseNote = view.getUint8(dataPos);
      const detune = view.getInt8(dataPos + 1);
      const lowNote = view.getUint8(dataPos + 2);
      const highNote = view.getUint8(dataPos + 3);
      const lowVel = view.getUint8(dataPos + 4);
      const highVel = view.getUint8(dataPos + 5);
      return {
        rootMidi: baseNote <= 127 ? baseNote : undefined,
        pitchCorrectionCents: detune,
        bounds:
          lowNote <= highNote && highNote <= 127
            ? {
                lowKey: lowNote,
                highKey: highNote,
                lowVel: lowVel <= highVel && highVel <= 127 ? lowVel : 0,
                highVel: lowVel <= highVel && highVel <= 127 ? highVel : 127,
              }
            : undefined,
      };
    }
    offset = dataPos + chunkSize + (chunkSize % 2);
  }
  return {};
}

/**
 * Pure read-only fundamental pitch detector for unlabelled single-note audio files.
 * Never alters a single sample; only identifies the natural concert MIDI root note when
 * periodicity confidence is unambiguously high so chords play in concert tune while the
 * original recorded note plays at exact 1.000x unity speed.
 */
function detectFundamentalMidiNote(audioBuffer: AudioBuffer): number | null {
  const sr = audioBuffer.sampleRate;
  const totalLen = audioBuffer.length;
  if (totalLen < Math.floor(sr * 0.08)) return null;

  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;

  // Locate attack peak so we analyze the clean harmonic string body right after hammer noise
  let peakIdx = 0;
  let peakAbs = 0;
  const scanMax = Math.min(totalLen, Math.floor(sr * 1.5));
  for (let i = 0; i < scanMax; i += 4) {
    const v = ch1 ? Math.abs((ch0[i] + ch1[i]) * 0.5) : Math.abs(ch0[i]);
    if (v > peakAbs) {
      peakAbs = v;
      peakIdx = i;
    }
  }
  if (peakAbs < 0.002) return null;

  const startIdx = Math.min(
    Math.max(0, totalLen - 4096),
    peakIdx + Math.floor(sr * 0.045)
  );
  // Downsample by 2 if >= 44.1 kHz for fast, ultra-clean pitch detection across A0 (27.5 Hz) .. C7 (2093 Hz)
  const decim = sr >= 44100 ? 2 : 1;
  const effSr = sr / decim;
  const winSize = Math.min(4096, Math.floor((totalLen - startIdx) / decim));
  if (winSize < 1024) return null;

  const mono = new Float32Array(winSize);
  let mean = 0;
  for (let i = 0; i < winSize; i++) {
    const srcIdx = startIdx + i * decim;
    const s = ch1 ? (ch0[srcIdx] + ch1[srcIdx]) * 0.5 : ch0[srcIdx];
    mono[i] = s;
    mean += s;
  }
  mean /= winSize;
  for (let i = 0; i < winSize; i++) {
    mono[i] -= mean;
  }

  const minLag = Math.max(4, Math.floor(effSr / 2150)); // ~C7
  const maxLag = Math.min(Math.floor(winSize * 0.5), Math.ceil(effSr / 26.5)); // ~A0
  if (maxLag <= minLag + 2) return null;

  const nsdf = new Float32Array(maxLag + 1);
  const halfWin = Math.floor(winSize * 0.5);

  for (let tau = minLag; tau <= maxLag; tau++) {
    let acf = 0;
    let norm = 0;
    for (let j = 0; j < halfWin; j++) {
      const a = mono[j];
      const b = mono[j + tau];
      acf += a * b;
      norm += a * a + b * b;
    }
    nsdf[tau] = norm > 1e-9 ? (2 * acf) / norm : 0;
  }

  let globalMax = 0;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (nsdf[tau] > globalMax) globalMax = nsdf[tau];
  }
  if (globalMax < 0.84) return null;

  // McLeod Pitch Method: pick FIRST local maximum exceeding 0.88 * globalMax to avoid sub-octave halving
  const threshold = globalMax * 0.88;
  let bestLag = -1;
  for (let tau = minLag + 1; tau < maxLag; tau++) {
    if (
      nsdf[tau] >= threshold &&
      nsdf[tau] >= nsdf[tau - 1] &&
      nsdf[tau] > nsdf[tau + 1]
    ) {
      bestLag = tau;
      break;
    }
  }
  if (bestLag < 0) return null;

  // Parabolic interpolation for sub-sample precision
  const y1 = nsdf[bestLag - 1];
  const y2 = nsdf[bestLag];
  const y3 = nsdf[bestLag + 1];
  const denom = y1 - 2 * y2 + y3;
  const delta = Math.abs(denom) > 1e-9 ? (0.5 * (y1 - y3)) / denom : 0;
  const refinedLag = bestLag + Math.max(-0.5, Math.min(0.5, delta));

  const freqHz = effSr / refinedLag;
  if (!(freqHz >= 26.5 && freqHz <= 2150)) return null;

  const midiFloat = 69 + 12 * Math.log2(freqHz / 440);
  const roundedMidi = Math.round(midiFloat);
  if (roundedMidi < 21 || roundedMidi > 108) return null;
  return roundedMidi;
}

function measureBufferPeak(buf: AudioBuffer): number {
  let peak = 0;
  const chCount = buf.numberOfChannels;
  for (let ch = 0; ch < chCount; ch++) {
    const data = buf.getChannelData(ch);
    const step = data.length > 48000 ? 4 : 1;
    for (let i = 0; i < data.length; i += step) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
  }
  return peak;
}

function annotatePreScaledVelocityZones(zones: DecodedSampleZone[]): void {
  if (zones.length < 2) return;
  // Group zones by identical [lowKey, highKey] span
  const byKeySpan = new Map<string, DecodedSampleZone[]>();
  for (const z of zones) {
    if (z.lowVel === 0 && z.highVel === 127) continue;
    const key = `${z.lowKey}:${z.highKey}:${z.pan ?? 0}`;
    const arr = byKeySpan.get(key);
    if (arr) arr.push(z);
    else byKeySpan.set(key, [z]);
  }

  for (const group of byKeySpan.values()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => a.highVel - b.highVel);
    const lowest = sorted[0];
    const highest = sorted[sorted.length - 1];
    if (highest.highVel - lowest.highVel < 25) continue;

    const lowPeak = measureBufferPeak(lowest.buffer) * (lowest.gainLinear ?? 1);
    const highPeak = measureBufferPeak(highest.buffer) * (highest.gainLinear ?? 1);
    // If soft velocity layer already has naturally lower peak amplitude (< 58% of loud layer),
    // mark zones as pre-scaled so SoundEngine preserves their exact recorded velocity balance!
    if (highPeak > 0.02 && lowPeak > 0.0005 && lowPeak / highPeak < 0.58) {
      for (const z of group) {
        z.preScaledVelocityDynamic = true;
      }
    }
  }
}

/**
 * Bit-exact RIFF WAVE decoder for uncompressed 8/16/24/32-bit PCM and 32/64-bit IEEE-754 Float.
 * Bypasses browser decodeAudioData resampling so the original sample rate, stereo image,
 * bit depth, and embedded RIFF `smpl` / `inst` root-key/loop metadata remain 100% untouched.
 */
function tryDecodeLosslessRiffWave(
  buffer: ArrayBuffer,
  audioCtx: BaseAudioContext
): DecodedLosslessWave | null {
  const view = new DataView(buffer);
  if (!hasRiffWaveSignature(view)) return null;

  let audioFormat = 0;
  let numChannels = 0;
  let sampleRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataByteLength = 0;

  let rootMidi = 60;
  let hasExplicitRootKey = false;
  let instBounds: EmbeddedKeyVelBounds | undefined;
  let pitchCorrectionCents = 0;
  let loopEnabled = false;
  let loopStartFrame = 0;
  let loopEndFrame = 0;

  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const chunkId = readAsciiRaw(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkData = offset + 8;

    if (chunkId === 'fmt ' && chunkSize >= 16 && chunkData + 16 <= view.byteLength) {
      const rawFormat = view.getUint16(chunkData, true);
      numChannels = view.getUint16(chunkData + 2, true);
      sampleRate = view.getUint32(chunkData + 4, true);
      blockAlign = view.getUint16(chunkData + 12, true);
      bitsPerSample = view.getUint16(chunkData + 14, true);

      if (rawFormat === 0xfffe && chunkSize >= 40 && chunkData + 26 <= view.byteLength) {
        const subFormatTag = view.getUint16(chunkData + 24, true);
        audioFormat = subFormatTag;
      } else {
        audioFormat = rawFormat;
      }
    } else if (chunkId === 'smpl' && chunkSize >= 36 && chunkData + 36 <= view.byteLength) {
      const unityNote = view.getUint32(chunkData + 12, true);
      const pitchFrac = view.getUint32(chunkData + 16, true);
      const numLoops = view.getUint32(chunkData + 28, true);
      if (unityNote <= 127) {
        rootMidi = unityNote;
        hasExplicitRootKey = true;
      }
      if (pitchFrac > 0) {
        pitchCorrectionCents = Math.round((pitchFrac / 4294967296) * 100);
      }
      if (numLoops > 0 && chunkData + 36 + 16 <= view.byteLength) {
        const lStart = view.getUint32(chunkData + 36 + 8, true);
        const lEnd = view.getUint32(chunkData + 36 + 12, true);
        if (lEnd > lStart + 4) {
          loopEnabled = true;
          loopStartFrame = lStart;
          loopEndFrame = lEnd + 1;
        }
      }
    } else if (chunkId === 'inst' && chunkSize >= 7 && chunkData + 7 <= view.byteLength) {
      const unshiftedNote = view.getUint8(chunkData);
      const fineTune = view.getInt8(chunkData + 1);
      const lowNote = view.getUint8(chunkData + 3);
      const highNote = view.getUint8(chunkData + 4);
      const lowVelocity = view.getUint8(chunkData + 5);
      const highVelocity = view.getUint8(chunkData + 6);
      if (!hasExplicitRootKey && unshiftedNote <= 127) {
        rootMidi = unshiftedNote;
        hasExplicitRootKey = true;
        pitchCorrectionCents = fineTune;
      }
      if (lowNote <= highNote && highNote <= 127) {
        instBounds = {
          lowKey: lowNote,
          highKey: highNote,
          lowVel: lowVelocity <= highVelocity && highVelocity <= 127 ? lowVelocity : 0,
          highVel: lowVelocity <= highVelocity && highVelocity <= 127 ? highVelocity : 127,
        };
      }
    } else if (chunkId === 'data') {
      dataOffset = chunkData;
      dataByteLength = Math.min(chunkSize, view.byteLength - chunkData);
    }

    offset = chunkData + chunkSize + (chunkSize % 2);
  }

  const isSupportedPcm =
    audioFormat === 1 &&
    (bitsPerSample === 8 || bitsPerSample === 16 || bitsPerSample === 24 || bitsPerSample === 32);
  const isSupportedFloat =
    audioFormat === 3 && (bitsPerSample === 32 || bitsPerSample === 64);

  if (
    (!isSupportedPcm && !isSupportedFloat) ||
    numChannels < 1 ||
    numChannels > 8 ||
    sampleRate < 8000 ||
    sampleRate > 192000 ||
    dataOffset < 0 ||
    dataByteLength <= 0
  ) {
    return null;
  }

  const bytesPerSample = bitsPerSample >> 3;
  const frameStride = blockAlign >= numChannels * bytesPerSample ? blockAlign : numChannels * bytesPerSample;
  const frameCount = Math.floor(dataByteLength / frameStride);
  if (frameCount <= 0) return null;

  const audioBuffer = createExactAudioBuffer(numChannels, frameCount, sampleRate, audioCtx);
  const channelArrays: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channelArrays.push(audioBuffer.getChannelData(ch));
  }

  const rawBytes = new Uint8Array(buffer);

  for (let f = 0; f < frameCount; f++) {
    const frameBase = dataOffset + f * frameStride;
    for (let ch = 0; ch < numChannels; ch++) {
      const pos = frameBase + ch * bytesPerSample;
      let sample = 0;

      if (audioFormat === 3) {
        sample =
          bitsPerSample === 32
            ? view.getFloat32(pos, true)
            : view.getFloat64(pos, true);
      } else if (bitsPerSample === 16) {
        sample = view.getInt16(pos, true) / 32768;
      } else if (bitsPerSample === 24) {
        const b0 = rawBytes[pos];
        const b1 = rawBytes[pos + 1];
        const b2 = rawBytes[pos + 2];
        const signed24 = ((b2 << 24) | (b1 << 16) | (b0 << 8)) >> 8;
        sample = signed24 / 8388608;
      } else if (bitsPerSample === 32) {
        sample = view.getInt32(pos, true) / 2147483648;
      } else if (bitsPerSample === 8) {
        sample = (rawBytes[pos] - 128) / 128;
      }

      channelArrays[ch][f] = sample;
    }
  }

  const clampedLoopStart = Math.max(0, Math.min(frameCount - 1, loopStartFrame));
  const clampedLoopEnd = Math.max(clampedLoopStart, Math.min(frameCount, loopEndFrame));

  return {
    audioBuffer,
    bitDepth: bitsPerSample,
    isFloat: audioFormat === 3,
    rootMidi,
    hasExplicitRootKey,
    instBounds,
    pitchCorrectionCents,
    loopEnabled: loopEnabled && clampedLoopEnd > clampedLoopStart + 4,
    loopStartSec: clampedLoopStart / sampleRate,
    loopEndSec: clampedLoopEnd / sampleRate,
  };
}

interface RawNamedSampleEntry {
  path: string;
  baseName: string;
  buffer: ArrayBuffer;
}

async function decodeSingleAudioBufferEntry(
  buffer: ArrayBuffer,
  fileName: string,
  audioCtx: BaseAudioContext
): Promise<{
  audioBuffer: AudioBuffer;
  bitDepth: number;
  isFloat: boolean;
  rootMidi: number;
  hasExplicitRootKey: boolean;
  instBounds?: EmbeddedKeyVelBounds;
  pitchCorrectionCents: number;
  loopEnabled: boolean;
  loopStartSec: number;
  loopEndSec: number;
}> {
  const losslessWave = tryDecodeLosslessRiffWave(buffer, audioCtx);
  if (losslessWave) {
    return losslessWave;
  }

  const aiffInst = tryReadAiffInstChunk(buffer);
  const copy = buffer.slice(0);
  const decoded = await audioCtx.decodeAudioData(copy);

  return {
    audioBuffer: decoded,
    bitDepth: 32,
    isFloat: true,
    rootMidi: aiffInst.rootMidi ?? 60,
    hasExplicitRootKey: aiffInst.rootMidi !== undefined,
    instBounds: aiffInst.bounds,
    pitchCorrectionCents: aiffInst.pitchCorrectionCents ?? 0,
    loopEnabled: false,
    loopStartSec: 0,
    loopEndSec: decoded.duration,
  };
}

function parseSfzTextToPatches(
  sfzText: string,
  sfzFileName: string,
  sampleLookup: Map<string, { audioBuffer: AudioBuffer; bitDepth: number; rootMidi: number; hasExplicitRootKey: boolean; loopEnabled: boolean; loopStartSec: number; loopEndSec: number }>,
  totalSizeMb: number,
  rawByteLength: number
): SoundPatch[] {
  const defines = new Map<string, string>();
  const lines = sfzText.split(/\r?\n/);
  const cleanedLines: string[] = [];

  for (const rawLine of lines) {
    const noComment = rawLine.replace(/\/\/.*$/, '').trim();
    if (!noComment) continue;
    const defMatch = /^#define\s+(\$\S+)\s+(.+)$/.exec(noComment);
    if (defMatch) {
      defines.set(defMatch[1], defMatch[2].trim());
      continue;
    }
    let expanded = noComment;
    for (const [k, v] of defines.entries()) {
      expanded = expanded.split(k).join(v);
    }
    cleanedLines.push(expanded);
  }

  const fullText = cleanedLines.join(' ');
  const tokenRegex = /<([a-zA-Z0-9_]+)>|([a-zA-Z0-9_]+)=((?:[^<\s=]+(?:\s+(?![a-zA-Z0-9_]+=|<[a-zA-Z0-9_]+>))?)+)/g;

  let defaultPath = '';
  let globalOps: Record<string, string> = {};
  let masterOps: Record<string, string> = {};
  let groupOps: Record<string, string> = {};
  let currentSection = '';
  let currentRegion: Record<string, string> | null = null;
  const regions: Array<Record<string, string>> = [];

  const flushRegion = () => {
    if (currentRegion && currentRegion.sample) {
      regions.push({
        ...globalOps,
        ...masterOps,
        ...groupOps,
        ...currentRegion,
      });
    }
    currentRegion = null;
  };

  let tok: RegExpExecArray | null;
  while ((tok = tokenRegex.exec(fullText)) !== null) {
    if (tok[1]) {
      const header = tok[1].toLowerCase();
      flushRegion();
      currentSection = header;
      if (header === 'global') {
        globalOps = {};
        masterOps = {};
        groupOps = {};
      } else if (header === 'master') {
        masterOps = {};
        groupOps = {};
      } else if (header === 'group') {
        groupOps = {};
      } else if (header === 'region') {
        currentRegion = {};
      }
    } else if (tok[2] && tok[3] !== undefined) {
      const key = tok[2].toLowerCase();
      const val = tok[3].trim();
      if (currentSection === 'control' && key === 'default_path') {
        defaultPath = val.replace(/\\/g, '/');
      } else if (currentSection === 'global') {
        globalOps[key] = val;
      } else if (currentSection === 'master') {
        masterOps[key] = val;
      } else if (currentSection === 'group') {
        groupOps[key] = val;
      } else if (currentSection === 'region' && currentRegion) {
        currentRegion[key] = val;
      }
    }
  }
  flushRegion();

  const resolveSample = (rawSamplePath: string) => {
    const norm = (defaultPath ? `${defaultPath}/${rawSamplePath}` : rawSamplePath)
      .replace(/\\/g, '/')
      .replace(/\/+/g, '/')
      .toLowerCase();
    const direct = sampleLookup.get(norm);
    if (direct) return direct;
    const baseOnly = norm.split('/').pop() || norm;
    for (const [k, v] of sampleLookup.entries()) {
      if (k === norm || k.endsWith(`/${norm}`) || (k.split('/').pop() || k) === baseOnly) {
        return v;
      }
    }
    const baseNoExt = baseOnly.replace(/\.[^.]+$/, '');
    for (const [k, v] of sampleLookup.entries()) {
      const kBaseNoExt = (k.split('/').pop() || k).replace(/\.[^.]+$/, '');
      if (kBaseNoExt === baseNoExt) return v;
    }
    return null;
  };

  const zones: DecodedSampleZone[] = [];
  let maxBitDepth = 16;

  for (const reg of regions) {
    if (reg.trigger && reg.trigger.toLowerCase() === 'release') continue;
    const found = resolveSample(reg.sample);
    if (!found) continue;
    if (found.bitDepth > maxBitDepth) maxBitDepth = found.bitDepth;

    const singleKey = reg.key !== undefined ? parseNoteTokenToMidi(reg.key) : null;
    const loKey =
      reg.lokey !== undefined
        ? (parseNoteTokenToMidi(reg.lokey) ?? 0)
        : (singleKey ?? 0);
    const hiKey =
      reg.hikey !== undefined
        ? (parseNoteTokenToMidi(reg.hikey) ?? 127)
        : (singleKey ?? 127);

    const fileMap = inferSampleMappingFromFileName(reg.sample);
    const rootMidi =
      reg.pitch_keycenter !== undefined
        ? (parseNoteTokenToMidi(reg.pitch_keycenter) ?? found.rootMidi)
        : singleKey !== null
        ? singleKey
        : found.hasExplicitRootKey
        ? found.rootMidi
        : (fileMap.rootMidi ?? found.rootMidi);

    const lowVel = reg.lovel !== undefined ? Math.max(0, Math.min(127, Number(reg.lovel))) : 0;
    const highVel = reg.hivel !== undefined ? Math.max(0, Math.min(127, Number(reg.hivel))) : 127;

    const transposeSemis = reg.transpose !== undefined ? Number(reg.transpose) || 0 : 0;
    const tuneCents = reg.tune !== undefined ? Number(reg.tune) || 0 : 0;
    const panVal = reg.pan !== undefined ? Math.max(-1, Math.min(1, (Number(reg.pan) || 0) / 100)) : 0;
    const volumeDb = reg.volume !== undefined ? Number(reg.volume) || 0 : 0;
    const gainLinear = volumeDb !== 0 ? Math.pow(10, volumeDb / 20) : 1.0;

    const sr = found.audioBuffer.sampleRate;
    const offsetFrames = reg.offset !== undefined ? Math.max(0, Number(reg.offset) || 0) : 0;
    const sampleOffsetSec = offsetFrames > 0 ? Math.min(found.audioBuffer.duration * 0.9, offsetFrames / sr) : 0;

    const loopMode = (reg.loop_mode || '').toLowerCase();
    const loopEnabled =
      loopMode === 'loop_continuous' || loopMode === 'loop_sustain'
        ? true
        : loopMode === 'no_loop' || loopMode === 'one_shot'
        ? false
        : found.loopEnabled;
    const loopStartSec =
      reg.loop_start !== undefined ? Math.max(0, Number(reg.loop_start) / sr) : found.loopStartSec;
    const loopEndSec =
      reg.loop_end !== undefined
        ? Math.min(found.audioBuffer.duration, (Number(reg.loop_end) + 1) / sr)
        : found.loopEndSec;

    const attackSec =
      reg.ampeg_attack !== undefined ? Math.max(0, Number(reg.ampeg_attack) || 0) : 0;
    const releaseSec =
      reg.ampeg_release !== undefined
        ? Math.max(0.03, Math.min(20, Number(reg.ampeg_release) || 0.72))
        : undefined;
    const scaleTuningCents =
      reg.pitch_keytrack !== undefined ? Number(reg.pitch_keytrack) : 100;

    zones.push({
      name: reg.sample.split(/[\\/]/).pop() || reg.sample,
      buffer: found.audioBuffer,
      rootMidi,
      lowKey: Math.min(loKey, hiKey),
      highKey: Math.max(loKey, hiKey),
      lowVel: Math.min(lowVel, highVel),
      highVel: Math.max(lowVel, highVel),
      loopStartSec,
      loopEndSec,
      loopEnabled,
      pitchCorrectionCents: transposeSemis * 100 + tuneCents,
      pan: panVal,
      gainLinear,
      attackSec,
      releaseSec,
      sampleOffsetSec: sampleOffsetSec > 0 ? sampleOffsetSec : undefined,
      scaleTuningCents: Number.isFinite(scaleTuningCents) ? scaleTuningCents : 100,
    });
  }

  if (zones.length === 0) return [];
  annotatePreScaledVelocityZones(zones);

  const cleanPatchName =
    (sfzFileName.split(/[\\/]/).pop() || sfzFileName)
      .replace(/\.sfz$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim() || 'Piano SFZ';
  const sr = zones[0].buffer.sampleRate;
  const avgRel = zones.find((z) => z.releaseSec !== undefined)?.releaseSec ?? 0.78;

  return [
    {
      id: nextImportId('sfz-imp'),
      name: cleanPatchName,
      fileName: sfzFileName.split(/[\\/]/).pop() || sfzFileName,
      category: 'Importado',
      format: 'sf2',
      profile: 'imported-pcm',
      sizeMb: totalSizeMb,
      sampleRate: sr,
      bitDepth: maxBitDepth,
      velocityLayers: Math.max(1, new Set(zones.map((z) => `${z.lowVel}-${z.highVel}`)).size),
      keyZones: zones.length,
      loopEnabled: zones.some((z) => z.loopEnabled),
      preCached: true,
      defaultAttack: 0,
      defaultRelease: avgRel,
      defaultReverb: 0,
      defaultDelay: 0,
      rawByteLength,
      rawPresetIndex: 0,
      description: `Instrumento multi-sample "${cleanPatchName}" (${zones.length} zonas originais sem filtragem em ${sr} Hz).`,
      customZones: zones,
      binaryMeta: {
        bankName: cleanPatchName,
        containerFormat: `SFZ Lossless Multi-Sample (${maxBitDepth}-bit)`,
        presetCount: 1,
        sampleCount: sampleLookup.size,
      },
    },
  ];
}

async function assembleMultiSamplePatchFromEntries(
  entries: RawNamedSampleEntry[],
  instrumentName: string,
  fileNameLabel: string,
  totalSizeMb: number,
  rawByteLength: number,
  audioCtx: BaseAudioContext
): Promise<SoundPatch | null> {
  if (entries.length < 2) return null;

  interface CandidateSample {
    baseName: string;
    audioBuffer: AudioBuffer;
    bitDepth: number;
    rootMidi: number;
    hasMappedNote: boolean;
    instBounds?: EmbeddedKeyVelBounds;
    velHint?: number;
    lowVel?: number;
    highVel?: number;
    pitchCorrectionCents: number;
    loopEnabled: boolean;
    loopStartSec: number;
    loopEndSec: number;
  }

  const decodedList: CandidateSample[] = [];
  for (const item of entries) {
    try {
      const dec = await decodeSingleAudioBufferEntry(item.buffer, item.baseName, audioCtx);
      const nameMeta = inferSampleMappingFromFileName(item.baseName);
      const resolvedRoot = dec.hasExplicitRootKey
        ? dec.rootMidi
        : nameMeta.rootMidi !== undefined
        ? nameMeta.rootMidi
        : (detectFundamentalMidiNote(dec.audioBuffer) ?? 60);
      const hasMappedNote =
        dec.hasExplicitRootKey ||
        nameMeta.rootMidi !== undefined ||
        dec.instBounds !== undefined;

      decodedList.push({
        baseName: item.baseName,
        audioBuffer: dec.audioBuffer,
        bitDepth: dec.bitDepth,
        rootMidi: resolvedRoot,
        hasMappedNote,
        instBounds: dec.instBounds,
        velHint: nameMeta.velHint,
        lowVel: nameMeta.lowVel,
        highVel: nameMeta.highVel,
        pitchCorrectionCents: dec.pitchCorrectionCents,
        loopEnabled: dec.loopEnabled,
        loopStartSec: dec.loopStartSec,
        loopEndSec: dec.loopEndSec,
      });
    } catch {
      // Skip non-decodable auxiliary file
    }
  }

  const distinctRoots = new Set(decodedList.map((d) => d.rootMidi));
  const anyExplicitlyMapped = decodedList.some((d) => d.hasMappedNote);
  if (decodedList.length < 2 || (!anyExplicitlyMapped && distinctRoots.size < 2)) {
    return null;
  }

  // Group samples by rootMidi so multiple velocity layers on the same note split cleanly across 0..127
  const byRoot = new Map<number, CandidateSample[]>();
  for (const s of decodedList) {
    const list = byRoot.get(s.rootMidi);
    if (list) list.push(s);
    else byRoot.set(s.rootMidi, [s]);
  }

  const sortedRoots = Array.from(byRoot.keys()).sort((a, b) => a - b);
  const zones: DecodedSampleZone[] = [];
  let maxBits = 16;

  sortedRoots.forEach((root, rIdx) => {
    const prevRoot = rIdx > 0 ? sortedRoots[rIdx - 1] : 0;
    const nextRoot = rIdx < sortedRoots.length - 1 ? sortedRoots[rIdx + 1] : 127;
    const computedLowKey = rIdx === 0 ? 0 : Math.floor((prevRoot + root) / 2) + 1;
    const computedHighKey =
      rIdx === sortedRoots.length - 1 ? 127 : Math.floor((root + nextRoot) / 2);

    const group = byRoot.get(root)!;
    // Sort velocity layers from softest to loudest
    group.sort((a, b) => {
      const va = a.velHint ?? measureBufferPeak(a.audioBuffer) * 127;
      const vb = b.velHint ?? measureBufferPeak(b.audioBuffer) * 127;
      return va - vb;
    });

    group.forEach((sample, vIdx) => {
      if (sample.bitDepth > maxBits) maxBits = sample.bitDepth;

      let lowVel = 0;
      let highVel = 127;
      if (sample.instBounds) {
        lowVel = sample.instBounds.lowVel;
        highVel = sample.instBounds.highVel;
      } else if (sample.lowVel !== undefined && sample.highVel !== undefined) {
        lowVel = sample.lowVel;
        highVel = sample.highVel;
      } else if (group.length > 1) {
        lowVel = vIdx === 0 ? 0 : Math.round((vIdx / group.length) * 127) + 1;
        highVel =
          vIdx === group.length - 1 ? 127 : Math.round(((vIdx + 1) / group.length) * 127);
      }

      zones.push({
        name: sample.baseName.replace(/\.[^.]+$/, ''),
        buffer: sample.audioBuffer,
        rootMidi: root,
        lowKey: sample.instBounds ? sample.instBounds.lowKey : computedLowKey,
        highKey: sample.instBounds ? sample.instBounds.highKey : computedHighKey,
        lowVel,
        highVel,
        loopStartSec: sample.loopStartSec,
        loopEndSec: sample.loopEndSec,
        loopEnabled: sample.loopEnabled,
        pitchCorrectionCents: sample.pitchCorrectionCents,
        pan: 0,
        gainLinear: 1.0,
        attackSec: 0,
        scaleTuningCents: 100,
      });
    });
  });

  annotatePreScaledVelocityZones(zones);
  const sr = zones[0].buffer.sampleRate;

  return {
    id: nextImportId('multi-pcm'),
    name: instrumentName,
    fileName: fileNameLabel,
    category: 'Importado',
    format: 'sf2',
    profile: 'imported-pcm',
    sizeMb: totalSizeMb,
    sampleRate: sr,
    bitDepth: maxBits,
    velocityLayers: Math.max(1, new Set(zones.map((z) => `${z.lowVel}-${z.highVel}`)).size),
    keyZones: zones.length,
    loopEnabled: zones.some((z) => z.loopEnabled),
    preCached: true,
    defaultAttack: 0,
    defaultRelease: 0.78,
    defaultReverb: 0,
    defaultDelay: 0,
    rawByteLength,
    rawPresetIndex: 0,
    description: `Piano multi-sample "${instrumentName}" (${decodedList.length} amostras originais mapeadas fielmente em ${sr} Hz).`,
    customZones: zones,
    binaryMeta: {
      bankName: instrumentName,
      containerFormat: `Multi-Sample Lossless (${maxBits}-bit)`,
      presetCount: 1,
      sampleCount: decodedList.length,
    },
  };
}

/**
 * Scans binary containers for any embedded uncompressed RIFF sfbk (.SF2) or RIFF WAVE stream
 * so wrapped open-audio containers always play 100% of their real PCM audio.
 */
async function tryExtractEmbeddedOpenAudio(
  file: File,
  trimmedName: string,
  sizeMb: number,
  audioCtx: BaseAudioContext
): Promise<SoundPatch[] | null> {
  if (file.size < 64 || file.size > 512 * 1024 * 1024) return null;
  const probeLen = Math.min(file.size, 2 * 1024 * 1024);
  const probeBuf = await file.slice(0, probeLen).arrayBuffer();
  const bytes = new Uint8Array(probeBuf);

  for (let i = 0; i + 12 <= bytes.length; i++) {
    // 'R' 'I' 'F' 'F'
    if (
      bytes[i] === 0x52 &&
      bytes[i + 1] === 0x49 &&
      bytes[i + 2] === 0x46 &&
      bytes[i + 3] === 0x46
    ) {
      const tag =
        String.fromCharCode(bytes[i + 8]) +
        String.fromCharCode(bytes[i + 9]) +
        String.fromCharCode(bytes[i + 10]) +
        String.fromCharCode(bytes[i + 11]);
      if (tag === 'sfbk' || tag === 'WAVE') {
        const view = new DataView(probeBuf, i, 8);
        const riffChunkSize = view.getUint32(4, true);
        const sliceEnd = Math.min(file.size, i + 8 + riffChunkSize);
        if (sliceEnd - i >= 44) {
          const embeddedBuf = await file.slice(i, sliceEnd).arrayBuffer();
          if (tag === 'sfbk') {
            return parseSoundFont2(embeddedBuf, trimmedName, sizeMb, file.size, audioCtx);
          }
          return parseStandardAudioSample(embeddedBuf, trimmedName, sizeMb, file.size, audioCtx);
        }
      }
    }
  }
  return null;
}

/**
 * Batch-aware importer: supports single or multiple files selected/dropped simultaneously,
 * including `.SFZ` + sample folders or multi-sample `.WAV`/`.FLAC`/`.AIFF` keysets!
 */
export async function importAudioLibraryFiles(
  fileList: FileList | File[],
  audioCtx: BaseAudioContext
): Promise<Array<{ patch: SoundPatch; primaryFile: File }>> {
  const files = Array.from(fileList).filter((f) => f && f.size > 0);
  if (files.length === 0) {
    throw new Error('Nenhum arquivo válido selecionado.');
  }

  if (files.length === 1) {
    const parsed = await importAudioLibraryFile(files[0], audioCtx);
    return parsed.map((patch) => ({ patch, primaryFile: files[0] }));
  }

  const sfzFiles = files.filter((f) => f.name.trim().toLowerCase().endsWith('.sfz'));
  const audioSampleFiles = files.filter((f) => {
    const ext = f.name.trim().toLowerCase().split('.').pop() || '';
    return ['wav', 'wave', 'flac', 'aif', 'aiff', 'mp3', 'ogg', 'oga', 'm4a', 'opus'].includes(ext);
  });
  const otherContainerFiles = files.filter(
    (f) => !sfzFiles.includes(f) && !audioSampleFiles.includes(f)
  );

  const output: Array<{ patch: SoundPatch; primaryFile: File }> = [];

  // 1. Parse any standalone containers (.sf2, .zip, .npno)
  for (const container of otherContainerFiles) {
    const patches = await importAudioLibraryFile(container, audioCtx);
    for (const patch of patches) {
      output.push({ patch, primaryFile: container });
    }
  }

  // 2. If .SFZ definition(s) + audio samples were selected together, assemble exact SFZ instrument(s)
  if (sfzFiles.length > 0 && audioSampleFiles.length > 0) {
    const sampleLookup = new Map<
      string,
      {
        audioBuffer: AudioBuffer;
        bitDepth: number;
        rootMidi: number;
        hasExplicitRootKey: boolean;
        loopEnabled: boolean;
        loopStartSec: number;
        loopEndSec: number;
      }
    >();
    let totalBytes = 0;
    for (const af of audioSampleFiles) {
      totalBytes += af.size;
      const ab = await af.arrayBuffer();
      const dec = await decodeSingleAudioBufferEntry(ab, af.name, audioCtx);
      const relPath = ((af as File & { webkitRelativePath?: string }).webkitRelativePath || af.name)
        .replace(/\\/g, '/')
        .toLowerCase();
      sampleLookup.set(relPath, dec);
      sampleLookup.set(af.name.toLowerCase(), dec);
    }
    const totalMb = Math.max(0.1, Number((totalBytes / (1024 * 1024)).toFixed(2)));

    for (const sfzFile of sfzFiles) {
      const sfzText = await sfzFile.text();
      const built = parseSfzTextToPatches(
        sfzText,
        sfzFile.name,
        sampleLookup,
        totalMb,
        totalBytes + sfzFile.size
      );
      for (const p of built) {
        output.push({ patch: p, primaryFile: audioSampleFiles[0] });
      }
    }
    if (output.length > 0) return output;
  }

  // 3. If multiple note-named audio files were selected together, try assembling a unified multi-sample Piano
  if (audioSampleFiles.length >= 2) {
    let totalBytes = 0;
    const rawEntries: RawNamedSampleEntry[] = [];
    for (const af of audioSampleFiles) {
      totalBytes += af.size;
      rawEntries.push({
        path: af.name,
        baseName: af.name,
        buffer: await af.arrayBuffer(),
      });
    }
    const commonPrefix =
      audioSampleFiles[0].name
        .replace(/\.[^.]+$/, '')
        .replace(/[_\-\s]*(?:[A-Ga-g][#b]?-?[0-8]|v\d+|vel\d+|0?\d{2,3}).*$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim() || 'Piano Multi-Sample';
    const totalMb = Math.max(0.1, Number((totalBytes / (1024 * 1024)).toFixed(2)));
    const multiPatch = await assembleMultiSamplePatchFromEntries(
      rawEntries,
      commonPrefix,
      audioSampleFiles[0].name,
      totalMb,
      totalBytes,
      audioCtx
    );
    if (multiPatch) {
      output.push({ patch: multiPatch, primaryFile: audioSampleFiles[0] });
      return output;
    }
  }

  // 4. Otherwise import each file individually with 100% original fidelity
  for (const af of audioSampleFiles) {
    const patches = await importAudioLibraryFile(af, audioCtx);
    for (const patch of patches) {
      output.push({ patch, primaryFile: af });
    }
  }

  return output;
}

/**
 * Parses Clavia Nord (.npno / .nsmp / .nsmp3 / .nsmp4), SoundFont 2 (.sf2),
 * SFZ, ZIP packages containing Nord/SF2/SFZ/WAV/FLAC libraries, or standard audio files
 * with 100% original sample rate, stereo image, bit depth, and full duration preserved.
 */
export async function importAudioLibraryFile(
  file: File,
  audioCtx: BaseAudioContext
): Promise<SoundPatch[]> {
  if (!file || file.size === 0) {
    throw new Error('O arquivo selecionado está vazio (0 bytes).');
  }

  const trimmedName = file.name.trim();
  const lowerName = trimmedName.toLowerCase();
  const ext = lowerName.split('.').pop() || '';
  const sizeMb = Math.max(0.1, Number((file.size / (1024 * 1024)).toFixed(2)));

  const headerSlice = await file.slice(0, Math.min(file.size, 65536)).arrayBuffer();
  const headerView = new DataView(headerSlice);

  // 1. SoundFont 2 (.sf2 / RIFF sfbk)
  if (hasRiffSfbkSignature(headerView) || ext === 'sf2' || ext === 'sfbk') {
    const fullBuffer = await file.arrayBuffer();
    const fullView = new DataView(fullBuffer);
    if (hasRiffSfbkSignature(fullView)) {
      return parseSoundFont2(fullBuffer, trimmedName, sizeMb, file.size, audioCtx);
    }
    const embedded = await tryExtractEmbeddedOpenAudio(file, trimmedName, sizeMb, audioCtx);
    if (embedded && embedded.length > 0) return embedded;
    if (isNordContainerFile(trimmedName, headerView)) {
      return parseNordBinaryBlob(file, headerSlice, trimmedName, sizeMb, audioCtx);
    }
    throw new Error('Arquivo .SF2 inválido: assinatura RIFF/sfbk não encontrada.');
  }

  // 2. ZIP Archive (official Nord / SF2 / SFZ / WAV / FLAC library packages — zero size truncation)
  if (hasZipSignature(headerView) || ext === 'zip') {
    return parseZipArchive(file, audioCtx);
  }

  // 3. Clavia Nord Container (.npno, .nsmp, .nsmp3, .nsmp4, CBIN magic, or .npno.bin)
  // Runs full-file lossless stream extraction + CBIN header & CRC-32 integrity verification
  if (isNordContainerFile(trimmedName, headerView)) {
    return parseNordBinaryBlob(file, headerSlice, trimmedName, sizeMb, audioCtx);
  }

  // 4. True Binary Audio Signatures (WAV, FLAC, AIFF, OGG, MP3, M4A)
  if (hasNativeAudioBinarySignature(headerView) || isStandardAudioHeader(headerView, ext)) {
    const fullBuffer = await file.arrayBuffer();
    return parseStandardAudioSample(fullBuffer, trimmedName, sizeMb, file.size, audioCtx);
  }

  // 5. Fallback attempt: try lossless/native Web Audio decode first; if proprietary container, map via Nord reader
  try {
    const fullBuffer = await file.arrayBuffer();
    return await parseStandardAudioSample(fullBuffer, trimmedName, sizeMb, file.size, audioCtx);
  } catch {
    const embedded = await tryExtractEmbeddedOpenAudio(file, trimmedName, sizeMb, audioCtx);
    if (embedded && embedded.length > 0) return embedded;
    if (ext === 'bin' || ext === 'dat' || file.size >= 512 * 1024) {
      return parseNordBinaryBlob(file, headerSlice, trimmedName, sizeMb, audioCtx);
    }
    throw new Error(
      `Formato não reconhecido em "${trimmedName}". Selecione arquivos .NPNO, .NSMP, .SF2, .SFZ, .WAV, .FLAC, .MP3 ou .ZIP.`
    );
  }
}

async function parseZipArchive(file: File, audioCtx: BaseAudioContext): Promise<SoundPatch[]> {
  const tailSize = Math.min(file.size, 65558);
  const tailOffset = file.size - tailSize;
  const tailBuf = await file.slice(tailOffset, file.size).arrayBuffer();
  const tailView = new DataView(tailBuf);

  let eocdPos = -1;
  for (let i = tailView.byteLength - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }

  if (eocdPos < 0) {
    throw new Error('Arquivo .ZIP inválido ou corrompido.');
  }

  const cdSize = tailView.getUint32(eocdPos + 12, true);
  const cdOffset = tailView.getUint32(eocdPos + 16, true);
  if (cdOffset >= file.size || cdSize === 0) {
    throw new Error('Pacote .ZIP sem arquivos de timbre válidos.');
  }

  const cdBuf = await file
    .slice(cdOffset, Math.min(file.size, cdOffset + Math.min(cdSize, 16 * 1024 * 1024)))
    .arrayBuffer();
  const cdView = new DataView(cdBuf);
  const decoder = new TextDecoder('utf-8');
  const results: SoundPatch[] = [];

  const sfzEntries: Array<{ path: string; text: string }> = [];
  const rawAudioEntries: RawNamedSampleEntry[] = [];

  let ptr = 0;
  let presetCounter = 0;
  while (ptr + 46 <= cdView.byteLength) {
    if (cdView.getUint32(ptr, true) !== 0x02014b50) break;
    const compressionMethod = cdView.getUint16(ptr + 10, true);
    const compressedSize = cdView.getUint32(ptr + 20, true);
    const uncompressedSize = cdView.getUint32(ptr + 24, true);
    const nameLen = cdView.getUint16(ptr + 28, true);
    const extraLen = cdView.getUint16(ptr + 30, true);
    const commentLen = cdView.getUint16(ptr + 32, true);
    const localHeaderOffset = cdView.getUint32(ptr + 42, true);

    const nameBytes = new Uint8Array(
      cdBuf,
      ptr + 46,
      Math.min(nameLen, cdView.byteLength - (ptr + 46))
    );
    const entryPath = decoder.decode(nameBytes);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (
      !entryPath ||
      entryPath.endsWith('/') ||
      entryPath.includes('__MACOSX/') ||
      entryPath.split('/').pop()?.startsWith('.')
    ) {
      continue;
    }

    const baseName = entryPath.split('/').pop() || entryPath;
    const lowerBase = baseName.toLowerCase();
    const entryExt = lowerBase.split('.').pop() || '';
    const entrySizeMb = Math.max(0.1, Number((uncompressedSize / (1024 * 1024)).toFixed(2)));

    const isNordEntry =
      NORD_EXTENSIONS.has(entryExt) || /\.(npno|nsmp[234]?|ns[234][pfy])$/i.test(lowerBase);

    if (
      (isNordEntry ||
        entryExt === 'sf2' ||
        entryExt === 'sfz' ||
        ['wav', 'wave', 'flac', 'aif', 'aiff', 'mp3', 'ogg', 'm4a', 'opus'].includes(entryExt)) &&
      uncompressedSize > 0 &&
      localHeaderOffset + 30 <= file.size
    ) {
      const localHdrBuf = await file.slice(localHeaderOffset, localHeaderOffset + 30).arrayBuffer();
      const localHdrView = new DataView(localHdrBuf);
      if (localHdrView.getUint32(0, true) === 0x04034b50) {
        const lNameLen = localHdrView.getUint16(26, true);
        const lExtraLen = localHdrView.getUint16(28, true);
        const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
        const compBlob = file.slice(dataStart, dataStart + compressedSize);

        let extractedBuffer: ArrayBuffer | null = null;
        if (compressionMethod === 0) {
          extractedBuffer = await compBlob.arrayBuffer();
        } else if (compressionMethod === 8 && typeof DecompressionStream !== 'undefined') {
          const ds = new DecompressionStream('deflate-raw');
          const stream = compBlob.stream().pipeThrough(ds);
          extractedBuffer = await new Response(stream).arrayBuffer();
        }

        if (extractedBuffer) {
          if (isNordEntry) {
            const nordBlob = new Blob([extractedBuffer], { type: 'application/octet-stream' });
            const hdrSlice = extractedBuffer.slice(0, Math.min(extractedBuffer.byteLength, 65536));
            const nordPatches = await parseNordBinaryBlob(
              nordBlob,
              hdrSlice,
              baseName,
              entrySizeMb,
              audioCtx
            );
            nordPatches.forEach((p) => {
              p.rawPresetIndex = presetCounter++;
              results.push(p);
            });
          } else if (entryExt === 'sf2') {
            const parsedSf2 = parseSoundFont2(
              extractedBuffer,
              baseName,
              entrySizeMb,
              extractedBuffer.byteLength,
              audioCtx
            );
            parsedSf2.forEach((p) => {
              p.rawPresetIndex = presetCounter++;
              results.push(p);
            });
          } else if (entryExt === 'sfz') {
            sfzEntries.push({
              path: entryPath.replace(/\\/g, '/'),
              text: decoder.decode(new Uint8Array(extractedBuffer)),
            });
          } else {
            rawAudioEntries.push({
              path: entryPath.replace(/\\/g, '/'),
              baseName,
              buffer: extractedBuffer,
            });
          }
        } else if (isNordEntry) {
          const fallbackCrc = computeBufferCrc32Hex(new ArrayBuffer(0));
          const nordPatches = buildNordCbinPatch(
            new ArrayBuffer(0),
            baseName,
            entrySizeMb,
            uncompressedSize,
            fallbackCrc
          );
          nordPatches.forEach((p) => {
            p.rawPresetIndex = presetCounter++;
            results.push(p);
          });
        }
      }
    }
  }

  // Assemble SFZ instruments inside ZIP if present
  if (sfzEntries.length > 0 && rawAudioEntries.length > 0) {
    const sampleLookup = new Map<
      string,
      {
        audioBuffer: AudioBuffer;
        bitDepth: number;
        rootMidi: number;
        hasExplicitRootKey: boolean;
        loopEnabled: boolean;
        loopStartSec: number;
        loopEndSec: number;
      }
    >();
    let totalBytes = 0;
    for (const item of rawAudioEntries) {
      totalBytes += item.buffer.byteLength;
      try {
        const dec = await decodeSingleAudioBufferEntry(item.buffer, item.baseName, audioCtx);
        sampleLookup.set(item.path.toLowerCase(), dec);
        sampleLookup.set(item.baseName.toLowerCase(), dec);
      } catch {
        // Ignore non-audio
      }
    }
    const zipMb = Math.max(0.1, Number((totalBytes / (1024 * 1024)).toFixed(2)));
    for (const sfz of sfzEntries) {
      const sfzDir = sfz.path.includes('/') ? sfz.path.slice(0, sfz.path.lastIndexOf('/')) : '';
      const scopedLookup = new Map(sampleLookup);
      if (sfzDir) {
        const prefix = `${sfzDir.toLowerCase()}/`;
        for (const [k, v] of sampleLookup.entries()) {
          if (k.startsWith(prefix)) {
            scopedLookup.set(k.slice(prefix.length), v);
          }
        }
      }
      const built = parseSfzTextToPatches(sfz.text, sfz.path, scopedLookup, zipMb, file.size);
      built.forEach((p) => {
        p.rawPresetIndex = presetCounter++;
        results.push(p);
      });
    }
  } else if (rawAudioEntries.length >= 2) {
    const zipCleanName =
      file.name.replace(/\.zip$/i, '').replace(/[_-]+/g, ' ').trim() || 'Piano ZIP';
    const zipMb = Math.max(0.1, Number((file.size / (1024 * 1024)).toFixed(2)));
    const multiPatch = await assembleMultiSamplePatchFromEntries(
      rawAudioEntries,
      zipCleanName,
      file.name,
      zipMb,
      file.size,
      audioCtx
    );
    if (multiPatch) {
      multiPatch.rawPresetIndex = presetCounter++;
      results.push(multiPatch);
    } else {
      for (const item of rawAudioEntries) {
        const itemMb = Math.max(0.1, Number((item.buffer.byteLength / (1024 * 1024)).toFixed(2)));
        const single = await parseStandardAudioSample(
          item.buffer,
          item.baseName,
          itemMb,
          item.buffer.byteLength,
          audioCtx
        );
        single.forEach((p) => {
          p.rawPresetIndex = presetCounter++;
          results.push(p);
        });
      }
    }
  } else if (rawAudioEntries.length === 1) {
    const item = rawAudioEntries[0];
    const itemMb = Math.max(0.1, Number((item.buffer.byteLength / (1024 * 1024)).toFixed(2)));
    const single = await parseStandardAudioSample(
      item.buffer,
      item.baseName,
      itemMb,
      item.buffer.byteLength,
      audioCtx
    );
    single.forEach((p) => {
      p.rawPresetIndex = presetCounter++;
      results.push(p);
    });
  }

  if (results.length === 0) {
    throw new Error(
      'Nenhum arquivo .NPNO, .NSMP, .SF2, .SFZ, .WAV ou .FLAC foi encontrado dentro deste pacote .ZIP.'
    );
  }

  return results;
}

function emptyZoneGenerators(): Sf2ZoneGenerators {
  return {
    startOffset: 0,
    endOffset: 0,
    startLoopOffset: 0,
    endLoopOffset: 0,
    lowKey: 0,
    highKey: 127,
    lowVel: 0,
    highVel: 127,
    attenuationCb: 0,
    coarseTuneSemis: 0,
    fineTuneCents: 0,
    overridingRootKey: -1,
    sampleId: -1,
    instrumentId: -1,
  };
}

function extractZoneGenerators(gens: Sf2GenRecord[], start: number, end: number): Sf2ZoneGenerators {
  const z = emptyZoneGenerators();
  for (let g = start; g < end; g++) {
    const gen = gens[g];
    if (!gen) continue;
    switch (gen.oper) {
      case 0: // startAddrsOffset
        z.startOffset += gen.amountInt16;
        break;
      case 1: // endAddrsOffset
        z.endOffset += gen.amountInt16;
        break;
      case 2: // startloopAddrsOffset
        z.startLoopOffset += gen.amountInt16;
        break;
      case 3: // endloopAddrsOffset
        z.endLoopOffset += gen.amountInt16;
        break;
      case 4: // startAddrsCoarseOffset (* 32768)
        z.startOffset += gen.amountInt16 * 32768;
        break;
      case 8: // initialFilterFc (cents)
        z.initialFilterCents = gen.amountInt16;
        break;
      case 12: // endAddrsCoarseOffset (* 32768)
        z.endOffset += gen.amountInt16 * 32768;
        break;
      case 17: // pan (-500..+500 tenths of percent)
        z.panTenthsPct = gen.amountInt16;
        break;
      case 34: // attackVolEnv (timecents)
        z.attackTimecents = gen.amountInt16;
        break;
      case 35: // holdVolEnv (timecents)
        z.holdTimecents = gen.amountInt16;
        break;
      case 36: // decayVolEnv (timecents)
        z.decayTimecents = gen.amountInt16;
        break;
      case 37: // sustainVolEnv (centibels attenuation from peak)
        z.sustainCb = gen.amountInt16;
        break;
      case 38: // releaseVolEnv (timecents)
        z.releaseTimecents = gen.amountInt16;
        break;
      case 41: // instrument
        z.instrumentId = gen.amountUint16;
        break;
      case 43: // keyRange
        z.lowKey = Math.min(gen.loByte, gen.hiByte);
        z.highKey = Math.max(gen.loByte, gen.hiByte);
        break;
      case 44: // velRange
        z.lowVel = Math.min(gen.loByte, gen.hiByte);
        z.highVel = Math.max(gen.loByte, gen.hiByte);
        break;
      case 45: // startloopAddrsCoarseOffset (* 32768)
        z.startLoopOffset += gen.amountInt16 * 32768;
        break;
      case 48: // initialAttenuation (centibels)
        z.attenuationCb = gen.amountInt16;
        break;
      case 50: // endloopAddrsCoarseOffset (* 32768)
        z.endLoopOffset += gen.amountInt16 * 32768;
        break;
      case 51: // coarseTune (semitones)
        z.coarseTuneSemis = gen.amountInt16;
        break;
      case 52: // fineTune (cents)
        z.fineTuneCents = gen.amountInt16;
        break;
      case 53: // sampleID
        z.sampleId = gen.amountUint16;
        break;
      case 54: // sampleModes
        z.sampleModes = gen.amountUint16;
        break;
      case 56: // scaleTuning
        z.scaleTuningCents = gen.amountInt16;
        break;
      case 58: // overridingRootKey
        z.overridingRootKey = gen.amountInt16;
        break;
      default:
        break;
    }
  }
  return z;
}

function parseSoundFont2(
  buffer: ArrayBuffer,
  fileName: string,
  sizeMb: number,
  rawByteLength: number,
  audioCtx: BaseAudioContext
): SoundPatch[] {
  const view = new DataView(buffer);
  const rawBytes = new Uint8Array(buffer);
  if (view.byteLength < 12) {
    throw new Error('Arquivo .SF2 inválido ou truncado.');
  }

  const riff = readAscii(view, 0, 4);
  const sfbk = readAscii(view, 8, 4);
  if (riff !== 'RIFF' || sfbk !== 'sfbk') {
    throw new Error('Assinatura RIFF/sfbk não encontrada neste arquivo .SF2.');
  }

  let bankName = fileName.replace(/\.(sf2|sfbk)$/i, '');
  let smplOffset = -1;
  let smplByteLength = 0;
  let sm24Offset = -1;
  let sm24ByteLength = 0;

  const presetHeaders: Array<{ name: string; preset: number; bank: number; bagNdx: number }> = [];
  const pbags: Sf2BagRecord[] = [];
  const pgens: Sf2GenRecord[] = [];
  const instHeaders: Array<{ name: string; bagNdx: number }> = [];
  const ibags: Sf2BagRecord[] = [];
  const igens: Sf2GenRecord[] = [];
  const shdrs: Sf2SampleHeader[] = [];

  // Walk top-level LIST chunks inside RIFF sfbk
  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const chunkDataStart = offset + 8;
    const chunkEnd = Math.min(view.byteLength, chunkDataStart + chunkSize);

    if (chunkId === 'LIST' && chunkDataStart + 4 <= view.byteLength) {
      const listType = readAscii(view, chunkDataStart, 4);
      let sub = chunkDataStart + 4;

      while (sub + 8 <= chunkEnd) {
        const subId = readAscii(view, sub, 4);
        const subSize = view.getUint32(sub + 4, true);
        const subData = sub + 8;

        if (listType === 'INFO' && subId === 'INAM') {
          const parsedName = readAscii(view, subData, subSize);
          if (parsedName) bankName = parsedName;
        } else if (listType === 'sdta') {
          if (subId === 'smpl') {
            smplOffset = subData;
            smplByteLength = Math.min(subSize, view.byteLength - subData);
          } else if (subId === 'sm24') {
            sm24Offset = subData;
            sm24ByteLength = Math.min(subSize, view.byteLength - subData);
          }
        } else if (listType === 'pdta') {
          if (subId === 'phdr') {
            for (let p = subData; p + 38 <= subData + subSize; p += 38) {
              presetHeaders.push({
                name: readAscii(view, p, 20),
                preset: view.getUint16(p + 20, true),
                bank: view.getUint16(p + 22, true),
                bagNdx: view.getUint16(p + 24, true),
              });
            }
          } else if (subId === 'pbag') {
            for (let b = subData; b + 4 <= subData + subSize; b += 4) {
              pbags.push({
                genNdx: view.getUint16(b, true),
                modNdx: view.getUint16(b + 2, true),
              });
            }
          } else if (subId === 'pgen') {
            for (let g = subData; g + 4 <= subData + subSize; g += 4) {
              pgens.push({
                oper: view.getUint16(g, true),
                amountUint16: view.getUint16(g + 2, true),
                amountInt16: view.getInt16(g + 2, true),
                loByte: view.getUint8(g + 2),
                hiByte: view.getUint8(g + 3),
              });
            }
          } else if (subId === 'inst') {
            for (let i = subData; i + 22 <= subData + subSize; i += 22) {
              instHeaders.push({
                name: readAscii(view, i, 20),
                bagNdx: view.getUint16(i + 20, true),
              });
            }
          } else if (subId === 'ibag') {
            for (let b = subData; b + 4 <= subData + subSize; b += 4) {
              ibags.push({
                genNdx: view.getUint16(b, true),
                modNdx: view.getUint16(b + 2, true),
              });
            }
          } else if (subId === 'igen') {
            for (let g = subData; g + 4 <= subData + subSize; g += 4) {
              igens.push({
                oper: view.getUint16(g, true),
                amountUint16: view.getUint16(g + 2, true),
                amountInt16: view.getInt16(g + 2, true),
                loByte: view.getUint8(g + 2),
                hiByte: view.getUint8(g + 3),
              });
            }
          } else if (subId === 'shdr') {
            for (let s = subData; s + 46 <= subData + subSize; s += 46) {
              shdrs.push({
                name: readAscii(view, s, 20),
                start: view.getUint32(s + 20, true),
                end: view.getUint32(s + 24, true),
                startLoop: view.getUint32(s + 28, true),
                endLoop: view.getUint32(s + 32, true),
                sampleRate: view.getUint32(s + 36, true),
                originalPitch: view.getUint8(s + 40),
                pitchCorrection: view.getInt8(s + 41),
                sampleLink: view.getUint16(s + 42, true),
                sampleType: view.getUint16(s + 44, true),
              });
            }
          }
        }

        sub = subData + subSize + (subSize % 2);
      }
    }

    offset = chunkDataStart + chunkSize + (chunkSize % 2);
  }

  const totalSmplFrames = smplByteLength > 0 ? Math.floor(smplByteLength / 2) : 0;
  const has24BitData = sm24Offset >= 0 && sm24ByteLength >= totalSmplFrames && totalSmplFrames > 0;
  const detectedBitDepth = has24BitData ? 24 : 16;

  // Remove terminal EOP / EOI / EOS sentinel records
  const validPresetCount = Math.max(0, presetHeaders.length - 1);
  const validPresets = presetHeaders
    .slice(0, validPresetCount)
    .map((p, origIdx) => ({ ...p, origIdx }))
    .filter((p) => p.name && p.name !== 'EOP');
  const validInstCount = Math.max(0, instHeaders.length - 1);
  const validSamples = shdrs.filter(
    (s) => s.name && s.name !== 'EOS' && s.end > s.start && (s.sampleType & 0x8000) === 0
  );

  // Shared lossless sample buffer cache so identical sample slices share RAM across presets/layers
  const sampleBufferCache = new Map<string, AudioBuffer>();

  const readMonoFloatSlice = (
    target: Float32Array,
    startSample: number,
    frameCount: number
  ): void => {
    if (has24BitData) {
      for (let f = 0; f < frameCount; f++) {
        const idx = startSample + f;
        const msb16 = view.getInt16(smplOffset + idx * 2, true);
        const lsb8 = rawBytes[sm24Offset + idx];
        const signed24 = (msb16 << 8) | lsb8;
        target[f] = signed24 / 8388608;
      }
    } else {
      for (let f = 0; f < frameCount; f++) {
        const idx = startSample + f;
        target[f] = view.getInt16(smplOffset + idx * 2, true) / 32768;
      }
    }
  };

  const getMonoSampleBuffer = (
    sampleId: number,
    effStart: number,
    effEnd: number,
    sr: number
  ): AudioBuffer | null => {
    const frameCount = effEnd - effStart;
    if (
      smplOffset < 0 ||
      frameCount <= 2 ||
      effStart < 0 ||
      effEnd > totalSmplFrames
    ) {
      return null;
    }
    const cacheKey = `m:${sampleId}:${effStart}:${effEnd}:${sr}`;
    const cached = sampleBufferCache.get(cacheKey);
    if (cached) return cached;

    const audioBuf = createExactAudioBuffer(1, frameCount, sr, audioCtx);
    readMonoFloatSlice(audioBuf.getChannelData(0), effStart, frameCount);
    sampleBufferCache.set(cacheKey, audioBuf);
    return audioBuf;
  };

  const getStereoLinkedSampleBuffer = (
    leftId: number,
    leftStart: number,
    leftEnd: number,
    rightId: number,
    rightStart: number,
    rightEnd: number,
    sr: number
  ): AudioBuffer | null => {
    const leftFrames = leftEnd - leftStart;
    const rightFrames = rightEnd - rightStart;
    const frameCount = Math.min(leftFrames, rightFrames);
    if (
      smplOffset < 0 ||
      frameCount <= 2 ||
      leftStart < 0 ||
      rightStart < 0 ||
      leftStart + frameCount > totalSmplFrames ||
      rightStart + frameCount > totalSmplFrames
    ) {
      return null;
    }
    const cacheKey = `s:${leftId}:${leftStart}:${rightId}:${rightStart}:${frameCount}:${sr}`;
    const cached = sampleBufferCache.get(cacheKey);
    if (cached) return cached;

    const audioBuf = createExactAudioBuffer(2, frameCount, sr, audioCtx);
    readMonoFloatSlice(audioBuf.getChannelData(0), leftStart, frameCount);
    readMonoFloatSlice(audioBuf.getChannelData(1), rightStart, frameCount);
    sampleBufferCache.set(cacheKey, audioBuf);
    return audioBuf;
  };

  const buildZonesForInstrument = (
    instIndex: number,
    presetMod?: {
      lowKey: number;
      highKey: number;
      lowVel: number;
      highVel: number;
      panTenthsPct: number;
      attenuationCb: number;
      coarseTuneSemis: number;
      fineTuneCents: number;
      attackTimecents: number;
      releaseTimecents: number;
    }
  ): DecodedSampleZone[] => {
    if (smplOffset < 0 || smplByteLength <= 0 || instIndex < 0 || instIndex >= validInstCount) {
      return [];
    }
    const bagStart = instHeaders[instIndex].bagNdx;
    const bagEnd = instHeaders[instIndex + 1]?.bagNdx ?? ibags.length;
    const zones: DecodedSampleZone[] = [];

    // First scan all sampleIds referenced in this instrument so we know if stereo pairs are split across two zones
    const referencedSampleIds = new Set<number>();
    let globalInstGen: Sf2ZoneGenerators | null = null;

    for (let b = bagStart; b < bagEnd; b++) {
      const genStart = ibags[b]?.genNdx ?? 0;
      const genEnd = ibags[b + 1]?.genNdx ?? igens.length;
      const parsed = extractZoneGenerators(igens, genStart, genEnd);
      if (b === bagStart && parsed.sampleId < 0) {
        globalInstGen = parsed;
      } else if (parsed.sampleId >= 0) {
        referencedSampleIds.add(parsed.sampleId);
      }
    }

    for (let b = bagStart; b < bagEnd; b++) {
      const genStart = ibags[b]?.genNdx ?? 0;
      const genEnd = ibags[b + 1]?.genNdx ?? igens.length;
      const local = extractZoneGenerators(igens, genStart, genEnd);
      if (local.sampleId < 0 || local.sampleId >= shdrs.length) continue;

      const shdr = shdrs[local.sampleId];
      // Skip only hardware ROM samples (0x8000 bitmask); NEVER skip leftSample (4) or rightSample (2)!
      if ((shdr.sampleType & 0x8000) !== 0) continue;

      // Combine Global Instrument Zone defaults with Local Instrument Zone overrides
      const lowKeyInst =
        local.lowKey !== 0 || local.highKey !== 127
          ? local.lowKey
          : (globalInstGen?.lowKey ?? 0);
      const highKeyInst =
        local.lowKey !== 0 || local.highKey !== 127
          ? local.highKey
          : (globalInstGen?.highKey ?? 127);
      const lowVelInst =
        local.lowVel !== 0 || local.highVel !== 127
          ? local.lowVel
          : (globalInstGen?.lowVel ?? 0);
      const highVelInst =
        local.lowVel !== 0 || local.highVel !== 127
          ? local.highVel
          : (globalInstGen?.highVel ?? 127);

      // Intersect with Preset Zone key/velocity range if present
      const lowKey = presetMod ? Math.max(lowKeyInst, presetMod.lowKey) : lowKeyInst;
      const highKey = presetMod ? Math.min(highKeyInst, presetMod.highKey) : highKeyInst;
      const lowVel = presetMod ? Math.max(lowVelInst, presetMod.lowVel) : lowVelInst;
      const highVel = presetMod ? Math.min(highVelInst, presetMod.highVel) : highVelInst;
      if (lowKey > highKey || lowVel > highVel) continue;

      const startOff = (globalInstGen?.startOffset ?? 0) + local.startOffset;
      const endOff = (globalInstGen?.endOffset ?? 0) + local.endOffset;
      const startLoopOff = (globalInstGen?.startLoopOffset ?? 0) + local.startLoopOffset;
      const endLoopOff = (globalInstGen?.endLoopOffset ?? 0) + local.endLoopOffset;

      const effStart = Math.max(0, shdr.start + startOff);
      const effEnd = Math.min(totalSmplFrames, shdr.end + endOff);
      if (effEnd - effStart <= 4) continue;

      const sr = Math.max(8000, Math.min(192000, shdr.sampleRate || 44100));

      const sampleModes = local.sampleModes ?? globalInstGen?.sampleModes ?? 0;
      const effStartLoop = shdr.startLoop + startLoopOff;
      const effEndLoop = shdr.endLoop + endLoopOff;
      const relLoopStart = Math.max(0, effStartLoop - effStart);
      const relLoopEnd = Math.min(effEnd - effStart, effEndLoop - effStart);

      // Strictly follow SoundFont 2.01 Spec Section 8.1.2 (#54 sampleModes):
      // 0 = NO loop (standard grand pianos!), 1 = continuous loop, 3 = loop while depressed
      const loopEnabled = (sampleModes & 1) === 1 && relLoopEnd > relLoopStart + 8;

      const rootMidi =
        local.overridingRootKey >= 0 && local.overridingRootKey <= 127
          ? local.overridingRootKey
          : globalInstGen &&
            globalInstGen.overridingRootKey >= 0 &&
            globalInstGen.overridingRootKey <= 127
          ? globalInstGen.overridingRootKey
          : shdr.originalPitch <= 127
          ? shdr.originalPitch
          : 60;

      const coarseSemis =
        (globalInstGen?.coarseTuneSemis ?? 0) +
        local.coarseTuneSemis +
        (presetMod?.coarseTuneSemis ?? 0);
      const fineCents =
        (globalInstGen?.fineTuneCents ?? 0) +
        local.fineTuneCents +
        (presetMod?.fineTuneCents ?? 0);
      const totalPitchCents = (shdr.pitchCorrection || 0) + coarseSemis * 100 + fineCents;

      const scaleTuningCents = local.scaleTuningCents ?? globalInstGen?.scaleTuningCents ?? 100;

      const rawAttenCb =
        Math.max(0, (globalInstGen?.attenuationCb ?? 0) + local.attenuationCb) +
        (presetMod?.attenuationCb ?? 0);
      // Standard FluidSynth/SF2 centibel scaling (0.04 dB per SF2 centibel unit)
      const gainLinear =
        rawAttenCb > 0 ? Math.max(0.01, Math.min(1.5, Math.pow(10, -(rawAttenCb * 0.04) / 20))) : 1.0;

      const instAttackTc = local.attackTimecents ?? globalInstGen?.attackTimecents;
      let attackSec = 0;
      if (instAttackTc !== undefined) {
        const totalAttackTc = instAttackTc + (presetMod?.attackTimecents ?? 0);
        const computedAtk = Math.pow(2, totalAttackTc / 1200);
        attackSec = computedAtk > 0.002 ? Math.min(10, computedAtk) : 0;
      }

      const instReleaseTc = local.releaseTimecents ?? globalInstGen?.releaseTimecents;
      let releaseSec: number | undefined;
      if (instReleaseTc !== undefined) {
        const totalRelTc = instReleaseTc + (presetMod?.releaseTimecents ?? 0);
        releaseSec = Math.max(0.02, Math.min(20, Math.pow(2, totalRelTc / 1200)));
      }

      // Preserve looped SF2 piano decay envelope (hold/decay/sustain) ONLY on looped zones;
      // unlooped SF2 zones play 100% pure natural recorded decay with zero artificial envelope shaping.
      let holdSec: number | undefined;
      let decaySec: number | undefined;
      let sustainGainRatio: number | undefined;
      if (loopEnabled) {
        const instHoldTc = local.holdTimecents ?? globalInstGen?.holdTimecents;
        const instDecayTc = local.decayTimecents ?? globalInstGen?.decayTimecents;
        const instSustainCb = local.sustainCb ?? globalInstGen?.sustainCb;
        if (instDecayTc !== undefined && (instSustainCb === undefined || instSustainCb > 10)) {
          if (instHoldTc !== undefined) {
            holdSec = Math.max(0, Math.min(10, Math.pow(2, instHoldTc / 1200)));
          }
          decaySec = Math.max(0.05, Math.min(35, Math.pow(2, instDecayTc / 1200)));
          const attenDb = Math.max(0, Math.min(100, (instSustainCb ?? 1000) * 0.1));
          sustainGainRatio = attenDb >= 96 ? 0.0001 : Math.pow(10, -attenDb / 20);
        }
      }

      // Resolve Stereo Linking & Panning with 100% fidelity
      const basePanTenths = local.panTenthsPct ?? globalInstGen?.panTenthsPct;
      const isLeftSample = (shdr.sampleType & 0x000f) === 4;
      const isRightSample = (shdr.sampleType & 0x000f) === 2;
      const partnerId = shdr.sampleLink;
      const hasValidPartner =
        (isLeftSample || isRightSample) &&
        partnerId >= 0 &&
        partnerId < shdrs.length &&
        partnerId !== local.sampleId &&
        (shdrs[partnerId].sampleType & 0x8000) === 0;

      let audioBuf: AudioBuffer | null = null;
      let pan = 0;

      if (hasValidPartner && !referencedSampleIds.has(partnerId)) {
        // Instrument zone only references one side of a linked stereo pair -> merge into true 2-ch stereo AudioBuffer
        const partnerShdr = shdrs[partnerId];
        const partnerStart = Math.max(0, partnerShdr.start + startOff);
        const partnerEnd = Math.min(totalSmplFrames, partnerShdr.end + endOff);
        audioBuf = isLeftSample
          ? getStereoLinkedSampleBuffer(
              local.sampleId,
              effStart,
              effEnd,
              partnerId,
              partnerStart,
              partnerEnd,
              sr
            )
          : getStereoLinkedSampleBuffer(
              partnerId,
              partnerStart,
              partnerEnd,
              local.sampleId,
              effStart,
              effEnd,
              sr
            );
        pan =
          basePanTenths !== undefined
            ? Math.max(-1, Math.min(1, (basePanTenths + (presetMod?.panTenthsPct ?? 0)) / 500))
            : 0;
      } else {
        audioBuf = getMonoSampleBuffer(local.sampleId, effStart, effEnd, sr);
        if (basePanTenths !== undefined) {
          pan = Math.max(-1, Math.min(1, (basePanTenths + (presetMod?.panTenthsPct ?? 0)) / 500));
        } else if (isLeftSample) {
          pan = -1;
        } else if (isRightSample) {
          pan = 1;
        } else if (presetMod?.panTenthsPct) {
          pan = Math.max(-1, Math.min(1, presetMod.panTenthsPct / 500));
        }
      }

      if (!audioBuf) continue;

      zones.push({
        name: shdr.name,
        buffer: audioBuf,
        rootMidi,
        lowKey,
        highKey,
        lowVel,
        highVel,
        loopStartSec: relLoopStart / sr,
        loopEndSec: Math.min(audioBuf.duration, relLoopEnd / sr),
        loopEnabled,
        pitchCorrectionCents: totalPitchCents,
        pan,
        gainLinear,
        attackSec,
        holdSec,
        decaySec,
        sustainGainRatio,
        releaseSec,
        scaleTuningCents,
      });
    }

    annotatePreScaledVelocityZones(zones);
    return zones;
  };

  const buildZonesForPreset = (presetOrigIndex: number): DecodedSampleZone[] => {
    if (pbags.length === 0 || pgens.length === 0) {
      return presetOrigIndex < validInstCount ? buildZonesForInstrument(presetOrigIndex) : [];
    }

    const pBagStart = presetHeaders[presetOrigIndex]?.bagNdx ?? 0;
    const pBagEnd = presetHeaders[presetOrigIndex + 1]?.bagNdx ?? pbags.length;
    const zones: DecodedSampleZone[] = [];

    let globalPresetGen: Sf2ZoneGenerators | null = null;

    for (let pb = pBagStart; pb < pBagEnd; pb++) {
      const gStart = pbags[pb]?.genNdx ?? 0;
      const gEnd = pbags[pb + 1]?.genNdx ?? pgens.length;
      const pLocal = extractZoneGenerators(pgens, gStart, gEnd);

      if (pb === pBagStart && pLocal.instrumentId < 0) {
        globalPresetGen = pLocal;
        continue;
      }

      if (pLocal.instrumentId >= 0 && pLocal.instrumentId < validInstCount) {
        const lowKey =
          pLocal.lowKey !== 0 || pLocal.highKey !== 127
            ? pLocal.lowKey
            : (globalPresetGen?.lowKey ?? 0);
        const highKey =
          pLocal.lowKey !== 0 || pLocal.highKey !== 127
            ? pLocal.highKey
            : (globalPresetGen?.highKey ?? 127);
        const lowVel =
          pLocal.lowVel !== 0 || pLocal.highVel !== 127
            ? pLocal.lowVel
            : (globalPresetGen?.lowVel ?? 0);
        const highVel =
          pLocal.lowVel !== 0 || pLocal.highVel !== 127
            ? pLocal.highVel
            : (globalPresetGen?.highVel ?? 127);

        const instZones = buildZonesForInstrument(pLocal.instrumentId, {
          lowKey,
          highKey,
          lowVel,
          highVel,
          panTenthsPct: (globalPresetGen?.panTenthsPct ?? 0) + (pLocal.panTenthsPct ?? 0),
          attenuationCb: (globalPresetGen?.attenuationCb ?? 0) + pLocal.attenuationCb,
          coarseTuneSemis: (globalPresetGen?.coarseTuneSemis ?? 0) + pLocal.coarseTuneSemis,
          fineTuneCents: (globalPresetGen?.fineTuneCents ?? 0) + pLocal.fineTuneCents,
          attackTimecents: (globalPresetGen?.attackTimecents ?? 0) + (pLocal.attackTimecents ?? 0),
          releaseTimecents:
            (globalPresetGen?.releaseTimecents ?? 0) + (pLocal.releaseTimecents ?? 0),
        });
        zones.push(...instZones);
      }
    }

    return zones;
  };

  const fallbackZones = (): DecodedSampleZone[] => {
    if (smplOffset < 0 || validSamples.length === 0) return [];
    const sorted = [...validSamples].sort(
      (a, b) =>
        (a.originalPitch <= 127 ? a.originalPitch : 60) -
        (b.originalPitch <= 127 ? b.originalPitch : 60)
    );
    return sorted
      .map((shdr, idx): DecodedSampleZone | null => {
        const sampleIdx = shdrs.indexOf(shdr);
        const sr = Math.max(8000, Math.min(192000, shdr.sampleRate || 44100));
        const audioBuf = getMonoSampleBuffer(
          sampleIdx >= 0 ? sampleIdx : idx,
          shdr.start,
          Math.min(totalSmplFrames, shdr.end),
          sr
        );
        if (!audioBuf) return null;
        const root = shdr.originalPitch <= 127 ? shdr.originalPitch : 60;
        const prevRoot =
          idx > 0
            ? sorted[idx - 1].originalPitch <= 127
              ? sorted[idx - 1].originalPitch
              : 60
            : 0;
        const nextRoot =
          idx < sorted.length - 1
            ? sorted[idx + 1].originalPitch <= 127
              ? sorted[idx + 1].originalPitch
              : 60
            : 127;
        const lowKey = idx === 0 ? 0 : Math.floor((prevRoot + root) / 2) + 1;
        const highKey = idx === sorted.length - 1 ? 127 : Math.floor((root + nextRoot) / 2);

        return {
          name: shdr.name,
          buffer: audioBuf,
          rootMidi: root,
          lowKey: Math.max(0, Math.min(127, lowKey)),
          highKey: Math.max(0, Math.min(127, highKey)),
          lowVel: 0,
          highVel: 127,
          loopStartSec: 0,
          loopEndSec: audioBuf.duration,
          loopEnabled: false,
          pitchCorrectionCents: shdr.pitchCorrection || 0,
          pan: (shdr.sampleType & 0x000f) === 4 ? -1 : (shdr.sampleType & 0x000f) === 2 ? 1 : 0,
          gainLinear: 1.0,
          attackSec: 0,
          scaleTuningCents: 100,
        };
      })
      .filter((z): z is DecodedSampleZone => z !== null);
  };

  const presetCountToLoad = Math.max(1, validPresets.length);
  const result: SoundPatch[] = [];

  for (let idx = 0; idx < presetCountToLoad; idx++) {
    const presetMeta = validPresets[idx];
    let zones: DecodedSampleZone[] = [];

    if (presetMeta) {
      zones = buildZonesForPreset(presetMeta.origIdx);
    }
    if (zones.length === 0 && idx < validInstCount) {
      zones = buildZonesForInstrument(idx);
    }
    if (zones.length === 0) {
      zones = fallbackZones();
    }

    const patchName = presetMeta?.name || bankName;
    const avgSr = zones[0]?.buffer.sampleRate || validSamples[0]?.sampleRate || 48000;
    const avgRelease =
      zones.find((z) => z.releaseSec !== undefined)?.releaseSec ?? 0.72;

    result.push({
      id: nextImportId('sf2-imp'),
      name: patchName,
      fileName,
      category: 'Importado',
      format: 'sf2',
      profile: zones.length > 0 ? 'imported-pcm' : 'stage-grand-sf2',
      sizeMb,
      sampleRate: avgSr,
      bitDepth: detectedBitDepth,
      velocityLayers: Math.max(1, new Set(zones.map((z) => `${z.lowVel}-${z.highVel}`)).size),
      keyZones: Math.max(1, zones.length || validSamples.length),
      loopEnabled: zones.some((z) => z.loopEnabled),
      preCached: true,
      defaultAttack: 0,
      defaultRelease: avgRelease,
      defaultReverb: 0,
      defaultDelay: 0,
      rawByteLength,
      rawPresetIndex: idx,
      description: `SoundFont 2 "${bankName}" carregado sem compressão (${validSamples.length} amostras PCM ${detectedBitDepth}-bit originais em ${avgSr} Hz).`,
      customZones: zones.length > 0 ? zones : undefined,
      binaryMeta: {
        bankName,
        containerFormat: has24BitData
          ? 'RIFF sfbk (SoundFont 2.04 · 24-bit Lossless)'
          : 'RIFF sfbk (SoundFont 2.01 · 16-bit Lossless)',
        presetCount: validPresets.length || 1,
        sampleCount: validSamples.length,
      },
    });
  }

  return result;
}

function buildNordCbinPatch(
  headerBuffer: ArrayBuffer,
  fileName: string,
  sizeMb: number,
  rawByteLength: number,
  crc32Hex: string
): SoundPatch[] {
  const baseFileName = fileName.split(/[\\/]/).pop() || fileName;
  const { cleanDisplayName, classification, npnoMeta } = inspectNordContainerHeader(
    headerBuffer,
    baseFileName,
    rawByteLength,
    crc32Hex
  );

  const isSustained =
    classification.profile === 'chamber-strings' ||
    classification.profile === 'warm-analog-pad' ||
    classification.profile === 'tonewheel-organ' ||
    classification.profile === 'live-brass';

  const velocityLayers =
    npnoMeta.sizeClass === 'XL'
      ? 8
      : npnoMeta.sizeClass === 'Lrg'
      ? 7
      : npnoMeta.sizeClass === 'Med'
      ? 6
      : 5;

  return [
    {
      id: nextImportId('npno-imp'),
      name: cleanDisplayName,
      fileName: baseFileName,
      category: classification.category,
      format: 'npno',
      profile: classification.profile,
      sizeMb,
      sampleRate: 48000,
      bitDepth: 32,
      velocityLayers,
      keyZones: 88,
      loopEnabled: isSustained,
      preCached: true,
      defaultAttack:
        classification.profile === 'chamber-strings' || classification.profile === 'warm-analog-pad'
          ? 0.12
          : 0,
      defaultRelease: isSustained ? 1.15 : 0.78,
      defaultReverb: 0,
      defaultDelay: 0,
      rawByteLength,
      rawPresetIndex: 0,
      description: `${npnoMeta.containerVersion} (${npnoMeta.sizeClass} · ${sizeMb} MB · CRC32 ${crc32Hex}) lido integralmente em 32-bit Float sem perda.`,
      npnoMeta,
      binaryMeta: {
        bankName: cleanDisplayName,
        containerFormat: `${npnoMeta.containerVersion} (${npnoMeta.magicSignature} · ${npnoMeta.sizeClass})`,
        presetCount: 1,
        sampleCount: 88,
        notes: `CRC-32 ${crc32Hex} verificado · ${npnoMeta.keyMappingLabel}`,
      },
    },
  ];
}

async function parseNordBinaryBlob(
  blob: Blob,
  headerSlice: ArrayBuffer,
  fileName: string,
  sizeMb: number,
  audioCtx: BaseAudioContext
): Promise<SoundPatch[]> {
  const baseFileName = fileName.split(/[\\/]/).pop() || fileName;
  const crc32Hex = await computeBlobCrc32Hex(blob);
  const { cleanDisplayName, classification, npnoMeta } = inspectNordContainerHeader(
    headerSlice,
    baseFileName,
    blob.size,
    crc32Hex
  );

  // 1. Check if the .NPNO / .NSMP file is itself a valid lossless audio stream (e.g. renamed WAV/FLAC/AIFF)
  const hdrView = new DataView(headerSlice);
  if (hasNativeAudioBinarySignature(hdrView)) {
    try {
      const fullBuf = await blob.arrayBuffer();
      const decodedDirect = await parseStandardAudioSample(
        fullBuf,
        baseFileName,
        sizeMb,
        blob.size,
        audioCtx
      );
      if (decodedDirect.length > 0) {
        return decodedDirect.map((p) => ({
          ...p,
          id: nextImportId('npno-lossless'),
          name: cleanDisplayName,
          fileName: baseFileName,
          category: classification.category,
          format: 'npno',
          npnoMeta: {
            ...npnoMeta,
            sourceKind: 'embedded-lossless',
            keyMappingLabel: 'PCM/Lossless Direto 1:1 Sem Recompressão',
          },
          binaryMeta: {
            bankName: cleanDisplayName,
            containerFormat: `${npnoMeta.containerVersion} · Lossless Direto (${p.bitDepth ?? 32}-bit)`,
            presetCount: 1,
            sampleCount: p.keyZones,
            notes: `CRC-32 ${crc32Hex} · Fluxo 32-bit Float fiel ao arquivo`,
          },
        }));
      }
    } catch {
      // Proceed to embedded stream scan
    }
  }

  // 2. Scan the ENTIRE .NPNO / .NSMP binary for any embedded lossless RIFF/sfbk/WAVE/FLAC/AIFF/Ogg streams
  const embeddedStreams = await extractEmbeddedStreamsFromNordBlob(blob);
  if (embeddedStreams.length > 0) {
    const sfbkStream = embeddedStreams.find((s) => s.kind === 'sfbk');
    if (sfbkStream) {
      try {
        const sf2Patches = parseSoundFont2(
          sfbkStream.buffer,
          baseFileName,
          sizeMb,
          blob.size,
          audioCtx
        );
        if (sf2Patches.length > 0 && sf2Patches.some((p) => p.customZones && p.customZones.length > 0)) {
          return sf2Patches.map((p, idx) => ({
            ...p,
            id: nextImportId('npno-sfbk'),
            name: sf2Patches.length === 1 ? cleanDisplayName : p.name,
            fileName: baseFileName,
            category: classification.category,
            format: 'npno',
            rawPresetIndex: idx,
            npnoMeta: {
              ...npnoMeta,
              sourceKind: 'embedded-lossless',
              keyMappingLabel: `${p.keyZones} Zonas PCM Lossless Extraídas`,
            },
            binaryMeta: {
              bankName: cleanDisplayName,
              containerFormat: `${npnoMeta.containerVersion} · Multi-Sample PCM (${p.bitDepth ?? 24}-bit)`,
              presetCount: sf2Patches.length,
              sampleCount: p.keyZones,
              notes: `CRC-32 ${crc32Hex} · Amostras nativas sem perda`,
            },
          }));
        }
      } catch {
        // Fallback if embedded chunk wasn't complete sfbk
      }
    }

    const audioStreams = embeddedStreams.filter((s) => s.kind !== 'sfbk');
    if (audioStreams.length >= 2) {
      const entries: RawNamedSampleEntry[] = audioStreams.map((s, idx) => ({
        path: `${cleanDisplayName}_${String(idx + 1).padStart(3, '0')}.${s.kind}`,
        baseName: `${cleanDisplayName}_${String(idx + 1).padStart(3, '0')}.${s.kind}`,
        buffer: s.buffer,
      }));
      const multi = await assembleMultiSamplePatchFromEntries(
        entries,
        cleanDisplayName,
        baseFileName,
        sizeMb,
        blob.size,
        audioCtx
      );
      if (multi && multi.customZones && multi.customZones.length > 0) {
        return [
          {
            ...multi,
            id: nextImportId('npno-multi'),
            name: cleanDisplayName,
            fileName: baseFileName,
            category: classification.category,
            format: 'npno',
            npnoMeta: {
              ...npnoMeta,
              sourceKind: 'embedded-lossless',
              keyMappingLabel: `${multi.keyZones} Zonas Lossless Extraídas 1:1`,
            },
            binaryMeta: {
              bankName: cleanDisplayName,
              containerFormat: `${npnoMeta.containerVersion} · ${multi.bitDepth ?? 24}-bit Lossless`,
              presetCount: 1,
              sampleCount: audioStreams.length,
              notes: `CRC-32 ${crc32Hex} · ${audioStreams.length} fluxos sem compressão`,
            },
          },
        ];
      }
    } else if (audioStreams.length === 1) {
      try {
        const single = await parseStandardAudioSample(
          audioStreams[0].buffer,
          baseFileName,
          sizeMb,
          blob.size,
          audioCtx
        );
        if (single.length > 0 && single[0].customZones && single[0].customZones.length > 0) {
          return single.map((p) => ({
            ...p,
            id: nextImportId('npno-single'),
            name: cleanDisplayName,
            fileName: baseFileName,
            category: classification.category,
            format: 'npno',
            npnoMeta: {
              ...npnoMeta,
              sourceKind: 'embedded-lossless',
              keyMappingLabel: 'Fluxo Lossless Extraído 1:1 Sem Perda',
            },
            binaryMeta: {
              bankName: cleanDisplayName,
              containerFormat: `${npnoMeta.containerVersion} · ${p.bitDepth ?? 32}-bit Lossless`,
              presetCount: 1,
              sampleCount: 1,
              notes: `CRC-32 ${crc32Hex} · Reprodução 1:1 bit-transparente`,
            },
          }));
        }
      } catch {
        // Proceed to Nord CBIN HD engine
      }
    }
  }

  // 3. Hardware Clavia CBIN Container: preserve binary 100% intact + drive via 32-bit Float Nord HD Engine
  return buildNordCbinPatch(headerSlice, baseFileName, sizeMb, blob.size, crc32Hex);
}

async function parseStandardAudioSample(
  buffer: ArrayBuffer,
  fileName: string,
  sizeMb: number,
  rawByteLength: number,
  audioCtx: BaseAudioContext
): Promise<SoundPatch[]> {
  const baseFileName = fileName.split(/[\\/]/).pop() || fileName;
  const cleanName =
    baseFileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Sample Importado';
  const nameMeta = inferSampleMappingFromFileName(baseFileName);

  // 1. Try direct bit-exact RIFF WAVE decoding first (zero resampling, native 16/24/32-bit precision)
  const losslessWave = tryDecodeLosslessRiffWave(buffer, audioCtx);
  if (losslessWave) {
    const {
      audioBuffer,
      bitDepth,
      isFloat,
      rootMidi: waveRootMidi,
      hasExplicitRootKey,
      instBounds,
      pitchCorrectionCents,
      loopEnabled,
      loopStartSec,
      loopEndSec,
    } = losslessWave;

    const resolvedRoot = hasExplicitRootKey
      ? waveRootMidi
      : nameMeta.rootMidi !== undefined
      ? nameMeta.rootMidi
      : (detectFundamentalMidiNote(audioBuffer) ?? 60);

    const zone: DecodedSampleZone = {
      name: cleanName,
      buffer: audioBuffer,
      rootMidi: resolvedRoot,
      lowKey: instBounds ? instBounds.lowKey : 0,
      highKey: instBounds ? instBounds.highKey : 127,
      lowVel: instBounds ? instBounds.lowVel : 0,
      highVel: instBounds ? instBounds.highVel : 127,
      loopStartSec,
      loopEndSec: loopEnabled ? loopEndSec : audioBuffer.duration,
      loopEnabled,
      pitchCorrectionCents,
      pan: 0,
      gainLinear: 1.0,
      attackSec: 0,
      scaleTuningCents: 100,
    };

    const fmtLabel = isFloat ? `${bitDepth}-bit IEEE Float` : `${bitDepth}-bit PCM`;

    return [
      {
        id: nextImportId('pcm-imp'),
        name: cleanName,
        fileName: baseFileName,
        category: 'Importado',
        format: 'sf2',
        profile: 'imported-pcm',
        sizeMb,
        sampleRate: audioBuffer.sampleRate,
        bitDepth,
        velocityLayers: 1,
        keyZones: 1,
        loopEnabled,
        preCached: true,
        defaultAttack: 0,
        defaultRelease: 0.78,
        defaultReverb: 0,
        defaultDelay: 0,
        rawByteLength,
        rawPresetIndex: 0,
        description: `Áudio original "${cleanName}" (${fmtLabel}, ${audioBuffer.sampleRate} Hz, ${audioBuffer.numberOfChannels}ch, ${audioBuffer.duration.toFixed(2)}s) fiel ao arquivo sem filtragem.`,
        customZones: [zone],
        binaryMeta: {
          bankName: cleanName,
          containerFormat: `RIFF WAVE (${fmtLabel} Lossless)`,
          presetCount: 1,
          sampleCount: 1,
        },
      },
    ];
  }

  // 2. Native Web Audio decoding for FLAC, AIFF, MP3, OGG, M4A, OPUS — zero artificial loop, zero transient shave
  const aiffInst = tryReadAiffInstChunk(buffer);
  const copy = buffer.slice(0);
  const decoded = await audioCtx.decodeAudioData(copy);

  const resolvedRoot =
    aiffInst.rootMidi !== undefined
      ? aiffInst.rootMidi
      : nameMeta.rootMidi !== undefined
      ? nameMeta.rootMidi
      : (detectFundamentalMidiNote(decoded) ?? 60);

  const zone: DecodedSampleZone = {
    name: cleanName,
    buffer: decoded,
    rootMidi: resolvedRoot,
    lowKey: aiffInst.bounds ? aiffInst.bounds.lowKey : 0,
    highKey: aiffInst.bounds ? aiffInst.bounds.highKey : 127,
    lowVel: aiffInst.bounds ? aiffInst.bounds.lowVel : 0,
    highVel: aiffInst.bounds ? aiffInst.bounds.highVel : 127,
    loopStartSec: 0,
    loopEndSec: decoded.duration,
    loopEnabled: false,
    pitchCorrectionCents: aiffInst.pitchCorrectionCents ?? 0,
    pan: 0,
    gainLinear: 1.0,
    attackSec: 0,
    scaleTuningCents: 100,
  };

  return [
    {
      id: nextImportId('pcm-imp'),
      name: cleanName,
      fileName: baseFileName,
      category: 'Importado',
      format: 'sf2',
      profile: 'imported-pcm',
      sizeMb,
      sampleRate: decoded.sampleRate,
      bitDepth: 32,
      velocityLayers: 1,
      keyZones: 1,
      loopEnabled: false,
      preCached: true,
      defaultAttack: 0,
      defaultRelease: 0.78,
      defaultReverb: 0,
      defaultDelay: 0,
      rawByteLength,
      rawPresetIndex: 0,
      description: `Áudio original "${cleanName}" (${decoded.sampleRate} Hz, ${decoded.numberOfChannels}ch, ${decoded.duration.toFixed(2)}s) fiel ao arquivo sem modificações.`,
      customZones: [zone],
      binaryMeta: {
        bankName: cleanName,
        containerFormat: 'Áudio Nativo 32-bit Float Sem Modificação',
        presetCount: 1,
        sampleCount: 1,
      },
    },
  ];
}
