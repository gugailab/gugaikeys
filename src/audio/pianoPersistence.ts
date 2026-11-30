import { INITIAL_CHANNELS } from '../data/factoryPatches';
import {
  DecodedSampleZone,
  MixerChannel,
  PatchRetentionPolicy,
  SoundPatch,
} from '../types/audio';
import { importAudioLibraryFile } from './sf2Parser';

export const CHANNELS_STORAGE_KEY = 'gugaikeys_nord_channels_v2';
export const USER_PATCHES_STORAGE_KEY = 'gugaikeys_user_patches_v1';
export const DEFAULT_RETENTION_STORAGE_KEY = 'gugaikeys_default_retention_v1';
const ACTIVE_SESSION_TOKEN_KEY = 'gugaikeys_active_session_token_v1';

let fallbackMemorySessionToken: string | null = null;

export const RETENTION_POLICY_OPTIONS: readonly {
  id: PatchRetentionPolicy;
  label: string;
  shortLabel: string;
}[] = [
  { id: 'permanent', label: 'Permanente (até remover)', shortLabel: 'Permanente' },
  { id: 'session', label: 'Apenas sessão atual', shortLabel: 'Sessão' },
  { id: '1h', label: '1 hora', shortLabel: '1 hora' },
  { id: '24h', label: '24 horas', shortLabel: '24 horas' },
  { id: '7d', label: '7 dias', shortLabel: '7 dias' },
  { id: '30d', label: '30 dias', shortLabel: '30 dias' },
  { id: '90d', label: '90 dias', shortLabel: '90 dias' },
];

export function isValidRetentionPolicy(val: unknown): val is PatchRetentionPolicy {
  return (
    val === 'permanent' ||
    val === 'session' ||
    val === '1h' ||
    val === '24h' ||
    val === '7d' ||
    val === '30d' ||
    val === '90d'
  );
}

export function getCurrentBrowserSessionToken(): string {
  try {
    const existing = sessionStorage.getItem(ACTIVE_SESSION_TOKEN_KEY);
    if (existing) return existing;
    const created = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    sessionStorage.setItem(ACTIVE_SESSION_TOKEN_KEY, created);
    return created;
  } catch {
    if (!fallbackMemorySessionToken) {
      fallbackMemorySessionToken = `mem_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    }
    return fallbackMemorySessionToken;
  }
}

export function loadDefaultRetentionPolicy(): PatchRetentionPolicy {
  try {
    const saved = localStorage.getItem(DEFAULT_RETENTION_STORAGE_KEY);
    if (isValidRetentionPolicy(saved)) return saved;
  } catch {
    // Ignore storage errors
  }
  return 'permanent';
}

export function saveDefaultRetentionPolicy(policy: PatchRetentionPolicy): void {
  try {
    localStorage.setItem(DEFAULT_RETENTION_STORAGE_KEY, policy);
  } catch {
    // Ignore storage errors
  }
}

function retentionPolicyToDurationMs(policy: PatchRetentionPolicy): number | null {
  switch (policy) {
    case '1h':
      return 3_600_000;
    case '24h':
      return 86_400_000;
    case '7d':
      return 7 * 86_400_000;
    case '30d':
      return 30 * 86_400_000;
    case '90d':
      return 90 * 86_400_000;
    default:
      return null;
  }
}

export function applyRetentionPolicyToPatch(
  patch: SoundPatch,
  policy: PatchRetentionPolicy,
  nowMs = Date.now()
): SoundPatch {
  const durationMs = retentionPolicyToDurationMs(policy);
  return {
    ...patch,
    addedAt: patch.addedAt ?? nowMs,
    retentionPolicy: policy,
    isPermanent: policy !== 'session',
    expiresAt: durationMs !== null ? nowMs + durationMs : null,
    sessionToken: policy === 'session' ? getCurrentBrowserSessionToken() : undefined,
  };
}

export function normalizePatchRetention(patch: SoundPatch): SoundPatch {
  const inferredPolicy: PatchRetentionPolicy = isValidRetentionPolicy(patch.retentionPolicy)
    ? patch.retentionPolicy
    : patch.isPermanent === false
    ? 'session'
    : 'permanent';
  return {
    ...patch,
    retentionPolicy: inferredPolicy,
    isPermanent: inferredPolicy !== 'session',
    expiresAt: typeof patch.expiresAt === 'number' ? patch.expiresAt : null,
    sessionToken:
      inferredPolicy === 'session'
        ? patch.sessionToken || getCurrentBrowserSessionToken()
        : undefined,
  };
}

export function isPatchExpired(patch: SoundPatch, nowMs = Date.now()): boolean {
  if (patch.retentionPolicy === 'session') {
    if (patch.sessionToken && patch.sessionToken !== getCurrentBrowserSessionToken()) {
      return true;
    }
    return false;
  }
  if (typeof patch.expiresAt === 'number' && Number.isFinite(patch.expiresAt)) {
    return patch.expiresAt <= nowMs;
  }
  return false;
}

export function formatPatchRemainingRetention(patch: SoundPatch, nowMs = Date.now()): string {
  const policy = patch.retentionPolicy ?? (patch.isPermanent === false ? 'session' : 'permanent');
  if (policy === 'session') return 'Sessão';
  if (policy === 'permanent' || !patch.expiresAt) return 'Permanente';

  const remMs = Math.max(0, patch.expiresAt - nowMs);
  if (remMs <= 0) return 'Expirado';
  const remMins = Math.ceil(remMs / 60_000);
  if (remMins < 60) return `${remMins} min`;
  const remHours = Math.ceil(remMs / 3_600_000);
  if (remHours < 48) return `${remHours} h`;
  const remDays = Math.ceil(remMs / 86_400_000);
  return `${remDays} d`;
}

const PIANO_PURGE_EPOCH_KEY = 'gugaikeys_piano_purge_epoch';
const CURRENT_PIANO_PURGE_EPOCH = 'wipe_all_pianos_2026_11_01_v1';
const PENDING_ASYNC_PURGE_FLAG = 'gugaikeys_pending_idb_purge_v1';

const LEGACY_PATCH_KEYS_TO_PURGE = [
  'klangstage_user_patches_v1',
  'gugaikeys_nord_channels_v1',
  'klangstage_nord_channels_v3',
];

const IDB_NAME = 'gugaikeys_permanent_db_v1';
const IDB_VERSION = 2;
const IDB_PATCH_STORE = 'patches';
const IDB_RAW_FILE_STORE = 'rawFiles';

const F32_PACK_MAGIC = 'GUGAIF32';

interface IdbSharedBufferEntry {
  channels: Float32Array[];
  sampleRate: number;
  length: number;
}

interface IdbStoredZone {
  name: string;
  bufferIndex?: number;
  // Legacy v1 compatibility when channels were stored directly on zone
  channels?: Float32Array[];
  sampleRate: number;
  length: number;
  rootMidi: number;
  lowKey: number;
  highKey: number;
  lowVel: number;
  highVel: number;
  loopStartSec: number;
  loopEndSec: number;
  loopEnabled: boolean;
  pitchCorrectionCents: number;
  pan?: number;
  gainLinear?: number;
  attackSec?: number;
  holdSec?: number;
  decaySec?: number;
  sustainGainRatio?: number;
  releaseSec?: number;
  sampleOffsetSec?: number;
  scaleTuningCents?: number;
  filterCutoffHz?: number;
  preScaledVelocityDynamic?: boolean;
}

interface IdbStoredPatch extends Omit<SoundPatch, 'customZones'> {
  idbBuffers?: IdbSharedBufferEntry[];
  idbZones?: IdbStoredZone[];
}

interface IdbRawFileRecord {
  assetKey: string;
  fileName: string;
  mimeType: string;
  blob: Blob;
  byteLength: number;
  savedAt: number;
}

interface LegacyServerSerializedZone {
  name: string;
  channelsPcm16B64: string[];
  sampleRate: number;
  length: number;
  rootMidi: number;
  lowKey: number;
  highKey: number;
  lowVel: number;
  highVel: number;
  loopStartSec: number;
  loopEndSec: number;
  loopEnabled: boolean;
  pitchCorrectionCents: number;
}

interface ServerPatchRecord extends Omit<SoundPatch, 'customZones'> {
  serializedZones?: LegacyServerSerializedZone[];
}

interface ServerPermanentBundle {
  patches: ServerPatchRecord[];
  defaultChannels: MixerChannel[] | null;
  updatedAt: number;
}

interface F32PackHeader {
  buffers: Array<{
    sampleRate: number;
    length: number;
    channelCount: number;
    channelByteOffsets: number[];
  }>;
  zones: Array<{
    name: string;
    bufferIndex: number;
    rootMidi: number;
    lowKey: number;
    highKey: number;
    lowVel: number;
    highVel: number;
    loopStartSec: number;
    loopEndSec: number;
    loopEnabled: boolean;
    pitchCorrectionCents: number;
    pan?: number;
    gainLinear?: number;
    attackSec?: number;
    holdSec?: number;
    decaySec?: number;
    sustainGainRatio?: number;
    releaseSec?: number;
    sampleOffsetSec?: number;
    scaleTuningCents?: number;
    filterCutoffHz?: number;
    preScaledVelocityDynamic?: boolean;
  }>;
}

function buildSafeAssetKey(fileName: string): string {
  const cleanBase = fileName
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .slice(0, 120);
  return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${cleanBase || 'piano.bin'}`;
}

function createAudioBufferFromChannels(
  channels: Float32Array[],
  sampleRate: number
): AudioBuffer {
  const safeChannels = Math.max(1, channels.length);
  const safeLength = Math.max(1, channels[0]?.length || 1);
  const safeRate = Math.max(8000, Math.min(192000, Math.round(sampleRate || 48000)));

  let buffer: AudioBuffer;
  if (typeof AudioBuffer === 'function') {
    buffer = new AudioBuffer({
      numberOfChannels: safeChannels,
      length: safeLength,
      sampleRate: safeRate,
    });
  } else {
    const offline = new OfflineAudioContext(safeChannels, safeLength, safeRate);
    buffer = offline.createBuffer(safeChannels, safeLength, safeRate);
  }

  for (let ch = 0; ch < safeChannels; ch++) {
    const src = channels[ch] || channels[0];
    if (src && src.length > 0) {
      buffer.getChannelData(ch).set(src.subarray(0, safeLength));
    }
  }

  return buffer;
}

function legacyPcm16Base64ToFloat32(b64: string, expectedLength: number): Float32Array {
  const binary = atob(b64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const pcm16 = new Int16Array(bytes.buffer, 0, Math.floor(byteLen / 2));
  const outLen = expectedLength > 0 ? Math.min(expectedLength, pcm16.length) : pcm16.length;
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    out[i] = pcm16[i] / 32768;
  }
  return out;
}

function stripPatchZonesForJson(patch: SoundPatch): Omit<SoundPatch, 'customZones'> {
  const normalized = normalizePatchRetention(patch);
  const { customZones: _zones, ...rest } = normalized;
  return rest;
}

/**
 * Encodes decoded AudioBuffers into a 100% lossless 32-bit IEEE-754 Float binary container
 * (used only when an already-loaded patch does not have a rawAssetUrl yet).
 */
function buildLosslessFloat32PackBlob(zones: DecodedSampleZone[]): Blob {
  const uniqueBuffers: AudioBuffer[] = [];
  const bufferIndexMap = new Map<AudioBuffer, number>();

  for (const zone of zones) {
    if (!bufferIndexMap.has(zone.buffer)) {
      bufferIndexMap.set(zone.buffer, uniqueBuffers.length);
      uniqueBuffers.push(zone.buffer);
    }
  }

  let runningByteOffset = 0;
  const rawFloatChunks: Uint8Array<ArrayBuffer>[] = [];

  const headerBuffers = uniqueBuffers.map((buf) => {
    const chCount = Math.max(1, buf.numberOfChannels);
    const channelByteOffsets: number[] = [];
    for (let ch = 0; ch < chCount; ch++) {
      channelByteOffsets.push(runningByteOffset);
      const srcData = buf.getChannelData(ch);
      const byteLen = srcData.length * 4;
      const ab = new ArrayBuffer(byteLen);
      new Float32Array(ab).set(srcData);
      rawFloatChunks.push(new Uint8Array(ab));
      runningByteOffset += byteLen;
    }
    return {
      sampleRate: buf.sampleRate,
      length: buf.length,
      channelCount: chCount,
      channelByteOffsets,
    };
  });

  const headerObj: F32PackHeader = {
    buffers: headerBuffers,
    zones: zones.map((z) => ({
      name: z.name,
      bufferIndex: bufferIndexMap.get(z.buffer) ?? 0,
      rootMidi: z.rootMidi,
      lowKey: z.lowKey,
      highKey: z.highKey,
      lowVel: z.lowVel,
      highVel: z.highVel,
      loopStartSec: z.loopStartSec,
      loopEndSec: z.loopEndSec,
      loopEnabled: z.loopEnabled,
      pitchCorrectionCents: z.pitchCorrectionCents,
      pan: z.pan,
      gainLinear: z.gainLinear,
      attackSec: z.attackSec,
      holdSec: z.holdSec,
      decaySec: z.decaySec,
      sustainGainRatio: z.sustainGainRatio,
      releaseSec: z.releaseSec,
      sampleOffsetSec: z.sampleOffsetSec,
      scaleTuningCents: z.scaleTuningCents,
      filterCutoffHz: z.filterCutoffHz,
      preScaledVelocityDynamic: z.preScaledVelocityDynamic,
    })),
  };

  const encoder = new TextEncoder();
  const headerJsonBytes = encoder.encode(JSON.stringify(headerObj));
  const paddedHeaderLen = Math.ceil(headerJsonBytes.byteLength / 4) * 4;

  const preambleAb = new ArrayBuffer(12 + paddedHeaderLen);
  const preambleView = new DataView(preambleAb);
  const preambleBytes = new Uint8Array(preambleAb);

  for (let i = 0; i < 8; i++) {
    preambleBytes[i] = F32_PACK_MAGIC.charCodeAt(i);
  }
  preambleView.setUint32(8, headerJsonBytes.byteLength, true);
  preambleBytes.set(headerJsonBytes, 12);

  return new Blob([preambleBytes, ...rawFloatChunks], {
    type: 'application/octet-stream',
  });
}

function decodeLosslessFloat32Pack(arrayBuffer: ArrayBuffer): DecodedSampleZone[] {
  if (arrayBuffer.byteLength < 16) return [];
  const view = new DataView(arrayBuffer);
  let magic = '';
  for (let i = 0; i < 8; i++) {
    magic += String.fromCharCode(view.getUint8(i));
  }
  if (magic !== F32_PACK_MAGIC) return [];

  const headerByteLen = view.getUint32(8, true);
  const paddedHeaderLen = Math.ceil(headerByteLen / 4) * 4;
  const pcmDataBase = 12 + paddedHeaderLen;
  if (pcmDataBase > arrayBuffer.byteLength) return [];

  const decoder = new TextDecoder('utf-8');
  const headerJson = decoder.decode(new Uint8Array(arrayBuffer, 12, headerByteLen));
  const header = JSON.parse(headerJson) as F32PackHeader;

  const reconstructedBuffers: AudioBuffer[] = header.buffers.map((bMeta) => {
    const chArrays: Float32Array[] = [];
    for (let ch = 0; ch < bMeta.channelCount; ch++) {
      const startByte = pcmDataBase + (bMeta.channelByteOffsets[ch] ?? 0);
      const maxAvailFloats = Math.max(0, Math.floor((arrayBuffer.byteLength - startByte) / 4));
      const floatCount = Math.min(bMeta.length, maxAvailFloats);
      const copy = new Float32Array(bMeta.length);
      if (floatCount > 0) {
        copy.set(new Float32Array(arrayBuffer, startByte, floatCount));
      }
      chArrays.push(copy);
    }
    return createAudioBufferFromChannels(chArrays, bMeta.sampleRate);
  });

  return header.zones
    .map((z): DecodedSampleZone | null => {
      const buf = reconstructedBuffers[z.bufferIndex];
      if (!buf) return null;
      return {
        name: z.name,
        buffer: buf,
        rootMidi: z.rootMidi,
        lowKey: z.lowKey,
        highKey: z.highKey,
        lowVel: z.lowVel,
        highVel: z.highVel,
        loopStartSec: z.loopStartSec,
        loopEndSec: z.loopEndSec,
        loopEnabled: z.loopEnabled,
        pitchCorrectionCents: z.pitchCorrectionCents,
        pan: z.pan,
        gainLinear: z.gainLinear,
        attackSec: z.attackSec,
        holdSec: z.holdSec,
        decaySec: z.decaySec,
        sustainGainRatio: z.sustainGainRatio,
        releaseSec: z.releaseSec,
        sampleOffsetSec: z.sampleOffsetSec,
        scaleTuningCents: z.scaleTuningCents,
        filterCutoffHz: z.filterCutoffHz,
        preScaledVelocityDynamic: z.preScaledVelocityDynamic,
      };
    })
    .filter((z): z is DecodedSampleZone => z !== null);
}

export function ensureInitialPianoPurgeSync(): boolean {
  try {
    if (localStorage.getItem(PIANO_PURGE_EPOCH_KEY) !== CURRENT_PIANO_PURGE_EPOCH) {
      localStorage.removeItem(USER_PATCHES_STORAGE_KEY);
      localStorage.removeItem(CHANNELS_STORAGE_KEY);
      LEGACY_PATCH_KEYS_TO_PURGE.forEach((k) => localStorage.removeItem(k));
      localStorage.setItem(PIANO_PURGE_EPOCH_KEY, CURRENT_PIANO_PURGE_EPOCH);
      localStorage.setItem(PENDING_ASYNC_PURGE_FLAG, '1');
      return true;
    }
  } catch {
    // Ignore storage access errors
  }
  return false;
}

export function loadPersistedUserPatches(): SoundPatch[] {
  ensureInitialPianoPurgeSync();
  try {
    const raw = localStorage.getItem(USER_PATCHES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const nowMs = Date.now();
    return parsed
      .filter(
        (p): p is SoundPatch =>
          Boolean(
            p &&
              typeof p.id === 'string' &&
              typeof p.name === 'string' &&
              typeof p.profile === 'string'
          )
      )
      .map((p, idx) =>
        normalizePatchRetention({
          ...p,
          sortOrder: typeof p.sortOrder === 'number' ? p.sortOrder : idx,
        })
      )
      .filter((p) => !isPatchExpired(p, nowMs));
  } catch {
    return [];
  }
}

export function saveMetadataPatchesToLocalStorage(patches: SoundPatch[]): void {
  try {
    const serializable = patches.map((p, idx) => ({
      ...stripPatchZonesForJson(p),
      sortOrder: idx,
    }));
    localStorage.setItem(USER_PATCHES_STORAGE_KEY, JSON.stringify(serializable));
  } catch {
    // Ignore storage quota errors
  }
}

function openPermanentDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_PATCH_STORE)) {
          db.createObjectStore(IDB_PATCH_STORE, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(IDB_RAW_FILE_STORE)) {
          db.createObjectStore(IDB_RAW_FILE_STORE, { keyPath: 'assetKey' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveRawBlobToIdb(
  assetKey: string,
  fileName: string,
  mimeType: string,
  blob: Blob
): Promise<void> {
  const db = await openPermanentDb();
  if (!db || !db.objectStoreNames.contains(IDB_RAW_FILE_STORE)) {
    db?.close();
    return;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_RAW_FILE_STORE, 'readwrite');
      const store = tx.objectStore(IDB_RAW_FILE_STORE);
      const record: IdbRawFileRecord = {
        assetKey,
        fileName,
        mimeType,
        blob,
        byteLength: blob.size,
        savedAt: Date.now(),
      };
      store.put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Streams the exact, unmodified user File byte-for-byte to the server (/public/permanent-media/)
 * AND stores the raw Blob in IndexedDB so 0% of the file is ever altered or re-encoded.
 */
export async function persistOriginalRawAudioFile(
  file: File,
  uploadToServer = true
): Promise<{
  rawAssetUrl?: string;
  rawByteLength: number;
}> {
  const assetKey = buildSafeAssetKey(file.name);
  let rawAssetUrl: string | undefined;

  if (uploadToServer) {
    try {
      const res = await fetch(`/api/permanent-pianos/raw/${encodeURIComponent(assetKey)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/octet-stream',
        },
        body: file,
      });
      if (res.ok) {
        const data = (await res.json()) as { rawAssetUrl?: string };
        if (typeof data.rawAssetUrl === 'string' && data.rawAssetUrl.length > 0) {
          rawAssetUrl = data.rawAssetUrl;
        }
      }
    } catch {
      // Offline fallback: still stored in IndexedDB below
    }
  }

  await saveRawBlobToIdb(
    rawAssetUrl || assetKey,
    file.name,
    file.type || 'application/octet-stream',
    file
  );

  return {
    rawAssetUrl,
    rawByteLength: file.size,
  };
}

function encodePatchForIdb(patch: SoundPatch): IdbStoredPatch {
  const meta = stripPatchZonesForJson(patch);
  if (!patch.customZones || patch.customZones.length === 0) {
    return meta;
  }

  const uniqueBuffers: AudioBuffer[] = [];
  const bufferIndexMap = new Map<AudioBuffer, number>();
  for (const zone of patch.customZones) {
    if (!bufferIndexMap.has(zone.buffer)) {
      bufferIndexMap.set(zone.buffer, uniqueBuffers.length);
      uniqueBuffers.push(zone.buffer);
    }
  }

  const idbBuffers: IdbSharedBufferEntry[] = uniqueBuffers.map((buf) => {
    const chCount = Math.max(1, buf.numberOfChannels);
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < chCount; ch++) {
      const copy = new Float32Array(buf.length);
      copy.set(buf.getChannelData(ch));
      channels.push(copy);
    }
    return {
      channels,
      sampleRate: buf.sampleRate,
      length: buf.length,
    };
  });

  const idbZones: IdbStoredZone[] = patch.customZones.map((zone) => ({
    name: zone.name,
    bufferIndex: bufferIndexMap.get(zone.buffer) ?? 0,
    sampleRate: zone.buffer.sampleRate,
    length: zone.buffer.length,
    rootMidi: zone.rootMidi,
    lowKey: zone.lowKey,
    highKey: zone.highKey,
    lowVel: zone.lowVel,
    highVel: zone.highVel,
    loopStartSec: zone.loopStartSec,
    loopEndSec: zone.loopEndSec,
    loopEnabled: zone.loopEnabled,
    pitchCorrectionCents: zone.pitchCorrectionCents,
    pan: zone.pan,
    gainLinear: zone.gainLinear,
    attackSec: zone.attackSec,
    holdSec: zone.holdSec,
    decaySec: zone.decaySec,
    sustainGainRatio: zone.sustainGainRatio,
    releaseSec: zone.releaseSec,
    sampleOffsetSec: zone.sampleOffsetSec,
    scaleTuningCents: zone.scaleTuningCents,
    filterCutoffHz: zone.filterCutoffHz,
    preScaledVelocityDynamic: zone.preScaledVelocityDynamic,
  }));

  return { ...meta, idbBuffers, idbZones };
}

function decodePatchFromIdb(record: IdbStoredPatch): SoundPatch {
  const { idbBuffers, idbZones, ...meta } = record;
  const normalizedMeta = normalizePatchRetention(meta as SoundPatch);
  if (!idbZones || idbZones.length === 0) {
    return normalizedMeta;
  }

  const sharedAudioBuffers: AudioBuffer[] = Array.isArray(idbBuffers)
    ? idbBuffers.map((b) => createAudioBufferFromChannels(b.channels, b.sampleRate))
    : [];

  const customZones: DecodedSampleZone[] = idbZones
    .map((z): DecodedSampleZone | null => {
      const audioBuf =
        z.bufferIndex !== undefined && sharedAudioBuffers[z.bufferIndex]
          ? sharedAudioBuffers[z.bufferIndex]
          : Array.isArray(z.channels) && z.channels.length > 0
          ? createAudioBufferFromChannels(z.channels, z.sampleRate)
          : null;
      if (!audioBuf) return null;

      return {
        name: z.name,
        buffer: audioBuf,
        rootMidi: z.rootMidi,
        lowKey: z.lowKey,
        highKey: z.highKey,
        lowVel: z.lowVel,
        highVel: z.highVel,
        loopStartSec: z.loopStartSec,
        loopEndSec: z.loopEndSec,
        loopEnabled: z.loopEnabled,
        pitchCorrectionCents: z.pitchCorrectionCents,
        pan: z.pan,
        gainLinear: z.gainLinear,
        attackSec: z.attackSec,
        holdSec: z.holdSec,
        decaySec: z.decaySec,
        sustainGainRatio: z.sustainGainRatio,
        releaseSec: z.releaseSec,
        sampleOffsetSec: z.sampleOffsetSec,
        scaleTuningCents: z.scaleTuningCents,
        filterCutoffHz: z.filterCutoffHz,
        preScaledVelocityDynamic: z.preScaledVelocityDynamic,
      };
    })
    .filter((z): z is DecodedSampleZone => z !== null);

  return {
    ...normalizedMeta,
    customZones,
  };
}

export async function savePatchesToIdb(patches: SoundPatch[]): Promise<void> {
  const db = await openPermanentDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_PATCH_STORE, 'readwrite');
      const store = tx.objectStore(IDB_PATCH_STORE);
      store.clear();
      patches.forEach((patch, idx) => {
        store.put(encodePatchForIdb({ ...patch, sortOrder: idx }));
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Updates only sortOrder & isFavorite metadata in IndexedDB without re-encoding or touching
 * any Float32Array audio buffers, guaranteeing 0% audio modification and instant drag-and-drop response.
 */
async function updatePatchOrderInIdbMetadataOnly(patches: SoundPatch[]): Promise<void> {
  const db = await openPermanentDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_PATCH_STORE, 'readwrite');
      const store = tx.objectStore(IDB_PATCH_STORE);
      patches.forEach((patch, idx) => {
        const normalized = normalizePatchRetention(patch);
        const getReq = store.get(patch.id);
        getReq.onsuccess = () => {
          const existing = getReq.result as IdbStoredPatch | undefined;
          if (existing) {
            store.put({
              ...existing,
              sortOrder: idx,
              isFavorite: Boolean(normalized.isFavorite),
              isPermanent: normalized.isPermanent !== false,
              retentionPolicy: normalized.retentionPolicy,
              expiresAt: normalized.expiresAt,
              sessionToken: normalized.sessionToken,
              addedAt: normalized.addedAt ?? existing.addedAt,
            });
          }
        };
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function clearAllIdbPianoStores(): Promise<void> {
  const db = await openPermanentDb();
  if (!db) return;

  const storeNames: string[] = [];
  if (db.objectStoreNames.contains(IDB_PATCH_STORE)) storeNames.push(IDB_PATCH_STORE);
  if (db.objectStoreNames.contains(IDB_RAW_FILE_STORE)) storeNames.push(IDB_RAW_FILE_STORE);

  if (storeNames.length === 0) {
    db.close();
    return;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(storeNames, 'readwrite');
      for (const name of storeNames) {
        tx.objectStore(name).clear();
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadPatchesFromIdb(): Promise<SoundPatch[]> {
  const db = await openPermanentDb();
  if (!db) return [];

  return new Promise<SoundPatch[]>((resolve) => {
    try {
      const tx = db.transaction(IDB_PATCH_STORE, 'readonly');
      const store = tx.objectStore(IDB_PATCH_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        db.close();
        const rawList = Array.isArray(req.result) ? (req.result as IdbStoredPatch[]) : [];
        rawList.sort(
          (a, b) =>
            (typeof a.sortOrder === 'number' ? a.sortOrder : Number.MAX_SAFE_INTEGER) -
            (typeof b.sortOrder === 'number' ? b.sortOrder : Number.MAX_SAFE_INTEGER)
        );
        const decoded: SoundPatch[] = [];
        const nowMs = Date.now();
        for (const item of rawList) {
          if (item && typeof item.id === 'string' && typeof item.name === 'string') {
            try {
              const p = decodePatchFromIdb(item);
              if (!isPatchExpired(p, nowMs)) {
                decoded.push(p);
              }
            } catch {
              // Skip unreadable entry
            }
          }
        }
        resolve(decoded);
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      db.close();
      resolve([]);
    }
  });
}

async function ensureLosslessServerMediaForPatches(patches: SoundPatch[]): Promise<SoundPatch[]> {
  const updated: SoundPatch[] = [];

  for (const patch of patches) {
    if (
      patch.isPermanent !== false &&
      !patch.rawAssetUrl &&
      patch.customZones &&
      patch.customZones.length > 0
    ) {
      try {
        const packBlob = buildLosslessFloat32PackBlob(patch.customZones);
        const packName = `${patch.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.f32pack`;
        const res = await fetch(`/api/permanent-pianos/raw/${encodeURIComponent(packName)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: packBlob,
        });
        if (res.ok) {
          const data = (await res.json()) as { rawAssetUrl?: string; byteLength?: number };
          if (data.rawAssetUrl) {
            updated.push({
              ...patch,
              rawAssetUrl: data.rawAssetUrl,
              rawByteLength: data.byteLength ?? packBlob.size,
            });
            continue;
          }
        }
      } catch {
        // Keep in-memory & IDB copy when offline
      }
    }
    updated.push(patch);
  }

  return updated;
}

function encodePatchMetadataForServer(patch: SoundPatch): ServerPatchRecord {
  const meta = stripPatchZonesForJson(patch);
  return {
    ...meta,
    isPermanent: true,
  };
}

function decodePatchMetadataFromServer(record: ServerPatchRecord): SoundPatch {
  const { serializedZones, ...meta } = record;
  const normalizedMeta = normalizePatchRetention({ ...(meta as SoundPatch), isPermanent: true });
  if (!serializedZones || serializedZones.length === 0) {
    return normalizedMeta;
  }

  try {
    const customZones: DecodedSampleZone[] = serializedZones.map((z) => {
      const channels = z.channelsPcm16B64.map((b64) => legacyPcm16Base64ToFloat32(b64, z.length));
      return {
        name: z.name,
        buffer: createAudioBufferFromChannels(channels, z.sampleRate),
        rootMidi: z.rootMidi,
        lowKey: z.lowKey,
        highKey: z.highKey,
        lowVel: z.lowVel,
        highVel: z.highVel,
        loopStartSec: z.loopStartSec,
        loopEndSec: z.loopEndSec,
        loopEnabled: z.loopEnabled,
        pitchCorrectionCents: z.pitchCorrectionCents,
      };
    });
    return {
      ...normalizedMeta,
      customZones,
    };
  } catch {
    return normalizedMeta;
  }
}

async function fetchServerPermanentBundle(): Promise<{
  patches: SoundPatch[];
  defaultChannels: MixerChannel[] | null;
} | null> {
  const endpoints = ['/api/permanent-pianos', '/permanent-pianos.json'];
  for (const url of endpoints) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const data = (await res.json()) as Partial<ServerPermanentBundle>;
      const patches = Array.isArray(data.patches)
        ? data.patches
            .filter(
              (p): p is ServerPatchRecord =>
                Boolean(
                  p &&
                    typeof p.id === 'string' &&
                    typeof p.name === 'string' &&
                    typeof p.profile === 'string'
                )
            )
            .map(decodePatchMetadataFromServer)
        : [];
      const defaultChannels =
        Array.isArray(data.defaultChannels) && data.defaultChannels.length === 5
          ? data.defaultChannels
          : null;
      return { patches, defaultChannels };
    } catch {
      // Try static fallback when offline
    }
  }
  return null;
}

async function hydrateMissingZonesFromRawAssets(patches: SoundPatch[]): Promise<SoundPatch[]> {
  const shouldHydratePatch = (p: SoundPatch): boolean => {
    if (!p.rawAssetUrl) return false;
    if (p.format === 'npno') {
      if (!p.npnoMeta) return true;
      return (
        p.npnoMeta.sourceKind === 'embedded-lossless' &&
        (!p.customZones || p.customZones.length === 0)
      );
    }
    return !p.customZones || p.customZones.length === 0;
  };

  if (!patches.some(shouldHydratePatch)) return patches;

  const parsedByAssetUrl = new Map<string, Promise<SoundPatch[] | DecodedSampleZone[] | null>>();
  let offlineDecodeCtx: OfflineAudioContext | null = null;

  const getDecodeCtx = (sampleRateHint: number): BaseAudioContext => {
    if (!offlineDecodeCtx) {
      const sr = Math.max(8000, Math.min(192000, sampleRateHint || 48000));
      offlineDecodeCtx = new OfflineAudioContext(2, 1, sr);
    }
    return offlineDecodeCtx;
  };

  const results: SoundPatch[] = [];

  for (const patch of patches) {
    if (!shouldHydratePatch(patch) || !patch.rawAssetUrl) {
      results.push(patch);
      continue;
    }

    const url = patch.rawAssetUrl;
    let loaderPromise = parsedByAssetUrl.get(url);
    if (!loaderPromise) {
      loaderPromise = (async () => {
        try {
          const res = await fetch(url);
          if (!res.ok) return null;
          const arrayBuffer = await res.arrayBuffer();
          if (url.toLowerCase().endsWith('.f32pack')) {
            return decodeLosslessFloat32Pack(arrayBuffer);
          }
          const rawFile = new File([arrayBuffer], patch.fileName || `${patch.name}.npno`, {
            type: 'application/octet-stream',
          });
          return await importAudioLibraryFile(rawFile, getDecodeCtx(patch.sampleRate));
        } catch {
          return null;
        }
      })();
      parsedByAssetUrl.set(url, loaderPromise);
    }

    const loaded = await loaderPromise;
    if (!loaded) {
      results.push(patch);
      continue;
    }

    if (url.toLowerCase().endsWith('.f32pack')) {
      const packZones = loaded as DecodedSampleZone[];
      results.push(packZones.length > 0 ? { ...patch, customZones: packZones } : patch);
    } else {
      const importedPatches = loaded as SoundPatch[];
      const matched =
        (patch.rawPresetIndex !== undefined ? importedPatches[patch.rawPresetIndex] : undefined) ||
        importedPatches.find((ip) => ip.name.toLowerCase() === patch.name.toLowerCase()) ||
        importedPatches[0];

      if (matched) {
        results.push({
          ...patch,
          sampleRate: matched.sampleRate || patch.sampleRate,
          bitDepth: matched.bitDepth ?? patch.bitDepth,
          npnoMeta: matched.npnoMeta ?? patch.npnoMeta,
          binaryMeta: matched.binaryMeta ?? patch.binaryMeta,
          customZones:
            matched.customZones && matched.customZones.length > 0
              ? matched.customZones
              : patch.customZones,
        });
      } else {
        results.push(patch);
      }
    }
  }

  return results;
}

export async function syncPermanentPianosToServer(
  patches: SoundPatch[],
  channels: MixerChannel[],
  mode: 'merge' | 'replace' | 'reorder' = 'merge'
): Promise<boolean> {
  const nowMs = Date.now();
  const permanentPatches = patches
    .map(normalizePatchRetention)
    .filter((p) => p.isPermanent !== false && !isPatchExpired(p, nowMs));
  const readyForServer =
    mode === 'reorder'
      ? permanentPatches
      : await ensureLosslessServerMediaForPatches(permanentPatches);

  try {
    const res = await fetch('/api/permanent-pianos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode,
        patches: readyForServer.map((p, idx) => ({
          ...encodePatchMetadataForServer(p),
          sortOrder: idx,
        })),
        defaultChannels: channels,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function persistPatchOrderEverywhere(
  patches: SoundPatch[],
  channels: MixerChannel[]
): Promise<void> {
  saveMetadataPatchesToLocalStorage(patches);
  await updatePatchOrderInIdbMetadataOnly(patches);
  await syncPermanentPianosToServer(patches, channels, 'reorder');
}

export async function persistPatchesEverywhere(
  patches: SoundPatch[],
  channels: MixerChannel[],
  mode: 'merge' | 'replace' = 'merge'
): Promise<boolean> {
  const ordered = patches.map((p, idx) => ({ ...p, sortOrder: idx }));
  const withLosslessUrls = await ensureLosslessServerMediaForPatches(ordered);
  saveMetadataPatchesToLocalStorage(withLosslessUrls);
  await savePatchesToIdb(withLosslessUrls);
  return syncPermanentPianosToServer(withLosslessUrls, channels, mode);
}

function normalizeHydratedChannels(
  candidate: MixerChannel[] | null,
  validPatchIds: Set<string>,
  fallbackPatchId: string
): MixerChannel[] {
  if (Array.isArray(candidate) && candidate.length === 5) {
    const mapped = candidate.map((ch, idx) => {
      const hasValid = Boolean(ch.patchId && validPatchIds.has(ch.patchId));
      return {
        index: idx,
        patchId: hasValid ? ch.patchId : '',
        volume: hasValid ? ch.volume : 0,
        muted: Boolean(ch.muted),
        octaveShift:
          ch.octaveShift === -1 || ch.octaveShift === 0 || ch.octaveShift === 1
            ? ch.octaveShift
            : (0 as -1 | 0 | 1),
        ccNumber: typeof ch.ccNumber === 'number' ? ch.ccNumber : 71 + idx,
      };
    });
    if (mapped.some((c) => Boolean(c.patchId)) || !fallbackPatchId) {
      return mapped;
    }
  }

  return INITIAL_CHANNELS.map((ch, idx) =>
    idx === 0 && fallbackPatchId
      ? { ...ch, patchId: fallbackPatchId, volume: 85, muted: false }
      : ch
  );
}

export async function purgeAllPianosEverywhere(): Promise<void> {
  try {
    localStorage.removeItem(USER_PATCHES_STORAGE_KEY);
    localStorage.setItem(CHANNELS_STORAGE_KEY, JSON.stringify(INITIAL_CHANNELS));
    LEGACY_PATCH_KEYS_TO_PURGE.forEach((k) => localStorage.removeItem(k));
    localStorage.setItem(PIANO_PURGE_EPOCH_KEY, CURRENT_PIANO_PURGE_EPOCH);
  } catch {
    // Ignore storage errors
  }

  await clearAllIdbPianoStores();

  try {
    const delRes = await fetch('/api/permanent-pianos', { method: 'DELETE' });
    if (!delRes.ok) {
      await syncPermanentPianosToServer([], INITIAL_CHANNELS, 'replace');
    }
  } catch {
    // Offline fallback already cleared in localStorage + IndexedDB
  }
}

export async function hydrateAndSyncPermanentPianos(
  localPatches: SoundPatch[],
  currentChannels: MixerChannel[],
  hadSavedLocalChannels: boolean
): Promise<{
  patches: SoundPatch[];
  restoredChannels: MixerChannel[] | null;
  syncedNewToServer: boolean;
}> {
  let pendingPurge = false;
  try {
    pendingPurge = localStorage.getItem(PENDING_ASYNC_PURGE_FLAG) === '1';
  } catch {
    pendingPurge = false;
  }

  if (pendingPurge) {
    await purgeAllPianosEverywhere();
    try {
      localStorage.removeItem(PENDING_ASYNC_PURGE_FLAG);
    } catch {
      // Ignore storage errors
    }
    return {
      patches: [],
      restoredChannels: INITIAL_CHANNELS,
      syncedNewToServer: false,
    };
  }

  const [idbPatches, serverBundle] = await Promise.all([
    loadPatchesFromIdb(),
    fetchServerPermanentBundle(),
  ]);

  const serverPatches = serverBundle?.patches ?? [];
  const serverIds = new Set(serverPatches.map((p) => p.id));

  const mergedById = new Map<string, SoundPatch>();

  // 1. Start with permanent patches baked into the app server bundle
  for (const sp of serverPatches) {
    mergedById.set(sp.id, { ...sp, isPermanent: true });
  }

  // 2. Overlay IndexedDB patches (carries full lossless 32-bit Float32 customZones)
  for (const ip of idbPatches) {
    const existing = mergedById.get(ip.id);
    mergedById.set(ip.id, {
      ...existing,
      ...ip,
      rawAssetUrl: ip.rawAssetUrl ?? existing?.rawAssetUrl,
      rawByteLength: ip.rawByteLength ?? existing?.rawByteLength,
      rawPresetIndex: ip.rawPresetIndex ?? existing?.rawPresetIndex,
      bitDepth: ip.bitDepth ?? existing?.bitDepth,
      isPermanent: ip.isPermanent !== false,
      customZones: ip.customZones ?? existing?.customZones,
    });
  }

  // 3. Overlay local patches (including pianos inserted in previous sessions)
  for (const lp of localPatches) {
    const existing = mergedById.get(lp.id);
    const canonicalMatch = !existing
      ? Array.from(mergedById.values()).find(
          (m) =>
            m.fileName &&
            lp.fileName &&
            m.fileName.toLowerCase() === lp.fileName.toLowerCase() &&
            m.name.toLowerCase() === lp.name.toLowerCase() &&
            m.format === lp.format
        )
      : undefined;

    if (canonicalMatch) {
      mergedById.set(canonicalMatch.id, {
        ...canonicalMatch,
        ...lp,
        id: canonicalMatch.id,
        rawAssetUrl: lp.rawAssetUrl ?? canonicalMatch.rawAssetUrl,
        rawByteLength: lp.rawByteLength ?? canonicalMatch.rawByteLength,
        rawPresetIndex: lp.rawPresetIndex ?? canonicalMatch.rawPresetIndex,
        bitDepth: lp.bitDepth ?? canonicalMatch.bitDepth,
        isPermanent: lp.isPermanent !== false,
        customZones: lp.customZones ?? canonicalMatch.customZones,
      });
    } else {
      mergedById.set(lp.id, {
        ...existing,
        ...lp,
        rawAssetUrl: lp.rawAssetUrl ?? existing?.rawAssetUrl,
        rawByteLength: lp.rawByteLength ?? existing?.rawByteLength,
        rawPresetIndex: lp.rawPresetIndex ?? existing?.rawPresetIndex,
        bitDepth: lp.bitDepth ?? existing?.bitDepth,
        isPermanent: lp.isPermanent !== false,
        customZones: lp.customZones ?? existing?.customZones,
      });
    }
  }

  // 4. Preserve exact user-organized order (local order takes precedence when present, else sortOrder)
  const localOrderIndex = new Map<string, number>();
  localPatches.forEach((lp, idx) => {
    localOrderIndex.set(lp.id, idx);
  });

  const nowMs = Date.now();
  const orderedMerged = Array.from(mergedById.values())
    .map(normalizePatchRetention)
    .filter((p) => !isPatchExpired(p, nowMs))
    .sort((a, b) => {
      const la = localOrderIndex.get(a.id);
      const lb = localOrderIndex.get(b.id);
      if (la !== undefined && lb !== undefined) return la - lb;
      if (la !== undefined) return -1;
      if (lb !== undefined) return 1;
      const sa = typeof a.sortOrder === 'number' ? a.sortOrder : Number.MAX_SAFE_INTEGER;
      const sb = typeof b.sortOrder === 'number' ? b.sortOrder : Number.MAX_SAFE_INTEGER;
      return sa - sb;
    })
    .map((p, idx) => ({ ...p, sortOrder: idx }));

  // 5. Re-hydrate any server-persisted raw files onto fresh browsers with 100% lossless quality
  const hydratedList = await hydrateMissingZonesFromRawAssets(orderedMerged);
  const validIds = new Set(hydratedList.map((p) => p.id));

  let restoredChannels: MixerChannel[] | null = null;
  const localHasAssigned = currentChannels.some(
    (c) => Boolean(c.patchId && validIds.has(c.patchId))
  );

  if (!hadSavedLocalChannels || (!localHasAssigned && serverBundle?.defaultChannels)) {
    const firstPermId = hydratedList.find((p) => p.isPermanent !== false)?.id || '';
    if (serverBundle?.defaultChannels || firstPermId) {
      restoredChannels = normalizeHydratedChannels(
        serverBundle?.defaultChannels ?? null,
        validIds,
        firstPermId
      );
    }
  }

  const effectiveChannels = restoredChannels ?? currentChannels;

  const permanentLocal = hydratedList.filter((p) => p.isPermanent !== false);
  const needsLosslessServerUpgrade = permanentLocal.some(
    (p) =>
      !serverIds.has(p.id) ||
      Boolean(p.customZones && p.customZones.length > 0 && !p.rawAssetUrl)
  );
  const serverMissingChannelMix =
    permanentLocal.length > 0 &&
    !serverBundle?.defaultChannels &&
    effectiveChannels.some((c) => Boolean(c.patchId));

  const finalPatches = await ensureLosslessServerMediaForPatches(hydratedList);

  let syncedNewToServer = false;
  if (needsLosslessServerUpgrade || serverMissingChannelMix) {
    const ok = await syncPermanentPianosToServer(finalPatches, effectiveChannels, 'merge');
    syncedNewToServer = ok && permanentLocal.some((p) => !serverIds.has(p.id));
  }

  saveMetadataPatchesToLocalStorage(finalPatches);
  await savePatchesToIdb(finalPatches);

  return {
    patches: finalPatches,
    restoredChannels,
    syncedNewToServer,
  };
}
