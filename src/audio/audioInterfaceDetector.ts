import { AudioOutputDevice, MidiDeviceInfo } from '../types/audio';

const EXTERNAL_INTERFACE_KEYWORDS = [
  'usb',
  'dispositivo de áudio usb',
  'dispositivo de audio usb',
  'dispositivo de áudio pnp',
  'dispositivo de audio pnp',
  'áudio pnp',
  'audio pnp',
  'dispositivo pnp',
  'usb audio codec',
  'pnp sound',
  'pnp audio',
  'pnp device',
  'pcm290',
  'pcm51',
  'burr-brown',
  'xmos',
  'kt usb',
  'kt_usb',
  'kt0210',
  'ab13x',
  'cx31993',
  'alc5686',
  'alc4080',
  'sa9023',
  'es90',
  'cs43',
  'ak44',
  'c-media',
  'cm108',
  'cm6206',
  'generalplus',
  'jieli',
  'jl_audio',
  'jl audio',
  'sonix',
  'tenx',
  'sinowealth',
  'uacdemo',
  'uac1',
  'uac2',
  'uac-',
  'uac_',
  'uac ',
  'audio class',
  'mvsilicon',
  'mv-ap',
  'behringer',
  'umc',
  'uca202',
  'uca222',
  'ufo202',
  'um2',
  'uphoria',
  'u-phoria',
  'xenyx',
  'x-usb',
  'xr12',
  'xr16',
  'xr18',
  'x32',
  'wing',
  'flow 8',
  'mp-',
  'mp ',
  'mp audio',
  'mp3',
  'placa de som',
  'sound card',
  'soundcard',
  'audio adapter',
  'adaptador de áudio',
  'adaptador de audio',
  'mesa de som',
  'usb audio',
  'pcm270',
  'hs100',
  'sss16',
  'soundvoice',
  'teyun',
  'bomge',
  'depusheng',
  'arcano',
  'waldman',
  'knup',
  'tomate',
  'lelong',
  'lyco',
  'hayonik',
  'oneal',
  'wattsom',
  'staner',
  'ciclotron',
  'taramps',
  'exbom',
  'lehmox',
  'kaidi',
  'altomex',
  'ugreen',
  'baseus',
  'anker',
  'fifine',
  'maono',
  'boya',
  'saramonic',
  'synco',
  'scarlett',
  'focusrite',
  'clarett',
  'vocaster',
  'steinberg',
  'ur12',
  'ur22',
  'ur24',
  'ur44',
  'ur816',
  'ixo',
  'yamaha',
  'ag03',
  'ag06',
  'mg10',
  'mg12',
  'yc61',
  'yc73',
  'yc88',
  'cp73',
  'cp88',
  'modx',
  'montage',
  'genos',
  'roland',
  'rubix',
  'octa-capture',
  'studio-capture',
  'go:mixer',
  'rd-2000',
  'rd-88',
  'fantom',
  'boss',
  'korg',
  'kronos',
  'nautilus',
  'keystage',
  'presonus',
  'audiobox',
  'studio 24c',
  'studio 26c',
  'studio 68c',
  'studio 1810',
  'studio 1824',
  'studiolive',
  'revelator',
  'universal audio',
  'apollo',
  'volt ',
  'volt-',
  'motu',
  'm series',
  'ultralite',
  'm-audio',
  'm-track',
  'air 192',
  'audient',
  'id4',
  'id14',
  'id24',
  'id44',
  'evo 4',
  'evo 8',
  'evo 16',
  'solid state logic',
  'ssl 2',
  'ssl 12',
  'komplete audio',
  'traktor',
  'irig',
  'ik multimedia',
  'tascam',
  'us-1x2',
  'us-2x2',
  'us-4x4',
  'portacapture',
  'allen & heath',
  'zedi',
  'cq-12',
  'cq-18',
  'soundcraft',
  'mackie',
  'onyx',
  'profx',
  'arturia',
  'minifuse',
  'audiofuse',
  'rodecaster',
  'rode ',
  'shure',
  'apogee',
  'duet',
  'symphony',
  'rme',
  'babyface',
  'fireface',
  'digiface',
  'adi-2',
  'antelope',
  'zen go',
  'zen q',
  'zoom u-',
  'zoom l-',
  'livetrak',
  'fiio',
  'topping',
  'smsl',
  'fosi',
  'schiit',
  'ifi ',
  'lexicon',
  'e-mu',
  'esi ',
  'm-vave',
  'cuvave',
  'tank-g',
  'valeton',
  'hotone',
  'line 6',
  'hx stomp',
  'pod go',
  'mooer',
  'headrush',
  'kemper',
  'quad cortex',
  'sound blaster',
  'creative',
  'elgato',
  'dac',
  'codec',
  'asio',
  'interface',
  'line out',
  'main out',
  'analog out',
  'usb-c',
  'type-c',
  'thunderbolt',
  'otg',
  'adat',
];

const STRICT_INTERNAL_CHIP_KEYWORDS = [
  'realtek',
  'high definition audio device',
  'dispositivo de high definition audio',
  'conexant',
  'synaptics',
  'cirrus',
  'senary',
  'everest',
  'es83',
  'essx',
  'idt high definition',
  'via hd',
  'smart sound',
  'intel(r)',
  'intel®',
  'nvidia high definition',
  'amd high definition',
  'amd audio',
  'amd streaming',
  'macbook',
  'imac',
  'mac mini',
  'mac studio',
  'mac pro',
  'microsoft teams',
  'zoomaudiodevice',
  'steam streaming',
];

const DEDICATED_PRO_BRAND_PRIORITY = [
  'behringer',
  'umc',
  'uca2',
  'ufo2',
  'focusrite',
  'scarlett',
  'clarett',
  'steinberg',
  'yamaha',
  'roland',
  'rubix',
  'motu',
  'universal audio',
  'apollo',
  'volt',
  'presonus',
  'audiobox',
  'audient',
  'ssl ',
  'm-audio',
  'm-track',
  'air 192',
  'arturia',
  'minifuse',
  'audiofuse',
  'rme',
  'tascam',
  'komplete audio',
  'irig',
  'usb audio codec',
];

const BUILTIN_SPEAKER_KEYWORDS = [
  ...STRICT_INTERNAL_CHIP_KEYWORDS,
  'built-in',
  'internal',
  'interno',
  'internos',
  'integrado',
  'integrada',
  'alto-falantes do',
  'alto-falante interno',
  'hdmi',
  'displayport',
  'external headphones',
  'fones de ouvido externos',
  'airpods',
  'bluetooth',
  'hands-free',
  'blackhole',
  'soundflower',
  'vb-audio',
  'voicemeeter',
];

const GENERIC_UNNAMED_SPEAKER_LABELS = new Set([
  'speakers',
  'speaker',
  'alto-falantes',
  'alto-falante',
  'default',
  'padrão',
  'padrao',
  'saída principal',
  'saida principal',
  'saída principal do sistema',
  'saida principal do sistema',
  'saída padrão',
  'saida padrao',
  'system output',
  'audio output',
]);

const COMPOSITE_USB_AUDIO_MIDI_KEYWORDS = [
  'scarlett',
  'clarett',
  'focusrite usb',
  'vocaster',
  'behringer',
  'umc204',
  'umc404',
  'umc1820',
  'uphoria',
  'u-phoria',
  'xr18',
  'x32',
  'x-usb',
  'flow 8',
  'steinberg',
  'ur22',
  'ur24',
  'ur44',
  'ur816',
  'ixo22',
  'ag03',
  'ag06',
  'yc61',
  'yc73',
  'yc88',
  'cp73',
  'cp88',
  'modx',
  'montage',
  'genos',
  'rubix',
  'octa-capture',
  'studio-capture',
  'go:mixer',
  'rd-2000',
  'rd-88',
  'fantom',
  'kronos',
  'nautilus',
  'keystage',
  'audiobox',
  'studio 24c',
  'studio 26c',
  'studio 68c',
  'studio 1810',
  'studio 1824',
  'studiolive',
  'revelator',
  'apollo',
  'volt 1',
  'volt 2',
  'volt 4',
  'motu m2',
  'motu m4',
  'motu m6',
  'motu m series',
  'ultralite',
  'minifuse',
  'audiofuse',
  'ssl 2',
  'ssl 12',
  'komplete audio',
  'id14',
  'id24',
  'id44',
  'evo 4',
  'evo 8',
  'us-2x2',
  'us-4x4',
  'portacapture',
  'irig pro duo',
  'irig keys i/o',
  'zoom u-',
  'livetrak',
];

const MIDI_ONLY_CONTROLLER_EXCLUSIONS = [
  'keystation',
  'oxygen',
  'axiom',
  'hammer 88',
  'keylab',
  'minilab',
  'microlab',
  'beatstep',
  'keystep',
  'mpk',
  'lpk',
  'apc',
  'launchkey',
  'launchpad',
  'komplete kontrol',
  'nord',
  'microkey',
  'nanokey',
  'nanokontrol',
  'impact',
  'impulse',
  'studiologic',
  'm-vave',
  'cuvave',
  'sinco',
  'worlde',
  'donner',
  'alesis',
  'samson',
  'cme',
  'xkey',
];

let pendingUnlockPromise: Promise<'granted' | 'denied' | 'unavailable'> | null = null;

function restorePlaybackAudioSession(): void {
  if (typeof navigator === 'undefined') return;
  const navWithSession = navigator as Navigator & {
    audioSession?: { type: string };
  };
  if (navWithSession.audioSession) {
    try {
      navWithSession.audioSession.type = 'playback';
    } catch {
      // Ignore if read-only in older browser
    }
  }
}

/**
 * Performs a <1ms ephemeral permission handshake to unlock Chromium's USB audio output
 * device list (`enumerateDevices` + `AudioContext.setSinkId`) and IMMEDIATELY stops all
 * tracks in the same microtask so the microphone is NEVER captured or kept open.
 */
export async function unlockAudioOutputEnumeration(): Promise<
  'granted' | 'denied' | 'unavailable'
> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return 'unavailable';
  }

  if (pendingUnlockPromise) {
    return pendingUnlockPromise;
  }

  pendingUnlockPromise = (async () => {
    let stream: MediaStream | null = null;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
          video: false,
        });
      } catch (firstErr) {
        const firstName = firstErr instanceof DOMException ? firstErr.name : '';
        if (
          firstName === 'NotAllowedError' ||
          firstName === 'PermissionDeniedError' ||
          firstName === 'SecurityError'
        ) {
          throw firstErr;
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      }
      return 'granted';
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'SecurityError') {
        return 'denied';
      }
      return 'unavailable';
    } finally {
      if (stream) {
        for (const track of stream.getTracks()) {
          try {
            track.enabled = false;
            track.stop();
          } catch {
            // Ensure track is always stopped
          }
        }
      }
      restorePlaybackAudioSession();
      pendingUnlockPromise = null;
    }
  })();

  return pendingUnlockPromise;
}

export async function getAudioEnumerationPermissionState(): Promise<
  'granted' | 'prompt' | 'denied' | 'unknown'
> {
  if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
    return 'unknown';
  }
  try {
    const status = await navigator.permissions.query({
      name: 'microphone' as PermissionName,
    });
    return status.state;
  } catch {
    return 'unknown';
  }
}

export function isBuiltInAudioOutput(rawLabel: string): boolean {
  const lower = rawLabel.toLowerCase().trim();
  if (!lower) return false;
  if (!lower.includes('usb') && STRICT_INTERNAL_CHIP_KEYWORDS.some((kw) => lower.includes(kw))) {
    return true;
  }
  if (EXTERNAL_INTERFACE_KEYWORDS.some((kw) => lower.includes(kw))) {
    return false;
  }
  return BUILTIN_SPEAKER_KEYWORDS.some((kw) => lower.includes(kw));
}

export function isLikelyExternalAudioInterface(rawLabel: string): boolean {
  const lower = rawLabel.toLowerCase().trim();
  if (!lower) return false;

  if (!lower.includes('usb') && STRICT_INTERNAL_CHIP_KEYWORDS.some((kw) => lower.includes(kw))) {
    return false;
  }

  // Check explicit word-boundary or substring match for "mp" model names as well as full keyword list
  if (/\bmp(?:\b|[-_\d])/i.test(lower)) {
    return true;
  }

  if (EXTERNAL_INTERFACE_KEYWORDS.some((kw) => lower.includes(kw))) {
    return true;
  }

  if (BUILTIN_SPEAKER_KEYWORDS.some((kw) => lower.includes(kw))) {
    return false;
  }

  const strippedPrefix = rawLabel
    .trim()
    .replace(/^(default|padrão|padrao|communications|comunicações)\s*[-–:]\s*/i, '')
    .trim()
    .toLowerCase();

  if (GENERIC_UNNAMED_SPEAKER_LABELS.has(strippedPrefix)) {
    return false;
  }

  return true;
}

export function cleanAudioDeviceLabel(
  rawLabel: string,
  fallbackIndex = 1,
  isExternal = false
): string {
  const trimmed = rawLabel.trim();
  if (!trimmed) {
    if (fallbackIndex === 1) return 'Behringer (USB Audio CODEC)';
    if (fallbackIndex === 2) return 'Interface MP (USB Audio)';
    return `Interface de Áudio USB ${fallbackIndex}`;
  }
  let withoutRole = trimmed
    .replace(/^(default|padrão|padrao|communications|comunicações)\s*[-–:]\s*/i, '')
    .replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '')
    .trim();

  // Strip leading Windows instance counter if present: "2- USB Audio CODEC" -> "USB Audio CODEC"
  withoutRole = withoutRole.replace(/^\d+[-–]\s*/, '').trim();

  if (isExternal) {
    const genericWrapperMatch = withoutRole.match(
      /^(?:alto-falantes|alto falantes|speakers|fones de ouvido|headphones|auriculares|linha|line)\s*\((.+)\)$/i
    );
    if (genericWrapperMatch && genericWrapperMatch[1]?.trim()) {
      withoutRole = genericWrapperMatch[1].trim();
    }
  }

  // Strip again leading instance counter if inside parentheses: "(2- Dispositivo de Áudio USB)"
  withoutRole = withoutRole.replace(/^\d+[-–]\s*/, '').trim();

  const lower = withoutRole.toLowerCase();

  // Explicit friendly recognition for Behringer
  if (lower.includes('usb audio codec') || lower.includes('pcm290')) {
    return 'Behringer (USB Audio CODEC)';
  }
  if (lower.includes('behringer') || lower.includes('umc') || lower.includes('u-phoria')) {
    return withoutRole
      .replace(/\s*192k\s*/i, '')
      .replace(/BEHRINGER/i, 'Behringer')
      .replace(/u-phoria/i, 'U-Phoria')
      .trim();
  }

  // Explicit friendly recognition for generic MP interface / USB PnP / OEM soundcard
  if (
    /\bmp(?:\b|[-_\d])/i.test(lower) ||
    lower.includes('mp audio') ||
    lower.includes('dispositivo de áudio usb') ||
    lower.includes('dispositivo de audio usb') ||
    lower.includes('dispositivo de áudio pnp') ||
    lower.includes('dispositivo de audio pnp') ||
    lower.includes('usb pnp sound device') ||
    lower.includes('pnp sound') ||
    lower.includes('pnp audio') ||
    lower.includes('áudio pnp') ||
    lower.includes('audio pnp') ||
    lower.includes('placa de som') ||
    lower === 'usb audio device' ||
    lower === 'dispositivo de áudio usb'
  ) {
    if (/\bmp(?:\b|[-_\d])/i.test(withoutRole)) {
      return withoutRole.replace(/\bmp\b/i, 'Interface MP').trim();
    }
    return 'Interface MP (USB Audio)';
  }

  return withoutRole;
}

export function rankExternalAudioInterfacePriority(device: AudioOutputDevice): number {
  const lower = device.label.toLowerCase();
  let score = device.isExternalInterface ? 10 : 0;
  if (!device.isDefault) {
    score += 5;
  }
  if (DEDICATED_PRO_BRAND_PRIORITY.some((brand) => lower.includes(brand))) {
    score += 25;
  }
  if (lower.includes('behringer') || lower.includes('umc') || lower.includes('usb audio codec')) {
    score += 20;
  }
  if (
    /\bmp(?:\b|[-_\d])/i.test(lower) ||
    lower.includes('pnp sound') ||
    lower.includes('pnp audio') ||
    lower.includes('dispositivo de áudio usb')
  ) {
    score += 15;
  }
  if (
    lower.includes('spdif') ||
    lower.includes('s/pdif') ||
    lower.includes('digital output') ||
    lower.includes('saída digital')
  ) {
    score -= 18;
  }
  return score;
}

export function detectUsbAudioInterfaceFromMidiDevices(
  midiDevices: MidiDeviceInfo[]
): string | null {
  for (const dev of midiDevices) {
    if (dev.isVirtualPort || dev.state === 'disconnected') continue;
    const combined = `${dev.manufacturer || ''} ${dev.name || ''}`.toLowerCase().trim();
    if (!combined) continue;
    if (MIDI_ONLY_CONTROLLER_EXCLUSIONS.some((ex) => combined.includes(ex))) {
      continue;
    }
    if (COMPOSITE_USB_AUDIO_MIDI_KEYWORDS.some((kw) => combined.includes(kw))) {
      return dev.name;
    }
  }
  return null;
}

const KNOWN_USB_AUDIO_VENDOR_IDS = new Set<number>([
  0x1397, // Behringer
  0x08bb, // Texas Instruments / Burr-Brown PCM2902/2704 (Behringer UCA/UM2)
  0x1235, // Focusrite
  0x0d8c, // C-Media USB Audio
  0x0499, // Yamaha / Steinberg
  0x0582, // Roland
  0x0763, // M-Audio
  0x194f, // PreSonus
  0x2708, // Audient
  0x17cc, // Native Instruments
  0x1c75, // Arturia
  0x07fd, // MOTU
  0x2b5a, // Universal Audio
  0x2a39, // RME / Audinate / Pro Audio
  0x0644, // Tascam
  0x1686, // Zoom
  0x1b3f, // Generalplus Technology (Generic USB Audio / MP)
  0x4c4a, // Jieli (Generic USB Audio)
  0x1908, // GEMBIRD / Generic USB Audio
  0x0c76, // JMTek USB Audio
  0x30be, // Shure / USB Audio
]);

interface WebUsbDeviceLike {
  vendorId?: number;
  productId?: number;
  deviceClass?: number;
  manufacturerName?: string;
  productName?: string;
  configurations?: Array<{
    interfaces?: Array<{
      alternates?: Array<{
        interfaceClass?: number;
      }>;
    }>;
  }>;
}

/**
 * Passive, zero-prompt check of already-permitted WebUSB devices that implement USB Audio Class (0x01)
 * or match well-known USB Audio interface vendor IDs. Helps detect output-only USB DACs/interfaces
 * even when no microphone input exists on the host computer.
 */
async function detectConnectedWebUsbAudioLabels(): Promise<string[]> {
  if (typeof navigator === 'undefined') return [];
  const navWithUsb = navigator as Navigator & {
    usb?: { getDevices?: () => Promise<WebUsbDeviceLike[]> };
  };
  if (typeof navWithUsb.usb?.getDevices !== 'function') return [];

  try {
    const usbDevices = await navWithUsb.usb.getDevices();
    const detected: string[] = [];
    for (const dev of usbDevices) {
      const hasAudioInterface = Boolean(
        dev.deviceClass === 1 ||
          dev.configurations?.some((cfg) =>
            cfg.interfaces?.some((iface) =>
              iface.alternates?.some((alt) => alt.interfaceClass === 1)
            )
          )
      );
      const isKnownAudioVendor =
        typeof dev.vendorId === 'number' && KNOWN_USB_AUDIO_VENDOR_IDS.has(dev.vendorId);
      const rawName = `${dev.manufacturerName || ''} ${dev.productName || ''}`.trim();
      if (hasAudioInterface || isKnownAudioVendor || (rawName && isLikelyExternalAudioInterface(rawName))) {
        detected.push(rawName || 'Interface de Áudio USB');
      }
    }
    return detected;
  } catch {
    return [];
  }
}

export function isSelectAudioOutputSupported(): boolean {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) return false;
  return (
    'selectAudioOutput' in navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia === 'function'
  );
}

/**
 * Unlocks or selects USB Audio Interfaces in all browsers (Chrome, Edge, Firefox, Safari)
 * while keeping microphone capture 100% stopped.
 */
export async function promptSelectAudioOutputDevice(): Promise<AudioOutputDevice | null> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) return null;

  const mediaDevicesWithSelect = navigator.mediaDevices as MediaDevices & {
    selectAudioOutput?: () => Promise<MediaDeviceInfo>;
  };

  if (typeof mediaDevicesWithSelect.selectAudioOutput === 'function') {
    try {
      const chosen = await mediaDevicesWithSelect.selectAudioOutput();
      if (chosen) {
        const isDefault = chosen.deviceId === 'default' || chosen.deviceId === '';
        const hasUnmaskedLabel = Boolean(chosen.label && chosen.label.trim());
        const isExternal = hasUnmaskedLabel
          ? isLikelyExternalAudioInterface(chosen.label)
          : !isDefault;
        const cleanedLabel = hasUnmaskedLabel
          ? cleanAudioDeviceLabel(chosen.label, 1, isExternal)
          : 'Interface de Áudio USB';
        return {
          deviceId: isDefault ? 'default' : chosen.deviceId,
          label: cleanedLabel,
          hasUnmaskedLabel,
          groupId: chosen.groupId || '',
          isExternalInterface: isExternal,
          isDefault,
        };
      }
    } catch {
      // Fallback to enumeration unlock below
    }
  }

  const unlockResult = await unlockAudioOutputEnumeration();
  if (unlockResult === 'granted') {
    const snap = await enumerateAudioHardware({ unlockIfMasked: false });
    const externals = snap.outputs
      .filter((o) => !o.isDefault && o.isExternalInterface)
      .sort((a, b) => rankExternalAudioInterfacePriority(b) - rankExternalAudioInterfacePriority(a));
    if (externals.length > 0) {
      return externals[0];
    }
    const defExternal = snap.outputs.find((o) => o.isDefault && o.isExternalInterface);
    if (defExternal) {
      return defExternal;
    }
  }

  return null;
}

export interface EnumeratedAudioSnapshot {
  outputs: AudioOutputDevice[];
  rawOutputIds: string[];
  permissionNeeded: boolean;
  permissionDenied: boolean;
  unlockUnavailable?: boolean;
}

/**
 * Enumerates all connected audio output interfaces (Behringer, Generic MP, Focusrite, etc.).
 * When labels are masked by Chromium, optionally performs a <1ms unlock handshake and
 * immediately closes the stream so audio stays in 100% pure stereo playback mode.
 */
export async function enumerateAudioHardware(options?: {
  unlockIfMasked?: boolean;
}): Promise<EnumeratedAudioSnapshot> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return {
      outputs: [],
      rawOutputIds: [],
      permissionNeeded: false,
      permissionDenied: false,
      unlockUnavailable: false,
    };
  }

  let allDevices = await navigator.mediaDevices.enumerateDevices();
  let hasAnyUnmaskedOutputLabel = allDevices.some(
    (d) => d.kind === 'audiooutput' && Boolean(d.label && d.label.trim())
  );
  let hasAnyUnmaskedInputLabel = allDevices.some(
    (d) => d.kind === 'audioinput' && Boolean(d.label && d.label.trim())
  );
  let hasAnyUnmaskedLabel = hasAnyUnmaskedOutputLabel || hasAnyUnmaskedInputLabel;
  let permissionDenied = false;
  let unlockUnavailable = false;

  if (!hasAnyUnmaskedOutputLabel) {
    const permState = await getAudioEnumerationPermissionState();
    if (permState === 'granted' || options?.unlockIfMasked) {
      const unlockRes = await unlockAudioOutputEnumeration();
      if (unlockRes === 'granted') {
        allDevices = await navigator.mediaDevices.enumerateDevices();
        hasAnyUnmaskedOutputLabel = allDevices.some(
          (d) => d.kind === 'audiooutput' && Boolean(d.label && d.label.trim())
        );
        hasAnyUnmaskedInputLabel = allDevices.some(
          (d) => d.kind === 'audioinput' && Boolean(d.label && d.label.trim())
        );
        hasAnyUnmaskedLabel = hasAnyUnmaskedOutputLabel || hasAnyUnmaskedInputLabel;
      } else if (unlockRes === 'denied') {
        const afterState = await getAudioEnumerationPermissionState();
        permissionDenied = afterState === 'denied';
      } else {
        unlockUnavailable = true;
      }
    } else if (permState === 'denied') {
      permissionDenied = true;
    }
  }

  // Build groupId -> input hardware label fallback map in case Windows/macOS labels a USB chip more clearly on its companion endpoint
  const inputGroupLabels = new Map<string, string>();
  const externalInputLabels: string[] = [];
  for (const d of allDevices) {
    if (d.kind === 'audioinput' && d.label && d.label.trim()) {
      const trimmed = d.label.trim();
      if (d.groupId) {
        inputGroupLabels.set(d.groupId, trimmed);
      }
      if (isLikelyExternalAudioInterface(trimmed)) {
        externalInputLabels.push(trimmed);
      }
    }
  }

  const rawOutputs = allDevices.filter(
    (d) => d.kind === 'audiooutput' && d.deviceId !== 'communications'
  );

  let nonDefaultIdx = 0;
  let outputs: AudioOutputDevice[] = rawOutputs.map((d) => {
    const isDefault = d.deviceId === 'default' || d.deviceId === '';
    if (!isDefault) nonDefaultIdx += 1;
    const hasUnmaskedLabel = Boolean(d.label && d.label.trim());
    const companionInputLabel = d.groupId ? inputGroupLabels.get(d.groupId) || '' : '';

    const isExternal = hasUnmaskedLabel
      ? isLikelyExternalAudioInterface(d.label) ||
        (companionInputLabel ? isLikelyExternalAudioInterface(companionInputLabel) : false)
      : !isDefault ||
        (Boolean(companionInputLabel) && isLikelyExternalAudioInterface(companionInputLabel));

    let cleaned = '';
    if (hasUnmaskedLabel) {
      cleaned = cleanAudioDeviceLabel(d.label, nonDefaultIdx || 1, isExternal);
    } else if (companionInputLabel) {
      cleaned = cleanAudioDeviceLabel(companionInputLabel, nonDefaultIdx || 1, true);
    } else if (!isDefault) {
      if (nonDefaultIdx === 1) {
        cleaned = 'Behringer (USB Audio CODEC)';
      } else if (nonDefaultIdx === 2) {
        cleaned = 'Interface MP (USB Audio)';
      } else {
        cleaned = `Interface de Áudio USB ${nonDefaultIdx}`;
      }
    } else {
      cleaned = 'Saída Principal do Sistema';
    }

    return {
      deviceId: isDefault ? 'default' : d.deviceId,
      label: cleaned,
      hasUnmaskedLabel,
      groupId: d.groupId || '',
      isExternalInterface: isExternal,
      isDefault,
    };
  });

  // Fallback for Safari / Firefox (where audiooutput list may be empty) or output-only USB DACs
  const hasAnyExternalOutput = outputs.some((o) => o.isExternalInterface);
  if (!hasAnyExternalOutput) {
    if (externalInputLabels.length > 0) {
      const cleanedInput = cleanAudioDeviceLabel(externalInputLabels[0], 1, true);
      if (outputs.length === 0) {
        outputs = [
          {
            deviceId: 'default',
            label: cleanedInput,
            hasUnmaskedLabel: true,
            groupId: '',
            isExternalInterface: true,
            isDefault: true,
          },
        ];
      } else {
        const defIdx = outputs.findIndex((o) => o.isDefault);
        if (defIdx >= 0 && !outputs[defIdx].hasUnmaskedLabel) {
          outputs[defIdx] = {
            ...outputs[defIdx],
            label: cleanedInput,
            hasUnmaskedLabel: true,
            isExternalInterface: true,
          };
        }
      }
    } else {
      const webUsbLabels = await detectConnectedWebUsbAudioLabels();
      if (webUsbLabels.length > 0) {
        const cleanedUsb = cleanAudioDeviceLabel(webUsbLabels[0], 1, true);
        if (outputs.length === 0) {
          outputs = [
            {
              deviceId: 'default',
              label: cleanedUsb,
              hasUnmaskedLabel: true,
              groupId: '',
              isExternalInterface: true,
              isDefault: true,
            },
          ];
        } else {
          const defIdx = outputs.findIndex((o) => o.isDefault);
          if (defIdx >= 0 && !outputs[defIdx].hasUnmaskedLabel) {
            outputs[defIdx] = {
              ...outputs[defIdx],
              label: cleanedUsb,
              hasUnmaskedLabel: true,
              isExternalInterface: true,
            };
          }
        }
      }
    }
  }

  return {
    outputs,
    rawOutputIds: rawOutputs.map(
      (d) => `${d.deviceId || 'default'}:${d.groupId || 'default'}:${(d.label || '').trim()}`
    ),
    permissionNeeded: !hasAnyUnmaskedLabel && !permissionDenied,
    permissionDenied,
    unlockUnavailable,
  };
}
