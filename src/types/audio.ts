export type SampleFormat = 'npno' | 'sf2';

export type VelocityCurve = 'linear' | 'soft' | 'hard' | 'fixed';

export type BufferSizeOption = 64 | 128 | 256;

export type SampleRateOption = 44100 | 48000 | 96000;

export type SynthProfile =
  | 'royal-grand'
  | 'velvet-upright'
  | 'tine-ep'
  | 'chamber-strings'
  | 'tonewheel-organ'
  | 'stage-grand-sf2'
  | 'fm-crystal-ep'
  | 'warm-analog-pad'
  | 'finger-bass'
  | 'live-brass'
  | 'imported-pcm';

export interface DecodedSampleZone {
  name: string;
  buffer: AudioBuffer;
  rootMidi: number;
  lowKey: number;
  highKey: number;
  lowVel: number;
  highVel: number;
  loopStartSec: number;
  loopEndSec: number;
  loopEnabled: boolean;
  pitchCorrectionCents: number;
  pan?: number; // -1.0 (Left) to +1.0 (Right), 0 = Center
  gainLinear?: number; // Exact zone attenuation/gain factor (default 1.0 = 0 dB unity)
  attackSec?: number; // Exact SF2/SFZ attack (0 = sample-accurate untouched transient)
  holdSec?: number; // Explicit looped-SF2 hold time before decay
  decaySec?: number; // Explicit looped-SF2 decay time
  sustainGainRatio?: number; // Explicit looped-SF2 sustain level ratio (0..1)
  releaseSec?: number; // Exact SF2/SFZ/sample release time in seconds
  sampleOffsetSec?: number; // Explicit SFZ sample start offset in seconds
  scaleTuningCents?: number; // Cents per MIDI key (default 100)
  filterCutoffHz?: number; // Unused on raw samples to guarantee 100% original timbre
  preScaledVelocityDynamic?: boolean; // True when multi-velocity sample files already bake dynamic level
}

export type NordLibrarySizeClass = 'XL' | 'Lrg' | 'Med' | 'Sml';

export type NordSoundPartition =
  | 'Grand'
  | 'Upright'
  | 'Electric'
  | 'Clav/Harpsi'
  | 'Digital'
  | 'Sample Synth';

export type NordPianoTimbreVoicing =
  | 'original'
  | 'soft'
  | 'mid'
  | 'bright'
  | 'dyno1'
  | 'dyno2';

export interface NordNpnoMetadata {
  magicSignature: string;
  containerVersion: string;
  nordPartition: NordSoundPartition;
  sizeClass: NordLibrarySizeClass;
  modelId: string;
  crc32Hex: string;
  exactBytes: number;
  hasStringResonance: boolean;
  hasPedalNoise: boolean;
  keyMappingLabel: string;
  sourceKind: 'embedded-lossless' | 'cbin-hd-engine';
}

export type PatchRetentionPolicy =
  | 'permanent'
  | 'session'
  | '1h'
  | '24h'
  | '7d'
  | '30d'
  | '90d';

export interface SoundPatch {
  id: string;
  name: string;
  fileName: string;
  category:
    | 'Piano Acústico'
    | 'Piano Elétrico'
    | 'Órgão'
    | 'Cordas & Pads'
    | 'Baixo & Metais'
    | 'Importado';
  format: SampleFormat;
  profile: SynthProfile;
  sizeMb: number;
  sampleRate: number;
  bitDepth?: number;
  velocityLayers: number;
  keyZones: number;
  loopEnabled: boolean;
  preCached: boolean;
  defaultAttack: number;
  defaultRelease: number;
  defaultReverb: number;
  defaultDelay: number;
  description: string;
  isPermanent?: boolean;
  isFavorite?: boolean;
  sortOrder?: number;
  addedAt?: number;
  retentionPolicy?: PatchRetentionPolicy;
  expiresAt?: number | null;
  sessionToken?: string;
  rawAssetUrl?: string;
  rawByteLength?: number;
  rawPresetIndex?: number;
  customZones?: DecodedSampleZone[];
  npnoMeta?: NordNpnoMetadata;
  binaryMeta?: {
    bankName?: string;
    containerFormat: string;
    presetCount: number;
    sampleCount: number;
    notes?: string;
  };
}

export interface MixerChannel {
  index: number; // 0..4 (Piano 1..5)
  patchId: string;
  volume: number; // 0..100
  muted: boolean;
  octaveShift: -1 | 0 | 1;
  ccNumber: number;
}

export type ReverbSpaceType = 'stage' | 'hall' | 'cathedral';

export type DelayModeType = 'pingpong' | 'tape';

export type CompCharacterType = 'warm' | 'fast';

export interface EngineParams {
  masterVolume: number; // 0 - 100
  masterMuted: boolean;
  eqEnabled: boolean;
  bass: number; // 0 - 100 (50 = 0 dB flat, -15 dB to +15 dB)
  mid: number; // 0 - 100 (50 = 0 dB flat, -15 dB to +15 dB)
  treb: number; // 0 - 100 (50 = 0 dB flat, -15 dB to +15 dB)
  fxEnabled: boolean;
  reverbEnabled: boolean;
  reverb: number; // 0 - 100
  reverbType: ReverbSpaceType;
  delayEnabled: boolean;
  delay: number; // 0 - 100
  delayMode: DelayModeType;
  compressor: number; // 0 - 100
  compressorEnabled: boolean;
  compMode: CompCharacterType;
  padEnabled: boolean;
  padNote: number; // 0 - 11 (C to B in semitones)
  padVolume: number; // 0 - 100
  padOctave: number; // -2 to +2 octaves
  release: number; // 0.1 - 3.5 sec
  transpose: number; // -24 to +24 semitones
  velocityCurve: VelocityCurve;
  velocityCurveAmount: number; // -50 (heavy/concave) to +50 (light/convex), 0 = linear
  velocityMax: number; // 1 - 127 (top height of velocity graph)
  velocityMin: number; // 1 - 127 (foot height of velocity graph)
  bufferSize: BufferSizeOption;
  sampleRate: SampleRateOption;
  midiChannel: number; // 0 = Omni, 1-16 = specific channel
  audioOutputId: string;
  autoDetectAudioInterface: boolean;
  nordPianoTimbre?: NordPianoTimbreVoicing; // 'original' = 1:1 flat uncolored bypass
  nordStringResonance?: boolean; // Optional Nord Gen 2 Sympathetic String Resonance
  nordSoftRelease?: boolean; // Optional Nord Soft Release (Long Damper Release)
  nordPedalNoise?: boolean; // Optional Nord Dynamic Pedal Noise on CC64
}

export interface AudioOutputDevice {
  deviceId: string;
  sinkDeviceId?: string;
  label: string;
  hasUnmaskedLabel?: boolean;
  groupId: string;
  isExternalInterface: boolean;
  isDefault: boolean;
  usbVendorId?: number;
  usbProductId?: number;
  detectionSource?: 'webusb' | 'webmidi' | 'media-output' | 'webhid';
}

export interface AudioInterfaceStatus {
  outputs: AudioOutputDevice[];
  externalCount: number;
  activeLabel: string;
  isExternalActive: boolean;
  routingOk: boolean;
  usbPairingSupported?: boolean;
  sinkSelectionSupported: boolean;
  selectAudioOutputSupported: boolean;
  eventBanner: string | null;
  permissionNeeded?: boolean;
  permissionDenied?: boolean;
}

export type AssignableControlId =
  | 'fader:master'
  | 'fader:ch:0'
  | 'fader:ch:1'
  | 'fader:ch:2'
  | 'fader:ch:3'
  | 'fader:ch:4'
  | 'knob:bass'
  | 'knob:mid'
  | 'knob:treb'
  | 'knob:reverb'
  | 'knob:delay'
  | 'knob:compressor'
  | 'knob:padNote'
  | 'knob:padVolume'
  | 'knob:padOctave'
  | 'knob:velCurve'
  | 'knob:velMax'
  | 'knob:velMin'
  | 'btn:masterMute'
  | 'btn:layer:0'
  | 'btn:layer:1'
  | 'btn:layer:2'
  | 'btn:layer:3'
  | 'btn:layer:4'
  | 'btn:oct:0'
  | 'btn:oct:1'
  | 'btn:oct:2'
  | 'btn:oct:3'
  | 'btn:oct:4'
  | 'btn:eqToggle'
  | 'btn:reverbToggle'
  | 'btn:delayToggle'
  | 'btn:fxToggle'
  | 'btn:compToggle'
  | 'btn:padToggle'
  | 'btn:transpDown'
  | 'btn:transpReset'
  | 'btn:transpUp'
  | 'btn:panic';

export interface MidiBinding {
  kind: 'cc' | 'note' | 'pc';
  number: number; // 0..127
  channel?: number; // 1..16 (used on Note/Pad bindings so normal keyboard notes on other channels keep playing)
}

export type MidiAssignmentMap = Partial<Record<AssignableControlId, MidiBinding>>;

export interface MidiDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  state: string;
  connection?: string;
  portOpenError?: boolean;
  isVirtualPort?: boolean;
  isAudioInterfaceMidiPort?: boolean;
}

export interface MidiTelemetry {
  supported: boolean;
  permissionError?: string;
  midiPermissionState?: 'granted' | 'prompt' | 'denied' | 'policy-blocked';
  usbMidiDetectedName?: string | null;
  devices: MidiDeviceInfo[];
  activeControllerName: string | null;
  selectedDeviceId: string;
  lastNoteMidi: number | null;
  lastChannel?: number | null;
  lastVelocity: number | null;
  lastMappedVelocity?: number | null;
  sustainActive: boolean;
  sustainValue?: number; // 0..127 continuous half-damper CC64
  sostenutoActive?: boolean; // CC66
  softPedalActive?: boolean; // CC67 Una Corda
  pitchBend?: number; // -1..+1
  expression?: number; // 0..127 CC11
  eventBanner: string | null;
}
