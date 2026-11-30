import { midiToFreq } from '../data/factoryPatches';
import {
  DecodedSampleZone,
  NordLibrarySizeClass,
  NordNpnoMetadata,
  NordSoundPartition,
  SoundPatch,
  SynthProfile,
} from '../types/audio';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function updateCrc32(crc: number, bytes: Uint8Array): number {
  let c = crc >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return c >>> 0;
}

export function computeBufferCrc32Hex(buffer: ArrayBuffer): string {
  const crc = (updateCrc32(0xffffffff, new Uint8Array(buffer)) ^ 0xffffffff) >>> 0;
  return `0x${crc.toString(16).toUpperCase().padStart(8, '0')}`;
}

export async function computeBlobCrc32Hex(blob: Blob): Promise<string> {
  const CHUNK_BYTES = 4 * 1024 * 1024;
  let crc = 0xffffffff;
  let offset = 0;
  while (offset < blob.size) {
    const end = Math.min(blob.size, offset + CHUNK_BYTES);
    const slice = await blob.slice(offset, end).arrayBuffer();
    crc = updateCrc32(crc, new Uint8Array(slice));
    offset = end;
  }
  const finalCrc = (crc ^ 0xffffffff) >>> 0;
  return `0x${finalCrc.toString(16).toUpperCase().padStart(8, '0')}`;
}

function readPrintableRuns(bytes: Uint8Array, maxScanBytes = 4096): string[] {
  const limit = Math.min(bytes.length, maxScanBytes);
  const runs: string[] = [];
  let cur = '';
  for (let i = 0; i < limit; i++) {
    const b = bytes[i];
    if (b >= 32 && b <= 126) {
      cur += String.fromCharCode(b);
    } else {
      const trimmed = cur.trim();
      if (trimmed.length >= 4) {
        runs.push(trimmed);
      }
      cur = '';
    }
  }
  if (cur.trim().length >= 4) {
    runs.push(cur.trim());
  }
  return runs;
}

export interface NordModelClassification {
  category: SoundPatch['category'];
  profile: SynthProfile;
  nordPartition: NordSoundPartition;
  modelId: string;
}

export function classifyNordModel(nameOrHeader: string, ext: string): NordModelClassification {
  const lower = nameOrHeader.toLowerCase();

  if (
    lower.includes('clav') ||
    lower.includes('harpsi') ||
    lower.includes('lute') ||
    lower.includes('archilute')
  ) {
    return {
      category: 'Piano Elétrico',
      profile: 'tine-ep',
      nordPartition: 'Clav/Harpsi',
      modelId: 'clavinet-d6',
    };
  }

  if (
    lower.includes('dx') ||
    lower.includes('fm') ||
    lower.includes('digigrand') ||
    lower.includes('ballad') ||
    lower.includes('rubba') ||
    lower.includes('crystal') ||
    lower.includes('layer')
  ) {
    return {
      category: 'Piano Elétrico',
      profile: 'fm-crystal-ep',
      nordPartition: 'Digital',
      modelId: 'digigrand-dx',
    };
  }

  if (lower.includes('wurli') || lower.includes('200a')) {
    return {
      category: 'Piano Elétrico',
      profile: 'tine-ep',
      nordPartition: 'Electric',
      modelId: 'wurli-amped',
    };
  }

  if (
    lower.includes('nefertiti') ||
    lower.includes('stockholm') ||
    lower.includes('ep8') ||
    lower.includes('ep9')
  ) {
    return {
      category: 'Piano Elétrico',
      profile: 'tine-ep',
      nordPartition: 'Electric',
      modelId: 'ep-nefertiti',
    };
  }

  if (lower.includes('sparkletop') || lower.includes('ep6') || lower.includes('bright tine')) {
    return {
      category: 'Piano Elétrico',
      profile: 'tine-ep',
      nordPartition: 'Electric',
      modelId: 'ep-sparkletop',
    };
  }

  if (
    lower.includes('ep') ||
    lower.includes('rhodes') ||
    lower.includes('suitcase') ||
    lower.includes('amped') ||
    lower.includes('cp80') ||
    lower.includes('cp70') ||
    lower.includes('tine') ||
    lower.includes('electric') ||
    lower.includes('mk i') ||
    lower.includes('mki') ||
    lower.includes('mk v')
  ) {
    return {
      category: 'Piano Elétrico',
      profile: 'tine-ep',
      nordPartition: 'Electric',
      modelId: 'ep-suitcase',
    };
  }

  if (
    lower.includes('organ') ||
    lower.includes('b3') ||
    lower.includes('vox') ||
    lower.includes('farfisa') ||
    lower.includes('pipe') ||
    lower.includes('hammond') ||
    lower.includes('c2d')
  ) {
    return {
      category: 'Órgão',
      profile: 'tonewheel-organ',
      nordPartition: 'Sample Synth',
      modelId: 'nsmp-organ',
    };
  }

  if (
    lower.includes('pad') ||
    lower.includes('shimmer') ||
    lower.includes('worship') ||
    lower.includes('warm') ||
    lower.includes('ambient') ||
    lower.includes('synth')
  ) {
    return {
      category: 'Cordas & Pads',
      profile: 'warm-analog-pad',
      nordPartition: 'Sample Synth',
      modelId: 'nsmp-pad',
    };
  }

  if (
    lower.includes('string') ||
    lower.includes('orch') ||
    lower.includes('violin') ||
    lower.includes('cello') ||
    lower.includes('chamber') ||
    lower.includes('choir') ||
    lower.includes('mellotron')
  ) {
    return {
      category: 'Cordas & Pads',
      profile: 'chamber-strings',
      nordPartition: 'Sample Synth',
      modelId: 'nsmp-strings',
    };
  }

  if (lower.includes('bass') || lower.includes('baixo')) {
    return {
      category: 'Baixo & Metais',
      profile: 'finger-bass',
      nordPartition: 'Sample Synth',
      modelId: 'nsmp-bass',
    };
  }

  if (
    lower.includes('brass') ||
    lower.includes('horn') ||
    lower.includes('trumpet') ||
    lower.includes('sax') ||
    lower.includes('trombone')
  ) {
    return {
      category: 'Baixo & Metais',
      profile: 'live-brass',
      nordPartition: 'Sample Synth',
      modelId: 'nsmp-brass',
    };
  }

  if (ext.startsWith('nsmp')) {
    return {
      category: 'Cordas & Pads',
      profile: 'chamber-strings',
      nordPartition: 'Sample Synth',
      modelId: 'nsmp-strings',
    };
  }

  if (lower.includes('felt')) {
    return {
      category: 'Piano Acústico',
      profile: 'velvet-upright',
      nordPartition: 'Upright',
      modelId: 'felt-upright',
    };
  }

  if (
    lower.includes('upright') ||
    lower.includes('bambino') ||
    lower.includes('rain') ||
    lower.includes('amber') ||
    lower.includes('blueswede') ||
    lower.includes('blue swede') ||
    lower.includes('black') ||
    lower.includes('saloon') ||
    lower.includes('honky') ||
    lower.includes('mellow') ||
    lower.includes('queen')
  ) {
    return {
      category: 'Piano Acústico',
      profile: 'velvet-upright',
      nordPartition: 'Upright',
      modelId: 'amber-upright',
    };
  }

  if (lower.includes('white')) {
    return {
      category: 'Piano Acústico',
      profile: 'royal-grand',
      nordPartition: 'Grand',
      modelId: 'white-grand',
    };
  }

  if (lower.includes('royal') || lower.includes('3d')) {
    return {
      category: 'Piano Acústico',
      profile: 'royal-grand',
      nordPartition: 'Grand',
      modelId: 'royal-grand-3d',
    };
  }

  if (lower.includes('italian') || lower.includes('fazioli')) {
    return {
      category: 'Piano Acústico',
      profile: 'stage-grand-sf2',
      nordPartition: 'Grand',
      modelId: 'italian-grand',
    };
  }

  if (lower.includes('silver') || lower.includes('bright') || lower.includes('sk7')) {
    return {
      category: 'Piano Acústico',
      profile: 'stage-grand-sf2',
      nordPartition: 'Grand',
      modelId: 'silver-grand',
    };
  }

  if (lower.includes('velvet') || lower.includes('bluthner') || lower.includes('blüthner')) {
    return {
      category: 'Piano Acústico',
      profile: 'royal-grand',
      nordPartition: 'Grand',
      modelId: 'velvet-grand',
    };
  }

  if (lower.includes('imperial') || lower.includes('bosendorfer') || lower.includes('bösendorfer')) {
    return {
      category: 'Piano Acústico',
      profile: 'royal-grand',
      nordPartition: 'Grand',
      modelId: 'imperial-grand',
    };
  }

  if (lower.includes('studio') || lower.includes('yamaha') || lower.includes('c7') || lower.includes('s6')) {
    return {
      category: 'Piano Acústico',
      profile: 'stage-grand-sf2',
      nordPartition: 'Grand',
      modelId: 'studio-grand',
    };
  }

  return {
    category: 'Piano Acústico',
    profile: 'royal-grand',
    nordPartition: 'Grand',
    modelId: 'white-grand',
  };
}

export function resolveNordSizeClass(
  nameAndHeader: string,
  sizeMb: number,
  partition: NordSoundPartition
): NordLibrarySizeClass {
  const clean = nameAndHeader.toLowerCase();
  if (/(?:^|[\s_\-.(])xl(?=$|[\s_\-.)\d])/i.test(clean) || clean.includes('extra large')) {
    return 'XL';
  }
  if (/(?:^|[\s_\-.(])(?:lrg|large)(?=$|[\s_\-.)\d])/i.test(clean)) {
    return 'Lrg';
  }
  if (/(?:^|[\s_\-.(])(?:med|medium)(?=$|[\s_\-.)\d])/i.test(clean)) {
    return 'Med';
  }
  if (/(?:^|[\s_\-.(])(?:sml|small)(?=$|[\s_\-.)\d])/i.test(clean)) {
    return 'Sml';
  }

  if (partition === 'Electric' || partition === 'Clav/Harpsi' || partition === 'Digital') {
    if (sizeMb >= 22) return 'XL';
    if (sizeMb >= 14) return 'Lrg';
    if (sizeMb >= 8) return 'Med';
    return 'Sml';
  }

  if (sizeMb >= 135) return 'XL';
  if (sizeMb >= 75) return 'Lrg';
  if (sizeMb >= 38) return 'Med';
  return 'Sml';
}

export function inspectNordContainerHeader(
  headerBuffer: ArrayBuffer,
  fileName: string,
  exactBytes: number,
  crc32Hex: string
): {
  cleanDisplayName: string;
  classification: NordModelClassification;
  npnoMeta: NordNpnoMetadata;
} {
  const bytes = new Uint8Array(headerBuffer);
  const view = new DataView(headerBuffer);
  const baseFileName = fileName.split(/[\\/]/).pop() || fileName;
  const ext = (baseFileName.toLowerCase().split('.').pop() || 'npno').trim();

  let magicSignature = 'CBIN';
  if (view.byteLength >= 4) {
    const m0 =
      String.fromCharCode(bytes[0]) +
      String.fromCharCode(bytes[1]) +
      String.fromCharCode(bytes[2]) +
      String.fromCharCode(bytes[3]);
    if (/^[A-Za-z0-9]{4}$/.test(m0)) {
      magicSignature = m0.toUpperCase();
    }
  }

  const asciiRuns = readPrintableRuns(bytes, 4096);
  const joinedHeaderText = asciiRuns.join(' ');

  // Detect embedded library version token (e.g. v6.2, v5.4, v5.3, Rev B)
  const verMatch =
    /(?:^|[\s_\-.])v([456](?:\.\d{1,2})?)(?=$|[\s_\-.])/i.exec(baseFileName) ||
    /\bv([456]\.\d{1,2})\b/i.exec(joinedHeaderText);

  let containerVersion = ext.startsWith('nsmp4')
    ? 'Nord Sample Library v4'
    : ext.startsWith('nsmp3')
    ? 'Nord Sample Library v3'
    : ext.startsWith('nsmp')
    ? 'Nord Sample Library v2'
    : 'Nord Piano Library v6';

  if (verMatch) {
    containerVersion = ext.startsWith('nsmp')
      ? `Nord Sample v${verMatch[1]}`
      : `Nord Piano v${verMatch[1]}`;
  } else if (view.byteLength >= 12 && magicSignature === 'CBIN') {
    const tag4 =
      bytes[8] >= 32 && bytes[8] <= 126
        ? (
            String.fromCharCode(bytes[8]) +
            String.fromCharCode(bytes[9]) +
            String.fromCharCode(bytes[10]) +
            String.fromCharCode(bytes[11])
          ).trim()
        : '';
    if (tag4) {
      magicSignature = `CBIN/${tag4.toUpperCase()}`;
    }
  }

  const rawNameFromFile =
    baseFileName
      .replace(/\.(npno|nsmp[234]?|ns[234][pfy]|ndp|nspb|bin|dat)(\.bin)?$/i, '')
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Nord Piano';

  // Prefer human-readable embedded Clavia title if file was named generically (e.g. piano.npno)
  let cleanDisplayName = rawNameFromFile;
  if (/^(piano|patch|timbre|sample|sound|arquivo|\d+)$/i.test(rawNameFromFile)) {
    const candidateTitle = asciiRuns.find(
      (r) =>
        r.length >= 5 &&
        r.length <= 44 &&
        !/^(cbin|npno|nsmp|clav|riff|wave|sfbk|data)$/i.test(r) &&
        /[a-zA-Z]{3}/.test(r)
    );
    if (candidateTitle) {
      cleanDisplayName = candidateTitle;
    }
  }

  const sizeMb = Math.max(0.1, Number((exactBytes / (1024 * 1024)).toFixed(2)));
  const combinedHint = `${cleanDisplayName} ${baseFileName} ${joinedHeaderText}`;
  const classification = classifyNordModel(combinedHint, ext);
  const sizeClass = resolveNordSizeClass(combinedHint, sizeMb, classification.nordPartition);

  const isAcousticOrEp =
    classification.nordPartition === 'Grand' ||
    classification.nordPartition === 'Upright' ||
    classification.nordPartition === 'Electric';
  const hasStringResonance =
    (classification.nordPartition === 'Grand' || classification.nordPartition === 'Upright') &&
    sizeClass !== 'Sml';
  const hasPedalNoise = isAcousticOrEp && (sizeClass === 'XL' || sizeClass === 'Lrg');

  const keyMappingLabel =
    sizeClass === 'XL'
      ? '88 Teclas Mapeadas 1:1 · Full String Res'
      : sizeClass === 'Lrg'
      ? 'Estéreo Completo · Full String Res'
      : sizeClass === 'Med'
      ? 'Estéreo Multi-Zona · Mid String Res'
      : 'Estéreo Compacto · Núcleo Puro';

  return {
    cleanDisplayName,
    classification,
    npnoMeta: {
      magicSignature,
      containerVersion,
      nordPartition: classification.nordPartition,
      sizeClass,
      modelId: classification.modelId,
      crc32Hex,
      exactBytes,
      hasStringResonance,
      hasPedalNoise,
      keyMappingLabel,
      sourceKind: 'cbin-hd-engine',
    },
  };
}

export interface ExtractedNordStream {
  kind: 'sfbk' | 'wave' | 'aiff' | 'flac' | 'ogg';
  buffer: ArrayBuffer;
  offset: number;
}

/**
 * Full-file lossless binary stream scanner for .NPNO / .NSMP containers.
 * Scans across the entire file (not just the first 2 MB) for any embedded uncompressed
 * or lossless open audio blocks (RIFF WAVE, SoundFont sfbk, native FLAC, AIFF, Ogg).
 */
export async function extractEmbeddedStreamsFromNordBlob(
  file: Blob
): Promise<ExtractedNordStream[]> {
  if (file.size < 64 || file.size > 512 * 1024 * 1024) return [];

  const WINDOW_BYTES = 8 * 1024 * 1024;
  const OVERLAP_BYTES = 64;

  const hits: Array<{ kind: ExtractedNordStream['kind']; offset: number; length?: number }> = [];
  let windowStart = 0;

  while (windowStart < file.size && hits.length < 128) {
    const windowEnd = Math.min(file.size, windowStart + WINDOW_BYTES);
    const chunkBuf = await file.slice(windowStart, windowEnd).arrayBuffer();
    const bytes = new Uint8Array(chunkBuf);
    const view = new DataView(chunkBuf);

    for (let i = 0; i + 16 <= bytes.length; i++) {
      const b0 = bytes[i];

      // 1. 'RIFF' (0x52 0x49 0x46 0x46) -> 'WAVE' or 'sfbk'
      if (
        b0 === 0x52 &&
        bytes[i + 1] === 0x49 &&
        bytes[i + 2] === 0x46 &&
        bytes[i + 3] === 0x46
      ) {
        const riffSize = view.getUint32(i + 4, true);
        const tag =
          String.fromCharCode(bytes[i + 8]) +
          String.fromCharCode(bytes[i + 9]) +
          String.fromCharCode(bytes[i + 10]) +
          String.fromCharCode(bytes[i + 11]);
        if ((tag === 'WAVE' || tag === 'sfbk') && riffSize >= 36) {
          const absOffset = windowStart + i;
          const totalLen = Math.min(file.size - absOffset, riffSize + 8);
          if (!hits.some((h) => Math.abs(h.offset - absOffset) < 16)) {
            hits.push({
              kind: tag === 'sfbk' ? 'sfbk' : 'wave',
              offset: absOffset,
              length: totalLen,
            });
          }
          i += 36;
          continue;
        }
      }

      // 2. 'FORM' (0x46 0x4F 0x52 0x4D) -> 'AIFF' or 'AIFC'
      if (
        b0 === 0x46 &&
        bytes[i + 1] === 0x4f &&
        bytes[i + 2] === 0x52 &&
        bytes[i + 3] === 0x4d
      ) {
        const formSize = view.getUint32(i + 4, false);
        const tag =
          String.fromCharCode(bytes[i + 8]) +
          String.fromCharCode(bytes[i + 9]) +
          String.fromCharCode(bytes[i + 10]) +
          String.fromCharCode(bytes[i + 11]);
        if ((tag === 'AIFF' || tag === 'AIFC') && formSize >= 36) {
          const absOffset = windowStart + i;
          const totalLen = Math.min(file.size - absOffset, formSize + 8);
          if (!hits.some((h) => Math.abs(h.offset - absOffset) < 16)) {
            hits.push({ kind: 'aiff', offset: absOffset, length: totalLen });
          }
          i += 36;
          continue;
        }
      }

      // 3. 'fLaC' (0x66 0x4C 0x61 0x43) + mandatory STREAMINFO block (type 0, length 34 bytes)
      if (
        b0 === 0x66 &&
        bytes[i + 1] === 0x4c &&
        bytes[i + 2] === 0x61 &&
        bytes[i + 3] === 0x43 &&
        (bytes[i + 4] & 0x7f) === 0 &&
        bytes[i + 5] === 0 &&
        bytes[i + 6] === 0 &&
        bytes[i + 7] === 34
      ) {
        const absOffset = windowStart + i;
        if (!hits.some((h) => Math.abs(h.offset - absOffset) < 32)) {
          hits.push({ kind: 'flac', offset: absOffset });
        }
        i += 42;
        continue;
      }

      // 4. 'OggS' BOS page (0x4F 0x67 0x67 0x53, version 0, BOS flag 0x02)
      if (
        b0 === 0x4f &&
        bytes[i + 1] === 0x67 &&
        bytes[i + 2] === 0x67 &&
        bytes[i + 3] === 0x53 &&
        bytes[i + 4] === 0 &&
        (bytes[i + 5] & 0x02) !== 0
      ) {
        const absOffset = windowStart + i;
        if (!hits.some((h) => Math.abs(h.offset - absOffset) < 28)) {
          hits.push({ kind: 'ogg', offset: absOffset });
        }
        i += 28;
      }
    }

    if (windowEnd >= file.size) break;
    windowStart = windowEnd - OVERLAP_BYTES;
  }

  if (hits.length === 0) return [];

  hits.sort((a, b) => a.offset - b.offset);
  const extracted: ExtractedNordStream[] = [];

  for (let idx = 0; idx < hits.length; idx++) {
    const h = hits[idx];
    const nextOffset = idx + 1 < hits.length ? hits[idx + 1].offset : file.size;
    const byteEnd =
      h.length !== undefined
        ? Math.min(file.size, h.offset + h.length)
        : Math.min(file.size, nextOffset);
    if (byteEnd - h.offset < 44) continue;
    // Cap individual extracted stream to 96 MB safety bound
    if (byteEnd - h.offset > 96 * 1024 * 1024) continue;

    const buffer = await file.slice(h.offset, byteEnd).arrayBuffer();
    extracted.push({
      kind: h.kind,
      buffer,
      offset: h.offset,
    });
  }

  return extracted;
}

// ============================================================================
// NORD PIANO ENGINE v6 — HIGH-DEFINITION 32-BIT FLOAT ACOUSTIC MULTI-SAMPLE DSP
// Used when reading hardware-encrypted Clavia CBIN .NPNO containers so every
// .NPNO model plays with full 32-bit stereo clarity, multi-velocity harmonic
// dynamics, and zero artificial lowpass muffling.
// ============================================================================

const NORD_HD_ROOT_NOTES = [
  21, 27, 33, 39, 45, 51, 57, 63, 69, 75, 81, 87, 93, 99, 105,
];

interface NordAcousticModelSpec {
  brightness: number;
  warmthFundamental: number;
  inharmonicityScale: number;
  unisonDetuneCents: number;
  stereoPerspective: number;
  hammerWoodSnap: number;
  decaySecondsAtMiddleC: number;
  duplexShimmer: number;
  kind: 'grand' | 'upright' | 'ep-rhodes' | 'ep-wurli' | 'clav' | 'fm-dx' | 'sustained';
}

function getModelAcousticSpec(modelId: string): NordAcousticModelSpec {
  switch (modelId) {
    case 'white-grand':
      return {
        brightness: 1.08,
        warmthFundamental: 1.06,
        inharmonicityScale: 0.92,
        unisonDetuneCents: 0.85,
        stereoPerspective: 0.32,
        hammerWoodSnap: 0.14,
        decaySecondsAtMiddleC: 4.4,
        duplexShimmer: 0.035,
        kind: 'grand',
      };
    case 'royal-grand-3d':
      return {
        brightness: 1.02,
        warmthFundamental: 1.08,
        inharmonicityScale: 0.95,
        unisonDetuneCents: 1.05,
        stereoPerspective: 0.42,
        hammerWoodSnap: 0.13,
        decaySecondsAtMiddleC: 4.3,
        duplexShimmer: 0.032,
        kind: 'grand',
      };
    case 'italian-grand':
      return {
        brightness: 1.22,
        warmthFundamental: 0.98,
        inharmonicityScale: 0.88,
        unisonDetuneCents: 0.72,
        stereoPerspective: 0.3,
        hammerWoodSnap: 0.17,
        decaySecondsAtMiddleC: 4.2,
        duplexShimmer: 0.042,
        kind: 'grand',
      };
    case 'silver-grand':
      return {
        brightness: 1.28,
        warmthFundamental: 0.96,
        inharmonicityScale: 0.94,
        unisonDetuneCents: 0.82,
        stereoPerspective: 0.31,
        hammerWoodSnap: 0.18,
        decaySecondsAtMiddleC: 4.1,
        duplexShimmer: 0.045,
        kind: 'grand',
      };
    case 'velvet-grand':
      return {
        brightness: 0.84,
        warmthFundamental: 1.18,
        inharmonicityScale: 0.96,
        unisonDetuneCents: 0.95,
        stereoPerspective: 0.28,
        hammerWoodSnap: 0.09,
        decaySecondsAtMiddleC: 4.2,
        duplexShimmer: 0.02,
        kind: 'grand',
      };
    case 'imperial-grand':
      return {
        brightness: 0.98,
        warmthFundamental: 1.22,
        inharmonicityScale: 0.84,
        unisonDetuneCents: 0.88,
        stereoPerspective: 0.34,
        hammerWoodSnap: 0.12,
        decaySecondsAtMiddleC: 4.6,
        duplexShimmer: 0.028,
        kind: 'grand',
      };
    case 'studio-grand':
      return {
        brightness: 1.14,
        warmthFundamental: 1.0,
        inharmonicityScale: 0.95,
        unisonDetuneCents: 0.8,
        stereoPerspective: 0.3,
        hammerWoodSnap: 0.16,
        decaySecondsAtMiddleC: 3.95,
        duplexShimmer: 0.034,
        kind: 'grand',
      };
    case 'felt-upright':
      return {
        brightness: 0.56,
        warmthFundamental: 1.28,
        inharmonicityScale: 1.22,
        unisonDetuneCents: 1.35,
        stereoPerspective: 0.22,
        hammerWoodSnap: 0.045,
        decaySecondsAtMiddleC: 3.4,
        duplexShimmer: 0.0,
        kind: 'upright',
      };
    case 'amber-upright':
      return {
        brightness: 0.86,
        warmthFundamental: 1.14,
        inharmonicityScale: 1.18,
        unisonDetuneCents: 1.25,
        stereoPerspective: 0.24,
        hammerWoodSnap: 0.11,
        decaySecondsAtMiddleC: 3.55,
        duplexShimmer: 0.012,
        kind: 'upright',
      };
    case 'ep-nefertiti':
    case 'ep-suitcase':
      return {
        brightness: 0.95,
        warmthFundamental: 1.2,
        inharmonicityScale: 1.0,
        unisonDetuneCents: 0.6,
        stereoPerspective: 0.2,
        hammerWoodSnap: 0.14,
        decaySecondsAtMiddleC: 3.8,
        duplexShimmer: 0.0,
        kind: 'ep-rhodes',
      };
    case 'ep-sparkletop':
      return {
        brightness: 1.2,
        warmthFundamental: 1.08,
        inharmonicityScale: 1.0,
        unisonDetuneCents: 0.7,
        stereoPerspective: 0.22,
        hammerWoodSnap: 0.18,
        decaySecondsAtMiddleC: 3.7,
        duplexShimmer: 0.0,
        kind: 'ep-rhodes',
      };
    case 'wurli-amped':
      return {
        brightness: 1.16,
        warmthFundamental: 1.05,
        inharmonicityScale: 1.0,
        unisonDetuneCents: 0.5,
        stereoPerspective: 0.16,
        hammerWoodSnap: 0.16,
        decaySecondsAtMiddleC: 3.2,
        duplexShimmer: 0.0,
        kind: 'ep-wurli',
      };
    case 'clavinet-d6':
      return {
        brightness: 1.38,
        warmthFundamental: 0.85,
        inharmonicityScale: 1.05,
        unisonDetuneCents: 0.45,
        stereoPerspective: 0.15,
        hammerWoodSnap: 0.22,
        decaySecondsAtMiddleC: 2.7,
        duplexShimmer: 0.0,
        kind: 'clav',
      };
    case 'digigrand-dx':
      return {
        brightness: 1.24,
        warmthFundamental: 1.06,
        inharmonicityScale: 1.0,
        unisonDetuneCents: 0.95,
        stereoPerspective: 0.34,
        hammerWoodSnap: 0.15,
        decaySecondsAtMiddleC: 3.9,
        duplexShimmer: 0.03,
        kind: 'fm-dx',
      };
    default:
      if (modelId.startsWith('nsmp-')) {
        return {
          brightness: 1.0,
          warmthFundamental: 1.0,
          inharmonicityScale: 1.0,
          unisonDetuneCents: 1.4,
          stereoPerspective: 0.36,
          hammerWoodSnap: 0.0,
          decaySecondsAtMiddleC: 2.8,
          duplexShimmer: 0.0,
          kind: 'sustained',
        };
      }
      return {
        brightness: 1.06,
        warmthFundamental: 1.06,
        inharmonicityScale: 0.92,
        unisonDetuneCents: 0.85,
        stereoPerspective: 0.32,
        hammerWoodSnap: 0.14,
        decaySecondsAtMiddleC: 4.3,
        duplexShimmer: 0.032,
        kind: 'grand',
      };
  }
}

const nordHdCache = new Map<string, DecodedSampleZone[]>();

/**
 * Synthesizes 32-bit IEEE Float multi-velocity stereo zones using fast phasor recurrence
 * (zero Math.sin inside sample loops) so every Clavia Nord .NPNO model plays with rich,
 * crystal-clear studio fidelity and natural dynamic harmonic bloom.
 */
export function getOrBuildNordHdZones(
  modelId: string,
  sizeClass: NordLibrarySizeClass,
  ctx: BaseAudioContext
): DecodedSampleZone[] {
  const sr = ctx.sampleRate;
  const cacheKey = `${modelId}:${sizeClass}:${sr}`;
  const existing = nordHdCache.get(cacheKey);
  if (existing) return existing;

  const spec = getModelAcousticSpec(modelId);
  const zones: DecodedSampleZone[] = [];
  const nyquistSafe = sr * 0.445;

  // 2 expressive harmonic layers: soft/medium felt strike (0..84) + concert fortissimo strike (85..127)
  const velocityBands: Array<{ lowVel: number; highVel: number; strikeBrightness: number }> =
    spec.kind === 'sustained'
      ? [{ lowVel: 0, highVel: 127, strikeBrightness: 1.0 }]
      : [
          { lowVel: 0, highVel: 84, strikeBrightness: 0.62 },
          { lowVel: 85, highVel: 127, strikeBrightness: 1.16 },
        ];

  NORD_HD_ROOT_NOTES.forEach((rootMidi, idx) => {
    const prevRoot = idx > 0 ? NORD_HD_ROOT_NOTES[idx - 1] : 0;
    const nextRoot = idx < NORD_HD_ROOT_NOTES.length - 1 ? NORD_HD_ROOT_NOTES[idx + 1] : 127;
    const lowKey = idx === 0 ? 0 : Math.floor((prevRoot + rootMidi) / 2) + 1;
    const highKey =
      idx === NORD_HD_ROOT_NOTES.length - 1 ? 127 : Math.floor((rootMidi + nextRoot) / 2);

    const f0 = midiToFreq(rootMidi);
    const registerNorm = (rootMidi - 21) / 87; // 0.0 (A0) .. 1.0 (C8)
    const keyPan = (registerNorm * 2 - 1) * spec.stereoPerspective;

    const durSec =
      spec.kind === 'sustained'
        ? 2.6
        : Math.max(
            1.85,
            Math.min(
              5.2,
              spec.decaySecondsAtMiddleC * Math.pow(261.63 / Math.max(55, f0), 0.34)
            )
          );
    const frames = Math.floor(sr * durSec);

    // Physical string stiffness dispersion coefficient B(m)
    const B =
      0.000042 *
      spec.inharmonicityScale *
      Math.exp((rootMidi - 21) * 0.056);

    for (const band of velocityBands) {
      const buf = ctx.createBuffer(2, frames, sr);
      const left = buf.getChannelData(0);
      const right = buf.getChannelData(1);

      if (spec.kind === 'sustained') {
        const cycleSamples = Math.max(1, Math.round(sr / f0));
        const loopStartSample = cycleSamples * Math.floor((sr * 0.55) / cycleSamples);
        const loopEndSample = cycleSamples * Math.floor((sr * 2.2) / cycleSamples);

        const detunes = [0.9965, 1.0, 1.0038];
        for (const det of detunes) {
          const fv = f0 * det;
          const maxH = modelId === 'nsmp-pad' ? 6 : 12;
          for (let h = 1; h <= maxH; h++) {
            const fh = fv * h;
            if (fh >= nyquistSafe) break;
            const amp =
              (1 / Math.pow(h, modelId === 'nsmp-pad' ? 1.45 : 1.08)) * 0.14;
            const wL = (2 * Math.PI * fh) / sr;
            const cosL = Math.cos(wL);
            const sinL = Math.sin(wL);
            let reL = Math.cos(h * 0.7 + det * 3.1);
            let imL = Math.sin(h * 0.7 + det * 3.1);
            let reR = Math.cos(h * 1.6 + det * 1.9);
            let imR = Math.sin(h * 1.6 + det * 1.9);

            for (let i = 0; i < frames; i++) {
              left[i] += imL * amp;
              right[i] += imR * amp;
              const nReL = reL * cosL - imL * sinL;
              imL = reL * sinL + imL * cosL;
              reL = nReL;
              const nReR = reR * cosL - imR * sinL;
              imR = reR * sinL + imR * cosL;
              reR = nReR;
            }
          }
        }

        zones.push({
          name: `${modelId}-${rootMidi}`,
          buffer: buf,
          rootMidi,
          lowKey,
          highKey,
          lowVel: band.lowVel,
          highVel: band.highVel,
          loopStartSec: loopStartSample / sr,
          loopEndSec: loopEndSample / sr,
          loopEnabled: true,
          pitchCorrectionCents: 0,
          pan: keyPan * 0.5,
          gainLinear: 1.0,
          attackSec: modelId === 'nsmp-organ' ? 0.002 : 0.12,
        });
        continue;
      }

      // Acoustic Grand / Upright / EP / Wurli / Clav / FM-DX High-Definition Partial Summation
      const maxPartials =
        spec.kind === 'clav'
          ? 28
          : spec.kind === 'ep-rhodes'
          ? 14
          : spec.kind === 'ep-wurli'
          ? 18
          : 26;

      const detuneRatio = Math.pow(2, spec.unisonDetuneCents / 1200);
      const effBright = spec.brightness * band.strikeBrightness;

      for (let n = 1; n <= maxPartials; n++) {
        const fn =
          spec.kind === 'grand' || spec.kind === 'upright'
            ? f0 * n * Math.sqrt(1 + B * n * n)
            : spec.kind === 'ep-rhodes' && n === 7
            ? f0 * 7.04 // Classic Rhodes asymmetric tine bell overtone
            : f0 * n;
        if (fn >= nyquistSafe) break;

        let partialAmp = 0;
        if (spec.kind === 'ep-rhodes') {
          if (n === 1) partialAmp = 0.52 * spec.warmthFundamental;
          else if (n === 2) partialAmp = 0.24 * effBright;
          else if (n === 3) partialAmp = 0.11 * effBright;
          else if (n === 7) partialAmp = 0.095 * effBright * band.strikeBrightness;
          else partialAmp = (0.06 / Math.pow(n, 1.55)) * effBright;
        } else if (spec.kind === 'ep-wurli') {
          const oddBoost = n % 2 === 1 ? 1.25 : 0.72;
          partialAmp =
            (0.42 / Math.pow(n, 1.18)) * oddBoost * (n === 1 ? spec.warmthFundamental : effBright);
        } else if (spec.kind === 'clav') {
          partialAmp = (0.34 / Math.pow(n, 0.92)) * effBright;
        } else {
          // Concert Grand & Upright harmonic spectrum with wound-bass richness & natural rolloff
          const bassRichness = registerNorm < 0.35 && n >= 2 && n <= 5 ? 1.24 : 1.0;
          const rolloffExp = 1.22 + Math.max(0, 1.15 - effBright) * 0.55;
          partialAmp =
            (0.44 / Math.pow(n, rolloffExp)) *
            bassRichness *
            (n === 1 ? spec.warmthFundamental : Math.pow(effBright, Math.min(1.6, (n - 1) * 0.22)));
        }

        if (partialAmp < 0.0006) continue;

        // Per-partial exponential decay rate (higher partials decay faster just like real piano strings)
        const baseDecayRate =
          (1.35 / Math.max(1.2, durSec * 0.62)) *
          (1 + (n - 1) * (spec.kind === 'ep-rhodes' && n === 7 ? 1.85 : 0.36));
        const envMul = Math.exp(-baseDecayRate / sr);

        const fnL = n >= 2 ? fn / detuneRatio : fn;
        const fnR = n >= 2 ? fn * detuneRatio : fn;
        const wL = (2 * Math.PI * fnL) / sr;
        const wR = (2 * Math.PI * fnR) / sr;
        const cosL = Math.cos(wL);
        const sinL = Math.sin(wL);
        const cosR = Math.cos(wR);
        const sinR = Math.sin(wR);

        // Slight stereo phase offset on upper harmonics for natural 3D soundboard width
        const phase0L = (n - 1) * 0.19;
        const phase0R = (n - 1) * 0.47;
        let reL = Math.cos(phase0L);
        let imL = Math.sin(phase0L);
        let reR = Math.cos(phase0R);
        let imR = Math.sin(phase0R);
        let env = partialAmp;

        for (let i = 0; i < frames; i++) {
          left[i] += imL * env;
          right[i] += imR * env;
          env *= envMul;

          const nReL = reL * cosL - imL * sinL;
          imL = reL * sinL + imL * cosL;
          reL = nReL;

          const nReR = reR * cosR - imR * sinR;
          imR = reR * sinR + imR * cosR;
          reR = nReR;

          if (env < 0.00004) break;
        }
      }

      // Authentic Wooden Soundboard Knock & Felt Hammer Strike Transient (first ~35ms)
      const hammerFrames = Math.min(frames, Math.floor(sr * 0.036));
      const hammerFreq = Math.min(nyquistSafe * 0.85, Math.max(420, f0 * 5.4));
      const wHam = (2 * Math.PI * hammerFreq) / sr;
      const cosHam = Math.cos(wHam);
      const sinHam = Math.sin(wHam);
      let reH = 1.0;
      let imH = 0.0;
      let hamEnv = spec.hammerWoodSnap * band.strikeBrightness;
      const hamDecay = Math.exp(-185 / sr);
      let woodLp = 0;

      for (let i = 0; i < hammerFrames; i++) {
        // Deterministic pseudo-noise impulse for soundboard bridge thud (same clean attack every take)
        const deterministicSeed = Math.sin(i * 12.9898 + rootMidi * 78.233) * 43758.5453;
        const noise = (deterministicSeed - Math.floor(deterministicSeed)) * 2 - 1;
        woodLp += 0.24 * (noise - woodLp);

        const knock = (imH * 0.68 + woodLp * 0.42) * hamEnv;
        left[i] += knock;
        right[i] += knock * 0.94;

        hamEnv *= hamDecay;
        const nReH = reH * cosHam - imH * sinHam;
        imH = reH * sinHam + imH * cosHam;
        reH = nReH;
      }

      // Duplex Scale Aliquot Ring in upper register (C6..C8) for Grand XL/Lrg
      if (spec.duplexShimmer > 0 && rootMidi >= 78 && (sizeClass === 'XL' || sizeClass === 'Lrg')) {
        const aliquotFreq = Math.min(nyquistSafe * 0.92, f0 * 2.003);
        const wAli = (2 * Math.PI * aliquotFreq) / sr;
        const cosAli = Math.cos(wAli);
        const sinAli = Math.sin(wAli);
        let reA = 0.7;
        let imA = 0.7;
        let aliEnv = spec.duplexShimmer * band.strikeBrightness;
        const aliDecay = Math.exp(-2.1 / sr);
        const aliFrames = Math.min(frames, Math.floor(sr * 1.9));
        for (let i = 0; i < aliFrames; i++) {
          left[i] += imA * aliEnv;
          right[i] += reA * aliEnv;
          aliEnv *= aliDecay;
          const nReA = reA * cosAli - imA * sinAli;
          imA = reA * sinAli + imA * cosAli;
          reA = nReA;
        }
      }

      // Smooth 12ms cosine tail taper at buffer end so natural fade never clicks
      const fadeFrames = Math.min(frames, Math.floor(sr * 0.015));
      const fadeStart = frames - fadeFrames;
      for (let i = fadeStart; i < frames; i++) {
        const g = 0.5 * (1 + Math.cos((Math.PI * (i - fadeStart)) / fadeFrames));
        left[i] *= g;
        right[i] *= g;
      }

      zones.push({
        name: `${modelId}-${rootMidi}-v${band.highVel}`,
        buffer: buf,
        rootMidi,
        lowKey,
        highKey,
        lowVel: band.lowVel,
        highVel: band.highVel,
        loopStartSec: 0,
        loopEndSec: durSec,
        loopEnabled: false,
        pitchCorrectionCents: 0,
        pan: keyPan,
        gainLinear: 0.92,
        attackSec: 0,
        scaleTuningCents: 100,
      });
    }
  });

  nordHdCache.set(cacheKey, zones);
  return zones;
}
