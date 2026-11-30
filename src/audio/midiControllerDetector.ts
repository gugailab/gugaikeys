import { midiToNoteName } from '../data/factoryPatches';
import {
  AssignableControlId,
  MidiAssignmentMap,
  MidiBinding,
  MidiDeviceInfo,
} from '../types/audio';

const OS_DUMMY_MIDI_PORT_KEYWORDS = [
  'midi through',
  'microsoft gs wavetable',
];

const VIRTUAL_BRIDGE_PORT_KEYWORDS = [
  ...OS_DUMMY_MIDI_PORT_KEYWORDS,
  'iac driver',
  'driver iac',
  'apple inc. iac',
  'gerenciador iac',
  'loopmidi',
  'virtual midi',
  'network session',
  'rtpmidi',
];

const KEYBOARD_CONTROLLER_KEYWORDS = [
  'key',
  'piano',
  'stage',
  'electro',
  'lead',
  'wave',
  'organ',
  'synth',
  'pad',
  'kontrol',
  'launch',
  'mpk',
  'lpk',
  'apc',
  'oxygen',
  'hammer',
  'axiom',
  'code ',
  'impact',
  'impulse',
  'sl73',
  'sl88',
  'numa',
  'yc61',
  'yc73',
  'yc88',
  'cp73',
  'cp88',
  'ck61',
  'ck88',
  'modx',
  'montage',
  'motif',
  'mx49',
  'mx61',
  'mx88',
  'psr',
  'dgx',
  'genos',
  'p-125',
  'p-225',
  'p-515',
  'p-525',
  'rd-2000',
  'rd-88',
  'fantom',
  'juno',
  'jupiter',
  'fp-',
  'go:keys',
  'go:piano',
  'a-49',
  'a-88',
  'a-300',
  'a-500',
  'a-800',
  'kronos',
  'nautilus',
  'kross',
  'krome',
  'sv-1',
  'sv-2',
  'privia',
  'casiotone',
  'px-',
  'ct-s',
  'kurzweil',
  'nord',
  'm-vave',
  'cuvave',
  'sinco',
  'worlde',
  'donner',
  'nektar',
  'alesis',
  'samson',
  'cme',
  'xkey',
  'umx',
  'swing',
  'motor 49',
  'motor 61',
  'u-control',
];

const DESKTOP_AUDIO_INTERFACE_MIDI_KEYWORDS = [
  'scarlett',
  'clarett',
  'focusrite usb',
  'vocaster',
  'umc204',
  'umc404',
  'umc1820',
  'uphoria',
  'xr18',
  'x32',
  'x-usb',
  'ur22',
  'ur24',
  'ur44',
  'ur816',
  'ixo22',
  'rubix',
  'octa-capture',
  'studio-capture',
  'motu m2',
  'motu m4',
  'motu m6',
  'motu m series',
  'ultralite',
  'audiobox',
  'studio 24c',
  'studio 26c',
  'studio 68c',
  'studio 1810',
  'studio 1824',
  'volt 1',
  'volt 2',
  'volt 4',
  'apollo',
  'minifuse',
  'audiofuse',
  'ssl 2',
  'ssl 12',
  'komplete audio',
  'us-2x2',
  'us-4x4',
  'irig pro duo',
  'zoom u-',
];

export function cleanMidiControllerName(
  rawName?: string | null,
  manufacturer?: string | null
): string {
  const name = (rawName || '').trim();
  const mfg = (manufacturer || '').trim();
  if (!name && !mfg) return 'Controlador MIDI USB';
  if (!name) return mfg;
  const cleaned = name
    .replace(/\s*\((?:usb\s*midi|midi\s*in|porta?\s*\d+)\)\s*$/i, '')
    .replace(/\s*(?:midi\s*in|usb\s*midi|midi)\s*\d*\s*$/i, '')
    .replace(/\s*port\s*\d+\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const baseName = cleaned || name;
  if (
    mfg &&
    !baseName.toLowerCase().includes(mfg.toLowerCase()) &&
    !mfg.toLowerCase().includes('microsoft') &&
    !mfg.toLowerCase().includes('generic') &&
    mfg.length <= 18
  ) {
    return `${mfg} ${baseName}`.trim();
  }
  return baseName;
}

export function isOsDummyMidiPort(rawName?: string | null): boolean {
  const lower = (rawName || '').toLowerCase();
  if (!lower) return false;
  return OS_DUMMY_MIDI_PORT_KEYWORDS.some((kw) => lower.includes(kw));
}

export function isVirtualMidiPort(rawName?: string | null): boolean {
  const lower = (rawName || '').toLowerCase();
  if (!lower) return false;
  return VIRTUAL_BRIDGE_PORT_KEYWORDS.some((kw) => lower.includes(kw));
}

export function isAudioInterfaceAuxiliaryMidiPort(
  rawName?: string | null,
  manufacturer?: string | null
): boolean {
  const combined = `${manufacturer || ''} ${rawName || ''}`.toLowerCase().trim();
  if (!combined) return false;
  if (KEYBOARD_CONTROLLER_KEYWORDS.some((kw) => combined.includes(kw))) {
    return false;
  }
  return DESKTOP_AUDIO_INTERFACE_MIDI_KEYWORDS.some((kw) => combined.includes(kw));
}

export function resolveActiveControllerName(
  devices: MidiDeviceInfo[],
  selectedDeviceId: string
): string | null {
  const connected = devices.filter((d) => d.state !== 'disconnected');
  if (connected.length === 0) return null;

  if (selectedDeviceId !== 'all') {
    const exact = connected.find((d) => d.id === selectedDeviceId);
    if (exact) return exact.name;
  }

  // 1. Dedicated USB MIDI Keyboard / Controller (prefers ports with open connection)
  const openDedicated = connected.find(
    (d) => !d.isVirtualPort && !d.isAudioInterfaceMidiPort && d.connection === 'open'
  );
  if (openDedicated) return openDedicated.name;

  const anyDedicated = connected.find(
    (d) => !d.isVirtualPort && !d.isAudioInterfaceMidiPort
  );
  if (anyDedicated) return anyDedicated.name;

  // 2. Physical MIDI Input Port on a connected Audio/MIDI Interface (5-pin DIN / composite USB)
  const physicalInterfaceMidi = connected.find((d) => !d.isVirtualPort);
  if (physicalInterfaceMidi) return physicalInterfaceMidi.name;

  // 3. Active user bridge port (e.g. loopMIDI / rtpMIDI / IAC), excluding OS dummy Midi Through
  const userBridgePort = connected.find((d) => !isOsDummyMidiPort(d.name));
  return userBridgePort ? userBridgePort.name : null;
}

export interface ParsedChannelMidiMessage {
  command: number; // 0x80, 0x90, 0xA0, 0xB0, 0xC0, 0xD0, 0xE0
  channel: number; // 1..16
  d1: number;
  d2: number;
}

export interface ParsedMidiPacketResult {
  messages: ParsedChannelMidiMessage[];
  sawActiveSignal: boolean;
}

/**
 * Full MIDI 1.0 stream parser supporting:
 * - Multiple concatenated MIDI messages in a single USB-MIDI MIDIMessageEvent packet (chords, pedal + note)
 * - MIDI Running Status
 * - Inline System Real-Time bytes (0xF8..0xFF, e.g. 0xFE Active Sensing) without dropping notes in the same packet
 * - Safe skipping of SysEx (0xF0..0xF7) and System Common messages
 */
export function parseMidiStreamPacket(
  data: Uint8Array,
  runningStatusState: { status: number; inSysex: boolean }
): ParsedMidiPacketResult {
  const messages: ParsedChannelMidiMessage[] = [];
  let sawActiveSignal = false;
  const len = data.length;
  let i = 0;

  while (i < len) {
    const byte = data[i];

    // System Real-Time (0xF8..0xFF) are single-byte and can appear ANYWHERE (even mid-message!)
    // without altering Running Status.
    if (byte >= 0xf8) {
      if (byte === 0xfe || byte === 0xf8 || byte === 0xfa || byte === 0xfb || byte === 0xfc) {
        sawActiveSignal = true;
      }
      i += 1;
      continue;
    }

    if (runningStatusState.inSysex) {
      if (byte === 0xf7) {
        runningStatusState.inSysex = false;
      }
      i += 1;
      continue;
    }

    // System Common (0xF0..0xF7) clears Running Status
    if (byte >= 0xf0) {
      runningStatusState.status = 0;
      if (byte === 0xf0) {
        runningStatusState.inSysex = true;
        i += 1;
      } else if (byte === 0xf1 || byte === 0xf3) {
        i += 2;
      } else if (byte === 0xf2) {
        i += 3;
      } else {
        i += 1;
      }
      continue;
    }

    let statusByte = 0;
    if ((byte & 0x80) !== 0) {
      statusByte = byte;
      runningStatusState.status = statusByte;
      i += 1;
    } else if (runningStatusState.status >= 0x80 && runningStatusState.status < 0xf0) {
      statusByte = runningStatusState.status;
    } else {
      i += 1;
      continue;
    }

    const command = statusByte & 0xf0;
    const channel = (statusByte & 0x0f) + 1;
    const neededDataBytes = command === 0xc0 || command === 0xd0 ? 1 : 2;

    const collected: number[] = [];
    while (i < len && collected.length < neededDataBytes) {
      const nextByte = data[i];
      if (nextByte >= 0xf8) {
        if (nextByte === 0xfe || nextByte === 0xf8) {
          sawActiveSignal = true;
        }
        i += 1;
        continue;
      }
      if ((nextByte & 0x80) !== 0) {
        // Unexpected new status byte aborted incomplete message; re-process status byte on next iteration
        break;
      }
      collected.push(nextByte & 0x7f);
      i += 1;
    }

    if (collected.length === neededDataBytes) {
      sawActiveSignal = true;
      messages.push({
        command,
        channel,
        d1: collected[0],
        d2: neededDataBytes === 2 ? collected[1] : 0,
      });
    }
  }

  return { messages, sawActiveSignal };
}

interface MinimalWebUsbEndpoint {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
  packetSize?: number;
}

interface MinimalWebUsbAlternate {
  alternateSetting: number;
  interfaceClass: number;
  interfaceSubclass: number;
  endpoints?: MinimalWebUsbEndpoint[];
}

interface MinimalWebUsbInterface {
  interfaceNumber: number;
  alternate?: MinimalWebUsbAlternate;
  alternates?: MinimalWebUsbAlternate[];
}

interface MinimalWebUsbConfiguration {
  configurationValue: number;
  interfaces?: MinimalWebUsbInterface[];
}

interface MinimalWebUsbDevice {
  vendorId: number;
  productId: number;
  deviceClass?: number;
  manufacturerName?: string;
  productName?: string;
  serialNumber?: string;
  opened?: boolean;
  configuration?: MinimalWebUsbConfiguration | null;
  configurations?: MinimalWebUsbConfiguration[];
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (configurationValue: number) => Promise<void>;
  claimInterface: (interfaceNumber: number) => Promise<void>;
  releaseInterface: (interfaceNumber: number) => Promise<void>;
  selectAlternateInterface?: (interfaceNumber: number, alternateSetting: number) => Promise<void>;
  transferIn: (
    endpointNumber: number,
    length: number
  ) => Promise<{ status?: string; data?: DataView }>;
}

interface NavigatorWithWebUsbAndHid {
  usb?: {
    getDevices?: () => Promise<MinimalWebUsbDevice[]>;
    requestDevice?: (options: {
      filters: Array<Record<string, number>>;
    }) => Promise<MinimalWebUsbDevice>;
  };
  hid?: {
    getDevices?: () => Promise<
      Array<{
        vendorId: number;
        productId: number;
        productName?: string;
      }>
    >;
  };
}

const PAIRED_USB_MIDI_STORAGE_KEY = 'gugai_paired_usb_midi_v1';

/**
 * Known USB Vendor IDs (VID) for MIDI Keyboards, Stage Pianos, Pad Controllers & USB-MIDI Cables.
 */
const KNOWN_USB_MIDI_VENDORS: Record<number, string> = {
  0x0ffc: 'Nord (Clavia)',
  0x0763: 'M-Audio',
  0x1c75: 'Arturia',
  0x09e8: 'AKAI Professional',
  0x0944: 'KORG',
  0x07cf: 'Casio',
  0x2467: 'Nektar',
  0x1f38: 'Kurzweil',
  0x1a7c: 'Studiologic',
  0x13b2: 'Alesis',
  0x17a0: 'Samson',
  0x2320: 'CME',
  0x0a67: 'Medeli / Controlador MIDI',
  0x4353: 'M-VAVE / Sinco',
  0x0cf2: 'Worlde',
  0x15ca: 'Cabo USB-MIDI',
  0x2af4: 'ROLI',
  0x0499: 'Yamaha',
  0x0582: 'Roland',
  0x1235: 'Novation',
  0x17cc: 'Native Instruments',
  0x1963: 'IK Multimedia',
};

const KNOWN_USB_MIDI_MODELS: Record<string, string> = {
  '1a86:752d': 'Cabo USB2.0-MIDI (CH345)',
  '15ca:0101': 'Interface USB-MIDI',
  '0cf2:6250': 'Worlde USB MIDI Controller',
  '4353:4b4d': 'M-VAVE Controlador MIDI USB',
};

function formatHex4(val: number): string {
  return val.toString(16).toUpperCase().padStart(4, '0');
}

function loadRememberedUsbMidiKeys(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(PAIRED_USB_MIDI_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return new Set(parsed.filter((x): x is string => typeof x === 'string'));
    }
  } catch {
    // Ignore storage error
  }
  return new Set();
}

function saveRememberedUsbMidiKey(vid: number, pid: number): void {
  if (typeof window === 'undefined') return;
  try {
    const current = loadRememberedUsbMidiKeys();
    current.add(`${formatHex4(vid)}:${formatHex4(pid)}`);
    window.localStorage.setItem(
      PAIRED_USB_MIDI_STORAGE_KEY,
      JSON.stringify(Array.from(current))
    );
  } catch {
    // Ignore storage error
  }
}

function getWebUsb(): NavigatorWithWebUsbAndHid['usb'] | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as unknown as NavigatorWithWebUsbAndHid).usb;
}

function getWebHid(): NavigatorWithWebUsbAndHid['hid'] | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as unknown as NavigatorWithWebUsbAndHid).hid;
}

export function isWebUsbMidiSupported(): boolean {
  const usb = getWebUsb();
  return Boolean(usb && typeof usb.requestDevice === 'function');
}

interface UsbDescriptorInspection {
  hasAudioStreaming: boolean;
  hasMidiStreaming: boolean;
  hasVendorSpecific: boolean;
  isNonMusicPeripheral: boolean;
}

function inspectUsbDeviceDescriptors(dev: MinimalWebUsbDevice): UsbDescriptorInspection {
  let hasAudioStreaming = false;
  let hasMidiStreaming = false;
  let hasVendorSpecific = false;
  let isNonMusicPeripheral = false;

  const configs: MinimalWebUsbConfiguration[] =
    dev.configurations && dev.configurations.length > 0
      ? dev.configurations
      : dev.configuration
      ? [dev.configuration]
      : [];

  for (const cfg of configs) {
    for (const iface of cfg.interfaces || []) {
      const alts: MinimalWebUsbAlternate[] =
        iface.alternates && iface.alternates.length > 0
          ? iface.alternates
          : iface.alternate
          ? [iface.alternate]
          : [];
      for (const alt of alts) {
        if (alt.interfaceClass === 0x01) {
          if (alt.interfaceSubclass === 0x02) {
            hasAudioStreaming = true;
          } else if (alt.interfaceSubclass === 0x03) {
            hasMidiStreaming = true;
          }
        } else if (alt.interfaceClass === 0xff || alt.interfaceClass === 0xfe) {
          hasVendorSpecific = true;
        } else if (
          alt.interfaceClass === 0x08 ||
          alt.interfaceClass === 0x09 ||
          alt.interfaceClass === 0x0e ||
          alt.interfaceClass === 0x07 ||
          alt.interfaceClass === 0xe0
        ) {
          isNonMusicPeripheral = true;
        }
      }
    }
  }

  return {
    hasAudioStreaming,
    hasMidiStreaming,
    hasVendorSpecific,
    isNonMusicPeripheral,
  };
}

function isUsbDeviceMidiController(
  dev: MinimalWebUsbDevice,
  rememberedKeys: Set<string>,
  userExplicitlySelected = false
): { isMidi: boolean; isAuxAudioInterfaceMidi: boolean } {
  const vidPidLower = `${dev.vendorId.toString(16).padStart(4, '0')}:${dev.productId
    .toString(16)
    .padStart(4, '0')}`.toLowerCase();
  const vidPidUpper = vidPidLower.toUpperCase();
  const combinedName = `${dev.manufacturerName || ''} ${dev.productName || ''}`
    .toLowerCase()
    .trim();
  const hasKeyboardOrMidiKeyword =
    combinedName.includes('midi') ||
    KEYBOARD_CONTROLLER_KEYWORDS.some((kw) => combinedName.includes(kw));

  const desc = inspectUsbDeviceDescriptors(dev);

  // 1. Standard USB MIDI Streaming Class (0x01 / 0x03) — covers >95% of USB MIDI keyboards & composite ports
  if (desc.hasMidiStreaming) {
    const isAuxAudioInterfaceMidi =
      desc.hasAudioStreaming &&
      !KEYBOARD_CONTROLLER_KEYWORDS.some((kw) => combinedName.includes(kw)) &&
      isAudioInterfaceAuxiliaryMidiPort(dev.productName, dev.manufacturerName);
    return { isMidi: true, isAuxAudioInterfaceMidi };
  }

  // 2. Pure Audio-Only Interface (has 0x01/0x02 AudioStreaming DAC/ADC, NO 0x01/0x03 MIDI, not a keyboard)
  if (
    desc.hasAudioStreaming &&
    !hasKeyboardOrMidiKeyword &&
    !rememberedKeys.has(vidPidUpper) &&
    !userExplicitlySelected
  ) {
    return { isMidi: false, isAuxAudioInterfaceMidi: false };
  }

  // 3. Exact known USB-MIDI cable/controller VID:PID or user-remembered USB MIDI pairing
  if (KNOWN_USB_MIDI_MODELS[vidPidLower] || rememberedKeys.has(vidPidUpper)) {
    return { isMidi: true, isAuxAudioInterfaceMidi: false };
  }

  // 4. Known dedicated MIDI keyboard / controller USB Vendor IDs (e.g. Vendor-Specific 0xFF Roland/Yamaha/M-Audio/Nord/Casio)
  if (KNOWN_USB_MIDI_VENDORS[dev.vendorId] && !desc.hasAudioStreaming) {
    if (
      (dev.vendorId === 0x1235 || dev.vendorId === 0x17cc) &&
      DESKTOP_AUDIO_INTERFACE_MIDI_KEYWORDS.some((kw) => combinedName.includes(kw))
    ) {
      return { isMidi: false, isAuxAudioInterfaceMidi: false };
    }
    return { isMidi: true, isAuxAudioInterfaceMidi: false };
  }

  // 5. Name explicitly identifies a MIDI controller or keyboard
  if (hasKeyboardOrMidiKeyword && !desc.isNonMusicPeripheral) {
    return {
      isMidi: true,
      isAuxAudioInterfaceMidi: isAudioInterfaceAuxiliaryMidiPort(
        dev.productName,
        dev.manufacturerName
      ),
    };
  }

  // 6. User explicitly selected this USB device in the MIDI Controller USB picker
  if (
    userExplicitlySelected &&
    !desc.isNonMusicPeripheral &&
    dev.vendorId !== 0x08bb &&
    dev.vendorId !== 0x0d8c
  ) {
    return { isMidi: true, isAuxAudioInterfaceMidi: false };
  }

  return { isMidi: false, isAuxAudioInterfaceMidi: false };
}

function formatWebUsbMidiLabel(dev: {
  vendorId: number;
  productId: number;
  manufacturerName?: string;
  productName?: string;
}): string {
  const vidPidLower = `${dev.vendorId.toString(16).padStart(4, '0')}:${dev.productId
    .toString(16)
    .padStart(4, '0')}`.toLowerCase();

  if (KNOWN_USB_MIDI_MODELS[vidPidLower] && !dev.productName?.trim()) {
    return KNOWN_USB_MIDI_MODELS[vidPidLower];
  }

  const rawProd = (dev.productName || '').trim();
  const rawMfg = (dev.manufacturerName || '').trim();
  const knownBrand = KNOWN_USB_MIDI_VENDORS[dev.vendorId];

  if (rawProd) {
    return cleanMidiControllerName(rawProd, rawMfg || knownBrand || '');
  }

  if (knownBrand) {
    return `${knownBrand} USB MIDI`;
  }

  if (rawMfg) {
    return `${rawMfg} USB MIDI`;
  }

  return `Controlador MIDI USB (${formatHex4(dev.vendorId)}:${formatHex4(dev.productId)})`;
}

/**
 * Passively enumerates all paired USB & HID MIDI controllers WITHOUT calling claimInterface(0x01)
 * and WITHOUT requesting microphone access.
 */
export async function enumerateWebUsbMidiDevices(): Promise<MidiDeviceInfo[]> {
  const results: MidiDeviceInfo[] = [];
  const seenKeys = new Set<string>();
  const rememberedKeys = loadRememberedUsbMidiKeys();

  const usb = getWebUsb();
  if (usb?.getDevices) {
    try {
      const usbDevices = await usb.getDevices();
      let idx = 0;
      for (const dev of usbDevices) {
        const classification = isUsbDeviceMidiController(dev, rememberedKeys, false);
        if (!classification.isMidi) continue;

        idx += 1;
        const serialPart = dev.serialNumber ? dev.serialNumber.trim() : `${idx}`;
        const dedupeKey = `${dev.vendorId}:${dev.productId}:${serialPart}`;
        if (seenKeys.has(dedupeKey)) continue;
        seenKeys.add(dedupeKey);

        const label = formatWebUsbMidiLabel(dev);
        results.push({
          id: `usb-midi:${formatHex4(dev.vendorId)}:${formatHex4(dev.productId)}:${idx}`,
          name: label,
          manufacturer: dev.manufacturerName || KNOWN_USB_MIDI_VENDORS[dev.vendorId] || '',
          state: 'connected',
          connection: 'open',
          portOpenError: false,
          isVirtualPort: false,
          isAudioInterfaceMidiPort: classification.isAuxAudioInterfaceMidi,
        });
      }
    } catch {
      // Ignore if WebUSB is unavailable
    }
  }

  const hid = getWebHid();
  if (hid?.getDevices) {
    try {
      const hidDevices = await hid.getDevices();
      let hidIdx = 0;
      for (const dev of hidDevices) {
        const prodLower = (dev.productName || '').toLowerCase();
        const vidPidUpper = `${formatHex4(dev.vendorId)}:${formatHex4(dev.productId)}`;
        const isMidiHid =
          rememberedKeys.has(vidPidUpper) ||
          Boolean(KNOWN_USB_MIDI_VENDORS[dev.vendorId]) ||
          prodLower.includes('midi') ||
          KEYBOARD_CONTROLLER_KEYWORDS.some((kw) => prodLower.includes(kw));
        if (!isMidiHid) continue;

        const alreadyInUsb = results.some((r) =>
          r.id.startsWith(`usb-midi:${formatHex4(dev.vendorId)}:${formatHex4(dev.productId)}:`)
        );
        if (alreadyInUsb) continue;

        hidIdx += 1;
        const label = formatWebUsbMidiLabel(dev);
        results.push({
          id: `hid-midi:${formatHex4(dev.vendorId)}:${formatHex4(dev.productId)}:${hidIdx}`,
          name: label,
          manufacturer: KNOWN_USB_MIDI_VENDORS[dev.vendorId] || '',
          state: 'connected',
          connection: 'open',
          portOpenError: false,
          isVirtualPort: false,
          isAudioInterfaceMidiPort: false,
        });
      }
    } catch {
      // Ignore if WebHID is blocked by iframe policy
    }
  }

  return results;
}

export async function detectPairedWebUsbMidiControllerName(): Promise<string | null> {
  const usbDevices = await enumerateWebUsbMidiDevices();
  return resolveActiveControllerName(usbDevices, 'all');
}

/**
 * Prompts user to select their connected USB MIDI Controller using unrestricted `filters: []`
 * so EVERY USB controller / USB-MIDI cable on Windows, macOS, or Linux appears in the picker.
 */
export async function promptPairUsbMidiController(): Promise<MidiDeviceInfo | null> {
  const usb = getWebUsb();
  if (!usb?.requestDevice) return null;

  try {
    const dev = await usb.requestDevice({ filters: [] });
    if (!dev) return null;

    const rememberedKeys = loadRememberedUsbMidiKeys();
    const classification = isUsbDeviceMidiController(dev, rememberedKeys, true);
    if (!classification.isMidi) {
      // User picked a pure audio-only device with zero MIDI capability; still let audio detector pick it up
      return null;
    }

    saveRememberedUsbMidiKey(dev.vendorId, dev.productId);
    const label = formatWebUsbMidiLabel(dev);
    return {
      id: `usb-midi:${formatHex4(dev.vendorId)}:${formatHex4(dev.productId)}:1`,
      name: label,
      manufacturer: dev.manufacturerName || KNOWN_USB_MIDI_VENDORS[dev.vendorId] || '',
      state: 'connected',
      connection: 'open',
      portOpenError: false,
      isVirtualPort: false,
      isAudioInterfaceMidiPort: classification.isAuxAudioInterfaceMidi,
    };
  } catch {
    return null;
  }
}

function midiNamesMatchHardware(a: string, b: string): boolean {
  const normA = a.toLowerCase().replace(/[^a-z0-9]/g, '');
  const normB = b.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!normA || !normB) return false;
  return normA === normB || normA.includes(normB) || normB.includes(normA);
}

function isGenericWindowsUsbMidiName(name: string): boolean {
  const lower = name.toLowerCase().trim();
  return (
    lower === 'controlador midi usb' ||
    lower === 'usb2.0-midi' ||
    lower === 'dispositivo de áudio usb' ||
    lower === 'dispositivo de audio usb' ||
    lower === 'usb audio device' ||
    lower.startsWith('midiin')
  );
}

/**
 * Merges live WebMIDI input ports with passive WebUSB/WebHID MIDI hardware descriptors
 * without duplicating physical controllers.
 */
export function mergeWebMidiAndUsbDevices(
  webMidiDevices: MidiDeviceInfo[],
  usbMidiDevices: MidiDeviceInfo[]
): MidiDeviceInfo[] {
  const merged = webMidiDevices.map((d) => ({ ...d }));
  const upgradedWebIds = new Set<string>();

  for (const usbDev of usbMidiDevices) {
    let matchingWebMidi = merged.find(
      (m) =>
        !m.isVirtualPort &&
        (midiNamesMatchHardware(m.name, usbDev.name) ||
          (Boolean(usbDev.manufacturer) &&
            midiNamesMatchHardware(m.name, usbDev.manufacturer)))
    );

    if (!matchingWebMidi && usbMidiDevices.length === 1) {
      matchingWebMidi = merged.find(
        (m) =>
          !m.isVirtualPort &&
          !upgradedWebIds.has(m.id) &&
          isGenericWindowsUsbMidiName(m.name)
      );
    }

    if (matchingWebMidi) {
      upgradedWebIds.add(matchingWebMidi.id);
      if (isGenericWindowsUsbMidiName(matchingWebMidi.name)) {
        matchingWebMidi.name = usbDev.name;
      }
    } else {
      merged.push(usbDev);
    }
  }

  return merged;
}

/**
 * Decodes 4-byte USB-MIDI 1.0 Event Packets ([cable_cin, b1, b2, b3]) into standard MIDI 1.0 stream bytes.
 */
export function decodeUsbMidiEventPackets(rawUsbBytes: Uint8Array): Uint8Array {
  const out: number[] = [];
  const limit = rawUsbBytes.length - (rawUsbBytes.length % 4);

  for (let i = 0; i < limit; i += 4) {
    const cin = rawUsbBytes[i] & 0x0f;
    const b1 = rawUsbBytes[i + 1];
    const b2 = rawUsbBytes[i + 2];
    const b3 = rawUsbBytes[i + 3];

    if (cin === 0x0 || cin === 0x1) {
      continue;
    }
    if (cin === 0x5 || cin === 0xf) {
      if (b1 !== 0x00) out.push(b1);
    } else if (cin === 0x2 || cin === 0x6 || cin === 0xc || cin === 0xd) {
      out.push(b1, b2);
    } else {
      out.push(b1, b2, b3);
    }
  }

  return new Uint8Array(out);
}

interface ActiveUsbMidiClaim {
  device: MinimalWebUsbDevice;
  interfaceNumber: number;
  cancelled: boolean;
}

let activeUsbMidiClaims: ActiveUsbMidiClaim[] = [];

export async function stopWebUsbMidiFallback(): Promise<void> {
  const claims = activeUsbMidiClaims;
  activeUsbMidiClaims = [];
  for (const claim of claims) {
    claim.cancelled = true;
    try {
      await claim.device.releaseInterface(claim.interfaceNumber);
    } catch {
      // Ignore release errors
    }
    try {
      await claim.device.close();
    } catch {
      // Ignore close errors
    }
  }
}

/**
 * Attempts a Bulk/Interrupt-IN stream ONLY on Vendor-Specific (0xFF) USB MIDI interfaces
 * when WebMIDI is unavailable (never touches Protected Class 0x01).
 * Always returns all recognized USB MIDI controllers via `enumerateWebUsbMidiDevices()`.
 */
export async function startWebUsbMidiFallback(
  onMidiData: (portId: string, deviceName: string, midiBytes: Uint8Array) => void
): Promise<MidiDeviceInfo[]> {
  await stopWebUsbMidiFallback();
  const passiveUsbMidiDevices = await enumerateWebUsbMidiDevices();
  const usb = getWebUsb();
  if (!usb?.getDevices) return passiveUsbMidiDevices;

  const rememberedKeys = loadRememberedUsbMidiKeys();

  try {
    const devices = await usb.getDevices();
    let idx = 0;
    for (const dev of devices) {
      const classification = isUsbDeviceMidiController(dev, rememberedKeys, false);
      if (!classification.isMidi) continue;
      idx += 1;

      const cleanName = formatWebUsbMidiLabel(dev);
      const portId = `usb-midi:${formatHex4(dev.vendorId)}:${formatHex4(dev.productId)}:${idx}`;

      let targetConfigValue = dev.configuration?.configurationValue;
      let vendorIfaceNum: number | null = null;
      let vendorAltSetting = 0;
      let inEndpoint: MinimalWebUsbEndpoint | null = null;

      const configs: MinimalWebUsbConfiguration[] =
        dev.configurations && dev.configurations.length > 0
          ? dev.configurations
          : dev.configuration
          ? [dev.configuration]
          : [];

      for (const cfg of configs) {
        for (const iface of cfg.interfaces || []) {
          const alts: MinimalWebUsbAlternate[] =
            iface.alternates && iface.alternates.length > 0
              ? iface.alternates
              : iface.alternate
              ? [iface.alternate]
              : [];
          for (const alt of alts) {
            // Only claim 0xFF (Vendor Specific); 0x01 is a Chromium Protected Interface Class
            if (alt.interfaceClass === 0xff) {
              const ep = (alt.endpoints || []).find(
                (e) => e.direction === 'in' && (e.type === 'bulk' || e.type === 'interrupt')
              );
              if (ep) {
                targetConfigValue = cfg.configurationValue;
                vendorIfaceNum = iface.interfaceNumber;
                vendorAltSetting = alt.alternateSetting;
                inEndpoint = ep;
                break;
              }
            }
          }
          if (inEndpoint) break;
        }
        if (inEndpoint) break;
      }

      if (vendorIfaceNum === null || !inEndpoint) continue;

      try {
        if (!dev.opened) {
          await dev.open();
        }
        if (!dev.configuration && targetConfigValue !== undefined) {
          await dev.selectConfiguration(targetConfigValue);
        }
        await dev.claimInterface(vendorIfaceNum);
        if (vendorAltSetting !== 0 && dev.selectAlternateInterface) {
          await dev.selectAlternateInterface(vendorIfaceNum, vendorAltSetting).catch(() => {});
        }

        const claim: ActiveUsbMidiClaim = {
          device: dev,
          interfaceNumber: vendorIfaceNum,
          cancelled: false,
        };
        activeUsbMidiClaims.push(claim);

        const epNum = inEndpoint.endpointNumber;
        const pktLen = Math.max(64, inEndpoint.packetSize || 64);

        void (async () => {
          while (!claim.cancelled) {
            try {
              const res = await dev.transferIn(epNum, pktLen);
              if (claim.cancelled) break;
              if (res.data && res.data.byteLength > 0) {
                const rawBytes = new Uint8Array(
                  res.data.buffer,
                  res.data.byteOffset,
                  res.data.byteLength
                );
                const midiBytes =
                  rawBytes.length % 4 === 0 && (rawBytes[0] & 0x0f) >= 0x02
                    ? decodeUsbMidiEventPackets(rawBytes)
                    : rawBytes;
                if (midiBytes.length > 0) {
                  onMidiData(portId, cleanName, midiBytes);
                }
              }
            } catch {
              break;
            }
          }
        })();
      } catch {
        try {
          if (dev.opened) {
            await dev.close();
          }
        } catch {
          // Ignore close error
        }
      }
    }
  } catch {
    // Ignore enumeration error
  }

  return passiveUsbMidiDevices;
}

export const DEFAULT_MIDI_ASSIGNMENTS: MidiAssignmentMap = {
  'fader:master': { kind: 'cc', number: 7 },
  'fader:ch:0': { kind: 'cc', number: 71 },
  'fader:ch:1': { kind: 'cc', number: 72 },
  'fader:ch:2': { kind: 'cc', number: 73 },
  'fader:ch:3': { kind: 'cc', number: 74 },
  'fader:ch:4': { kind: 'cc', number: 75 },
  'knob:bass': { kind: 'cc', number: 76 },
  'knob:mid': { kind: 'cc', number: 77 },
  'knob:treb': { kind: 'cc', number: 78 },
  'knob:reverb': { kind: 'cc', number: 91 },
  'knob:delay': { kind: 'cc', number: 94 },
  'knob:compressor': { kind: 'cc', number: 93 },
  'knob:padNote': { kind: 'cc', number: 20 },
  'knob:padVolume': { kind: 'cc', number: 21 },
  'knob:padOctave': { kind: 'cc', number: 22 },
  'knob:velCurve': { kind: 'cc', number: 23 },
  'knob:velMax': { kind: 'cc', number: 24 },
  'knob:velMin': { kind: 'cc', number: 25 },
};

export const ASSIGNABLE_CONTROL_NAMES: Record<AssignableControlId, string> = {
  'fader:master': 'Fader Master',
  'fader:ch:0': 'Fader Piano 1 (A)',
  'fader:ch:1': 'Fader Piano 2 (B)',
  'fader:ch:2': 'Fader Piano 3 (C)',
  'fader:ch:3': 'Fader Piano 4 (D)',
  'fader:ch:4': 'Fader Piano 5 (E)',
  'knob:bass': 'Knob Bass (Grave)',
  'knob:mid': 'Knob Mid (Médio)',
  'knob:treb': 'Knob Treb (Agudo)',
  'knob:reverb': 'Knob Reverb',
  'knob:delay': 'Knob Delay',
  'knob:compressor': 'Knob Compressor',
  'knob:padNote': 'Knob Tom do Pad (C–B)',
  'knob:padVolume': 'Knob Volume do Pad',
  'knob:padOctave': 'Knob Oitava do Pad (-2 a +2)',
  'knob:velCurve': 'Knob Curva de Velocity',
  'knob:velMax': 'Knob Altura do Topo (Velocity Max)',
  'knob:velMin': 'Knob Altura do Pé (Velocity Min)',
  'btn:masterMute': 'Botão Master Mute',
  'btn:layer:0': 'Botão Layer A (Piano 1)',
  'btn:layer:1': 'Botão Layer B (Piano 2)',
  'btn:layer:2': 'Botão Layer C (Piano 3)',
  'btn:layer:3': 'Botão Layer D (Piano 4)',
  'btn:layer:4': 'Botão Layer E (Piano 5)',
  'btn:oct:0': 'Oitava Piano 1',
  'btn:oct:1': 'Oitava Piano 2',
  'btn:oct:2': 'Oitava Piano 3',
  'btn:oct:3': 'Oitava Piano 4',
  'btn:oct:4': 'Oitava Piano 5',
  'btn:eqToggle': 'Botão Equalizador On/Off',
  'btn:reverbToggle': 'Botão Reverb On/Off',
  'btn:delayToggle': 'Botão Delay On/Off',
  'btn:fxToggle': 'Botão Efeitos Geral On/Off',
  'btn:compToggle': 'Botão Compressor On/Off',
  'btn:padToggle': 'Botão Pad On/Off',
  'btn:transpDown': 'Botão Transposição -',
  'btn:transpReset': 'Botão Zerar Transposição',
  'btn:transpUp': 'Botão Transposição +',
  'btn:panic': 'Botão Panic',
};

export function isContinuousControl(id: AssignableControlId): boolean {
  return id.startsWith('fader:') || id.startsWith('knob:');
}

export function formatMidiBinding(binding?: MidiBinding | null): string {
  if (!binding) return '--';
  if (binding.kind === 'cc') {
    return `CC${binding.number}`;
  }
  if (binding.kind === 'pc') {
    return `PC${binding.number}`;
  }
  return `N·${midiToNoteName(binding.number)}`;
}

export function isSameMidiBinding(a?: MidiBinding | null, b?: MidiBinding | null): boolean {
  if (!a || !b) return false;
  if (a.kind !== b.kind || a.number !== b.number) return false;
  if (a.kind === 'note' && a.channel && b.channel && a.channel !== b.channel) {
    return false;
  }
  return true;
}
