import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  Cable,
  HardDrive,
  Keyboard,
  Plus,
  ShieldCheck,
  Sliders,
  Upload,
} from 'lucide-react';
import { stageSoundEngine } from './audio/SoundEngine';
import {
  detectUsbAudioInterfaceFromMidiDevices,
  enumerateAudioHardware,
  isSelectAudioOutputSupported,
  promptSelectAudioOutputDevice,
  rankExternalAudioInterfacePriority,
} from './audio/audioInterfaceDetector';
import {
  ASSIGNABLE_CONTROL_NAMES,
  cleanMidiControllerName,
  DEFAULT_MIDI_ASSIGNMENTS,
  formatMidiBinding,
  isAudioInterfaceAuxiliaryMidiPort,
  isContinuousControl,
  isSameMidiBinding,
  isVirtualMidiPort,
  resolveActiveControllerName,
} from './audio/midiControllerDetector';
import {
  applyRetentionPolicyToPatch,
  CHANNELS_STORAGE_KEY,
  ensureInitialPianoPurgeSync,
  hydrateAndSyncPermanentPianos,
  isPatchExpired,
  loadDefaultRetentionPolicy,
  loadPersistedUserPatches,
  persistOriginalRawAudioFile,
  persistPatchesEverywhere,
  persistPatchOrderEverywhere,
  purgeAllPianosEverywhere,
  saveDefaultRetentionPolicy,
  saveMetadataPatchesToLocalStorage,
  syncPermanentPianosToServer,
} from './audio/pianoPersistence';
import { importAudioLibraryFiles } from './audio/sf2Parser';
import {
  clampMidiVelocity,
  clampVelocityCurveAmount,
  computeMappedMidiVelocity,
  inferVelocityPreset,
  presetToVelocityParams,
} from './audio/velocityCurveMath';
import { AudioSettingsModal } from './components/AudioSettingsModal';
import { ChannelFaderStrip } from './components/ChannelFaderStrip';
import { HardwareConnectionModal } from './components/HardwareConnectionModal';
import { MasterFaderStrip } from './components/MasterFaderStrip';
import { MidiLearnOverlay } from './components/MidiLearnOverlay';
import { NordEffectToggleButton } from './components/NordEffectToggleButton';
import { NordOledDisplay } from './components/NordOledDisplay';
import { PatchPickerModal } from './components/PatchPickerModal';
import { RotaryKnob } from './components/RotaryKnob';
import { StageKeyboard } from './components/StageKeyboard';
import { StageShieldModal } from './components/StageShieldModal';
import { VelocityCurvePanel } from './components/VelocityCurvePanel';
import {
  FACTORY_PATCHES,
  INITIAL_CHANNELS,
  NOTE_NAMES,
} from './data/factoryPatches';
import {
  HoldLearnState,
  useButtonLongPressLearn,
} from './hooks/useLongPressLearn';
import {
  AssignableControlId,
  AudioInterfaceStatus,
  BufferSizeOption,
  EngineParams,
  MidiAssignmentMap,
  MidiBinding,
  MidiDeviceInfo,
  MidiTelemetry,
  MixerChannel,
  PatchRetentionPolicy,
  ReverbSpaceType,
  SoundPatch,
} from './types/audio';

const CONSOLE_BUFFER_OPTIONS: BufferSizeOption[] = [64, 128, 256];

const BUFFER_INTERFACE_HINT: Record<BufferSizeOption, string> = {
  64: 'Ultra-baixa latência · ideal para interfaces USB/Thunderbolt dedicadas rápidas',
  128: 'Equilíbrio ideal de palco · ótimo desempenho na maioria das interfaces USB/OTG',
  256: 'Máxima estabilidade · evita estalos em interfaces básicas ou camadas pesadas',
};

const NEXT_REVERB_SPACE: Record<ReverbSpaceType, ReverbSpaceType> = {
  stage: 'hall',
  hall: 'cathedral',
  cathedral: 'stage',
};

const REVERB_SPACE_BADGE: Record<ReverbSpaceType, string> = {
  stage: 'STG',
  hall: 'HALL',
  cathedral: 'CATH',
};

const REVERB_SPACE_OLED_NAME: Record<ReverbSpaceType, string> = {
  stage: 'REVERB: STUDIO STAGE',
  hall: 'REVERB: CONCERT HALL',
  cathedral: 'REVERB: CATHEDRAL',
};

const COMPUTER_KEY_TO_OFFSET: Record<string, number> = {
  KeyA: 0,
  KeyW: 1,
  KeyS: 2,
  KeyE: 3,
  KeyD: 4,
  KeyF: 5,
  KeyT: 6,
  KeyG: 7,
  KeyY: 8,
  KeyH: 9,
  KeyU: 10,
  KeyJ: 11,
  KeyK: 12,
  KeyO: 13,
  KeyL: 14,
  KeyP: 15,
  Semicolon: 16,
  Quote: 17,
};

const COMPUTER_VELOCITY_PRESETS: Record<string, number> = {
  Digit1: 18,
  Digit2: 34,
  Digit3: 50,
  Digit4: 68,
  Digit5: 84,
  Digit6: 100,
  Digit7: 114,
  Digit8: 127,
};

const LEGACY_CHANNELS_KEYS_TO_PURGE = [
  'gugaikeys_nord_channels_v1',
  'klangstage_nord_channels_v3',
];

const MIDI_MAP_STORAGE_KEY = 'gugaikeys_nord_midi_map_v2';
const LEGACY_GLOBAL_CC_STORAGE_KEY = 'gugaikeys_nord_global_cc_v1';

const SINGLE_MIX_STORAGE_KEY = 'gugaikeys_nord_pure_mix_v2';
const LEGACY_V1_MIX_STORAGE_KEY = 'gugaikeys_nord_single_mix_v1';
const LEGACY_SINGLE_MIX_STORAGE_KEY = 'klangstage_nord_single_mix_v1';

function hasStoredLocalChannels(): boolean {
  ensureInitialPianoPurgeSync();
  try {
    return Boolean(localStorage.getItem(CHANNELS_STORAGE_KEY));
  } catch {
    return false;
  }
}

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: string, listener: () => void) => void;
}

interface CcButtonEdgeState {
  isHigh: boolean;
  highTimestamp: number;
}

export default function App() {
  const [hadSavedLocalChannels] = useState<boolean>(hasStoredLocalChannels);
  const hadSavedLocalChannelsRef = useRef<boolean>(hadSavedLocalChannels);
  const hydratedPermanentRef = useRef(false);

  const [patches, setPatches] = useState<SoundPatch[]>(() => [
    ...loadPersistedUserPatches(),
    ...FACTORY_PATCHES,
  ]);
  const [defaultRetentionPolicy, setDefaultRetentionPolicy] =
    useState<PatchRetentionPolicy>(() => loadDefaultRetentionPolicy());

  const [channels, setChannels] = useState<MixerChannel[]>(() => {
    try {
      LEGACY_CHANNELS_KEYS_TO_PURGE.forEach((k) => localStorage.removeItem(k));
      const saved = localStorage.getItem(CHANNELS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length === 5) {
          const persistedPatches = loadPersistedUserPatches();
          const validPatchIds = new Set([
            ...persistedPatches.map((p) => p.id),
            ...FACTORY_PATCHES.map((p) => p.id),
          ]);
          return parsed.map((ch: MixerChannel, idx: number) => {
            const hasValidPatch = Boolean(ch.patchId && validPatchIds.has(ch.patchId));
            return {
              index: idx,
              patchId: hasValidPatch ? ch.patchId : '',
              volume: hasValidPatch ? ch.volume : 0,
              muted: Boolean(ch.muted),
              octaveShift:
                ch.octaveShift === -1 || ch.octaveShift === 0 || ch.octaveShift === 1
                  ? ch.octaveShift
                  : 0,
              ccNumber: typeof ch.ccNumber === 'number' ? ch.ccNumber : 71 + idx,
            };
          });
        }
      }
    } catch {
      // Fallback
    }
    return INITIAL_CHANNELS;
  });

  // Universal MIDI Assignment Map (Faders, Knobs, and all Panel Buttons)
  const [midiAssignments, setMidiAssignments] = useState<MidiAssignmentMap>(() => {
    try {
      const savedMap = localStorage.getItem(MIDI_MAP_STORAGE_KEY);
      if (savedMap) {
        return { ...DEFAULT_MIDI_ASSIGNMENTS, ...JSON.parse(savedMap) };
      }
      const migrated: MidiAssignmentMap = { ...DEFAULT_MIDI_ASSIGNMENTS };
      const legacyGlobal = localStorage.getItem(LEGACY_GLOBAL_CC_STORAGE_KEY);
      if (legacyGlobal) {
        const g = JSON.parse(legacyGlobal);
        if (typeof g.master === 'number') migrated['fader:master'] = { kind: 'cc', number: g.master };
        if (typeof g.reverb === 'number') migrated['knob:reverb'] = { kind: 'cc', number: g.reverb };
        if (typeof g.delay === 'number') migrated['knob:delay'] = { kind: 'cc', number: g.delay };
        if (typeof g.compressor === 'number') {
          migrated['knob:compressor'] = { kind: 'cc', number: g.compressor };
        }
      }
      return migrated;
    } catch {
      return DEFAULT_MIDI_ASSIGNMENTS;
    }
  });

  const [params, setParams] = useState<EngineParams>(() => {
    const defaults: EngineParams = {
      masterVolume: 88,
      masterMuted: false,
      eqEnabled: false,
      bass: 50,
      mid: 50,
      treb: 50,
      fxEnabled: true,
      reverbEnabled: false,
      reverb: 34,
      reverbType: 'hall',
      delayEnabled: false,
      delay: 12,
      delayMode: 'pingpong',
      compressor: 35,
      compressorEnabled: false,
      compMode: 'warm',
      padEnabled: false,
      padNote: 0,
      padVolume: 65,
      padOctave: 0,
      release: 0.85,
      transpose: 0,
      velocityCurve: 'linear',
      velocityCurveAmount: 0,
      velocityMax: 127,
      velocityMin: 1,
      bufferSize: 128,
      sampleRate: 48000,
      midiChannel: 0,
      audioOutputId: 'default',
      autoDetectAudioInterface: true,
      nordPianoTimbre: 'original',
      nordStringResonance: false,
      nordSoftRelease: false,
      nordPedalNoise: false,
    };
    try {
      const pureSaved = localStorage.getItem(SINGLE_MIX_STORAGE_KEY);
      if (pureSaved) {
        const parsed = JSON.parse(pureSaved);
        const normalizedBuffer: BufferSizeOption =
          parsed.bufferSize === 64 || parsed.bufferSize === 128 || parsed.bufferSize === 256
            ? parsed.bufferSize
            : 128;
        const fallbackVel = presetToVelocityParams(parsed.velocityCurve || 'linear');
        const velCurveAmount =
          typeof parsed.velocityCurveAmount === 'number'
            ? clampVelocityCurveAmount(parsed.velocityCurveAmount)
            : fallbackVel.velocityCurveAmount;
        const velMax =
          typeof parsed.velocityMax === 'number'
            ? clampMidiVelocity(parsed.velocityMax)
            : fallbackVel.velocityMax;
        const velMin =
          typeof parsed.velocityMin === 'number'
            ? clampMidiVelocity(parsed.velocityMin)
            : fallbackVel.velocityMin;
        return {
          ...defaults,
          ...parsed,
          bufferSize: normalizedBuffer,
          velocityCurveAmount: velCurveAmount,
          velocityMax: velMax,
          velocityMin: velMin,
          velocityCurve: inferVelocityPreset(velCurveAmount, velMin, velMax),
          fxEnabled: true,
          eqEnabled: Boolean(parsed.eqEnabled),
          reverbEnabled: Boolean(parsed.reverbEnabled),
          delayEnabled: Boolean(parsed.delayEnabled),
          compressorEnabled: Boolean(parsed.compressorEnabled),
          nordPianoTimbre: 'original',
          nordStringResonance: false,
          nordSoftRelease: false,
          nordPedalNoise: false,
          padEnabled: false,
          padNote:
            typeof parsed.padNote === 'number'
              ? ((Math.round(parsed.padNote) % 12) + 12) % 12
              : 0,
          padVolume:
            typeof parsed.padVolume === 'number'
              ? Math.max(0, Math.min(100, Math.round(parsed.padVolume)))
              : 65,
          padOctave:
            typeof parsed.padOctave === 'number'
              ? Math.max(-2, Math.min(2, Math.round(parsed.padOctave)))
              : 0,
          masterMuted: false,
          audioOutputId: 'default',
        };
      }

      // Migrate non-coloring hardware/pad settings from v1 while keeping audio signal path 100% pure & uncolored
      const legacyRaw =
        localStorage.getItem(LEGACY_V1_MIX_STORAGE_KEY) ||
        localStorage.getItem(LEGACY_SINGLE_MIX_STORAGE_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        const normalizedBuffer: BufferSizeOption =
          legacy.bufferSize === 64 || legacy.bufferSize === 128 || legacy.bufferSize === 256
            ? legacy.bufferSize
            : legacy.bufferSize === 512
            ? 256
            : 128;
        const normalizedRate =
          legacy.sampleRate === 44100 || legacy.sampleRate === 48000 || legacy.sampleRate === 96000
            ? legacy.sampleRate
            : 48000;
        const migratedVel = presetToVelocityParams(legacy.velocityCurve || 'linear');
        return {
          ...defaults,
          masterVolume:
            typeof legacy.masterVolume === 'number' ? legacy.masterVolume : defaults.masterVolume,
          bufferSize: normalizedBuffer,
          sampleRate: normalizedRate,
          transpose: typeof legacy.transpose === 'number' ? legacy.transpose : 0,
          ...migratedVel,
          midiChannel: typeof legacy.midiChannel === 'number' ? legacy.midiChannel : 0,
          autoDetectAudioInterface:
            typeof legacy.autoDetectAudioInterface === 'boolean'
              ? legacy.autoDetectAudioInterface
              : true,
          padNote:
            typeof legacy.padNote === 'number'
              ? ((Math.round(legacy.padNote) % 12) + 12) % 12
              : 0,
          padVolume:
            typeof legacy.padVolume === 'number'
              ? Math.max(0, Math.min(100, Math.round(legacy.padVolume)))
              : 65,
          padOctave:
            typeof legacy.padOctave === 'number'
              ? Math.max(-2, Math.min(2, Math.round(legacy.padOctave)))
              : 0,
        };
      }
    } catch {
      // Fallback
    }
    return defaults;
  });

  const [pickerChannelIdx, setPickerChannelIdx] = useState<number | null>(null);
  const [dragSourceSlotIdx, setDragSourceSlotIdx] = useState<number | null>(null);
  const [dragOverSlotIdx, setDragOverSlotIdx] = useState<number | null>(null);
  const dragSourceSlotRef = useRef<number | null>(null);

  // 3-Second Hold-Without-Moving MIDI Learn State (No "Assinar" button needed)
  const [holdState, setHoldState] = useState<HoldLearnState | null>(null);
  const [learningControlId, setLearningControlId] = useState<AssignableControlId | null>(null);
  const [learnFeedback, setLearnFeedback] = useState<string | null>(null);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isStageShieldOpen, setIsStageShieldOpen] = useState(false);
  const [isConnectionModalOpen, setIsConnectionModalOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gugai_show_connection_splash') !== 'false';
    } catch {
      return true;
    }
  });
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [isDraggingOverApp, setIsDraggingOverApp] = useState(false);
  const appDragDepthRef = useRef(0);
  const quickFileInputRef = useRef<HTMLInputElement | null>(null);

  const [activeNotes, setActiveNotes] = useState<Set<number>>(new Set());
  const [sustainedNotes, setSustainedNotes] = useState<Set<number>>(new Set());
  const [noteVelocities, setNoteVelocities] = useState<Map<number, number>>(new Map());
  const [sustainLatched, setSustainLatched] = useState<boolean>(false);
  const [computerVelocity, setComputerVelocity] = useState<number>(96);
  const [midiActivityLit, setMidiActivityLit] = useState(false);
  const [panicFlash, setPanicFlash] = useState(false);
  const [masterPeak, setMasterPeak] = useState(0);
  const [compGrDb, setCompGrDb] = useState(0);

  const [wakeLockEnabled, setWakeLockEnabled] = useState(true);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isOfflineAirplane, setIsOfflineAirplane] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);

  const [showKeyboard, setShowKeyboard] = useState<boolean>(true);
  const [keyboardOctaveBase, setKeyboardOctaveBase] = useState(60);
  const hasToggledKeyboardRef = useRef<boolean>(false);
  const rootScrollRef = useRef<HTMLDivElement | null>(null);
  const keyboardSectionRef = useRef<HTMLElement | null>(null);

  const lastNonZeroFxRef = useRef({
    reverb: 34,
    delay: 12,
    bass: 70,
    mid: 70,
    treb: 70,
    padVolume: 65,
  });
  if (params.reverb > 0) lastNonZeroFxRef.current.reverb = params.reverb;
  if (params.delay > 0) lastNonZeroFxRef.current.delay = params.delay;
  if (params.bass !== 50) lastNonZeroFxRef.current.bass = params.bass;
  if (params.mid !== 50) lastNonZeroFxRef.current.mid = params.mid;
  if (params.treb !== 50) lastNonZeroFxRef.current.treb = params.treb;
  if (params.padVolume > 0) lastNonZeroFxRef.current.padVolume = params.padVolume;

  useEffect(() => {
    if (!hasToggledKeyboardRef.current) return;
    if (showKeyboard && window.innerHeight < 620) {
      const id = window.requestAnimationFrame(() => {
        keyboardSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
      return () => window.cancelAnimationFrame(id);
    }
    if (!showKeyboard && rootScrollRef.current) {
      rootScrollRef.current.scrollTop = 0;
    }
  }, [showKeyboard]);

  const acquireStageWakeLock = useCallback(async () => {
    if (!wakeLockEnabled || typeof navigator === 'undefined') return;
    const navWake = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
    };
    if (!navWake.wakeLock?.request) return;
    if (wakeLockRef.current && !wakeLockRef.current.released) {
      setWakeLockActive(true);
      return;
    }
    try {
      const sentinel = await navWake.wakeLock.request('screen');
      wakeLockRef.current = sentinel;
      setWakeLockActive(true);
      sentinel.addEventListener?.('release', () => {
        setWakeLockActive(false);
      });
    } catch {
      setWakeLockActive(false);
    }
  }, [wakeLockEnabled]);

  useEffect(() => {
    if (!wakeLockEnabled) {
      if (wakeLockRef.current && !wakeLockRef.current.released) {
        void wakeLockRef.current.release().catch(() => {});
      }
      wakeLockRef.current = null;
      setWakeLockActive(false);
      return;
    }

    void acquireStageWakeLock();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void acquireStageWakeLock();
      }
    };
    const onFirstGesture = () => {
      void acquireStageWakeLock();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pointerdown', onFirstGesture, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pointerdown', onFirstGesture);
    };
  }, [acquireStageWakeLock, wakeLockEnabled]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onOnline = () => setIsOfflineAirplane(false);
    const onOffline = () => setIsOfflineAirplane(true);

    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore if blocked by container environment
    }
  }, []);

  const [midi, setMidi] = useState<MidiTelemetry>({
    supported: typeof navigator !== 'undefined' && 'requestMIDIAccess' in navigator,
    devices: [],
    activeControllerName: null,
    selectedDeviceId: 'all',
    lastNoteMidi: null,
    lastVelocity: null,
    lastMappedVelocity: null,
    sustainActive: false,
    sustainValue: 0,
    sostenutoActive: false,
    softPedalActive: false,
    pitchBend: 0,
    expression: 127,
    eventBanner: null,
  });

  const [audioStatus, setAudioStatus] = useState<AudioInterfaceStatus>({
    outputs: [],
    externalCount: 0,
    activeLabel: 'Saída Padrão',
    isExternalActive: false,
    routingOk: true,
    permissionNeeded: false,
    permissionDenied: false,
    sinkSelectionSupported: stageSoundEngine.isSinkSelectionSupported(),
    selectAudioOutputSupported: isSelectAudioOutputSupported(),
    eventBanner: null,
  });

  const midiLedTimeoutRef = useRef<number | null>(null);
  const midiBannerTimeoutRef = useRef<number | null>(null);
  const audioBannerTimeoutRef = useRef<number | null>(null);
  const learnFeedbackTimeoutRef = useRef<number | null>(null);

  const knownOutputSignaturesRef = useRef<Set<string> | null>(null);
  const knownExternalAudioIdsRef = useRef<Set<string> | null>(null);
  const hasUnmaskedAudioRef = useRef(false);
  const audioPermissionDeniedRef = useRef(false);
  const lastAudioGestureUnlockMsRef = useRef(0);
  const syncAudioSeqRef = useRef(0);
  const hotpluggedAudioSigsRef = useRef<Set<string>>(new Set());
  const knownMidiDeviceIdsRef = useRef<Set<string> | null>(null);
  const knownHardwareMidiIdsRef = useRef<Set<string> | null>(null);
  const midiAccessRef = useRef<MIDIAccess | null>(null);
  const midiAccessBoundRef = useRef(false);
  const midiHotplugTimersRef = useRef<number[]>([]);
  const ccButtonEdgesRef = useRef<Map<string, CcButtonEdgeState>>(new Map());
  const pressedComputerKeysRef = useRef<Map<string, number>>(new Map());

  const patchMap = useMemo(() => {
    const map = new Map<string, SoundPatch>();
    patches.forEach((p) => map.set(p.id, p));
    return map;
  }, [patches]);

  const stateRef = useRef({
    params,
    channels,
    midiAssignments,
    patchMap,
    learningControlId,
    midiDevices: midi.devices,
    selectedMidiDeviceId: midi.selectedDeviceId,
    activeControllerName: midi.activeControllerName,
    sustainLatched,
    computerVelocity,
  });
  stateRef.current = {
    params,
    channels,
    midiAssignments,
    patchMap,
    learningControlId,
    midiDevices: midi.devices,
    selectedMidiDeviceId: midi.selectedDeviceId,
    activeControllerName: midi.activeControllerName,
    sustainLatched,
    computerVelocity,
  };

  useEffect(() => {
    stageSoundEngine.updateParams(params);
    try {
      const {
        audioOutputId: _ephemeralOut,
        masterMuted: _ephemeralMute,
        padEnabled: _ephemeralPad,
        ...persisted
      } = params;
      localStorage.setItem(SINGLE_MIX_STORAGE_KEY, JSON.stringify(persisted));
    } catch {
      // Ignore quota
    }
  }, [params]);

  useEffect(() => {
    stageSoundEngine.syncChannelFaders(channels);
    try {
      localStorage.setItem(CHANNELS_STORAGE_KEY, JSON.stringify(channels));
    } catch {
      // Ignore quota
    }
    if (!hydratedPermanentRef.current) return;
    const syncTimer = window.setTimeout(() => {
      if (stateRef.current.patchMap.size > 0) {
        const currentPatchList = Array.from(stateRef.current.patchMap.values());
        if (currentPatchList.some((p) => p.isPermanent !== false)) {
          void syncPermanentPianosToServer(currentPatchList, channels, 'replace');
        }
      }
    }, 450);
    return () => window.clearTimeout(syncTimer);
  }, [channels]);

  useEffect(() => {
    saveMetadataPatchesToLocalStorage(patches);
  }, [patches]);

  useEffect(() => {
    try {
      localStorage.setItem(MIDI_MAP_STORAGE_KEY, JSON.stringify(midiAssignments));
    } catch {
      // Ignore quota
    }
  }, [midiAssignments]);

  useEffect(() => {
    let rafId = 0;
    let lastTs = 0;
    const loop = (ts: number) => {
      if (ts - lastTs >= 65) {
        lastTs = ts;
        setMasterPeak(stageSoundEngine.getMasterPeak());
        setCompGrDb(stageSoundEngine.getCompressorReductionDb());
        const liveSustained = stageSoundEngine.getSustainedMidiNotes();
        setSustainedNotes((prev) => {
          if (
            prev.size === liveSustained.length &&
            liveSustained.every((m) => prev.has(m))
          ) {
            return prev;
          }
          return new Set(liveSustained);
        });
      }
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const pulseMidiLed = useCallback(() => {
    setMidiActivityLit(true);
    if (midiLedTimeoutRef.current) {
      window.clearTimeout(midiLedTimeoutRef.current);
    }
    midiLedTimeoutRef.current = window.setTimeout(() => {
      setMidiActivityLit(false);
    }, 120);
  }, []);

  const flashMidiBanner = useCallback((message: string, durationMs = 3800) => {
    setMidi((prev) => ({ ...prev, eventBanner: message }));
    if (midiBannerTimeoutRef.current) {
      window.clearTimeout(midiBannerTimeoutRef.current);
    }
    midiBannerTimeoutRef.current = window.setTimeout(() => {
      setMidi((prev) => ({ ...prev, eventBanner: null }));
    }, durationMs);
  }, []);

  // Hydrate permanent pianos from IndexedDB + App Server Bundle, and bake any already-inserted pianos permanently into the app
  useEffect(() => {
    let cancelled = false;
    const initialLocal = loadPersistedUserPatches();
    const initialCh = stateRef.current.channels;
    const hadLocalCh = hadSavedLocalChannelsRef.current;

    void hydrateAndSyncPermanentPianos(initialLocal, initialCh, hadLocalCh).then(
      ({ patches: hydratedPatches, restoredChannels, syncedNewToServer }) => {
        if (cancelled) return;
        hydratedPermanentRef.current = true;
        setPatches([...hydratedPatches, ...FACTORY_PATCHES]);
        if (restoredChannels) {
          setChannels(restoredChannels);
        }
        if (syncedNewToServer) {
          flashMidiBanner('PIANO LIBRARY SINCRONIZADA', 2200);
        }
      }
    );

    return () => {
      cancelled = true;
    };
  }, [flashMidiBanner]);

  const flashLearnConfirmation = useCallback((message: string) => {
    setLearnFeedback(message);
    if (learnFeedbackTimeoutRef.current) {
      window.clearTimeout(learnFeedbackTimeoutRef.current);
    }
    learnFeedbackTimeoutRef.current = window.setTimeout(() => {
      setLearnFeedback(null);
    }, 2600);
  }, []);

  const updateParams = useCallback((partial: Partial<EngineParams>) => {
    setParams((prev) => {
      const next = { ...prev, ...partial };
      stateRef.current.params = next;
      return next;
    });
  }, []);

  const handleSelectBufferSize = useCallback(
    (nextBuffer: BufferSizeOption) => {
      const currentSr = stateRef.current.params.sampleRate;
      updateParams({ bufferSize: nextBuffer });
      const calcMs = ((nextBuffer / currentSr) * 1000).toFixed(1);
      flashMidiBanner(`BUFFER: ${nextBuffer} SAMPLES (${calcMs}ms)`, 1800);
    },
    [flashMidiBanner, updateParams]
  );

  const updateChannel = useCallback((idx: number, partial: Partial<MixerChannel>) => {
    setChannels((prev) =>
      prev.map((ch, i) => (i === idx ? { ...ch, ...partial } : ch))
    );
  }, []);

  const handleClearControlBinding = useCallback((id: AssignableControlId) => {
    setMidiAssignments((prev) => {
      const next = { ...prev };
      delete next[id];
      stateRef.current.midiAssignments = next;
      return next;
    });
  }, []);

  const assignMidiBinding = useCallback(
    (targetId: AssignableControlId, binding: MidiBinding) => {
      setMidiAssignments((prev) => {
        const next: MidiAssignmentMap = {};
        (Object.keys(prev) as AssignableControlId[]).forEach((key) => {
          const existing = prev[key];
          if (existing && !isSameMidiBinding(existing, binding)) {
            next[key] = existing;
          }
        });
        next[targetId] = binding;
        stateRef.current.midiAssignments = next;
        return next;
      });
      setHoldState(null);
      setLearningControlId(null);
      stateRef.current.learningControlId = null;
      flashLearnConfirmation(
        `RECONHECIDO: ${ASSIGNABLE_CONTROL_NAMES[targetId].toUpperCase()} <- ${formatMidiBinding(
          binding
        )}`
      );
    },
    [flashLearnConfirmation]
  );

  const handlePanic = useCallback(() => {
    stageSoundEngine.panic();
    pressedComputerKeysRef.current.clear();
    setActiveNotes(new Set());
    setSustainedNotes(new Set());
    setNoteVelocities(new Map());
    setSustainLatched(false);
    setParams((prev) => {
      if (!prev.padEnabled) return prev;
      const next = { ...prev, padEnabled: false };
      stateRef.current.params = next;
      return next;
    });
    setMidi((prev) => ({
      ...prev,
      sustainActive: false,
      sustainValue: 0,
      sostenutoActive: false,
      softPedalActive: false,
      pitchBend: 0,
      expression: 127,
    }));
    setPanicFlash(true);
    window.setTimeout(() => setPanicFlash(false), 900);
  }, []);

  // Execute discrete trigger (MIDI Note/Key, Pad, CC Button, or Program Change) for ANY assigned control
  const executeAssignedDiscreteAction = useCallback(
    (controlId: AssignableControlId) => {
      if (controlId === 'btn:masterMute' || controlId === 'fader:master') {
        setParams((prev) => {
          const next =
            prev.masterVolume === 0
              ? { ...prev, masterVolume: 88, masterMuted: false }
              : { ...prev, masterMuted: !prev.masterMuted };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId.startsWith('btn:layer:') || controlId.startsWith('fader:ch:')) {
        const chIdx = Number(controlId.split(':')[2]);
        setChannels((prev) =>
          prev.map((ch, i) => {
            if (i !== chIdx) return ch;
            if (ch.volume === 0) {
              return { ...ch, volume: 80, muted: false };
            }
            return { ...ch, muted: !ch.muted };
          })
        );
        return;
      }

      if (controlId.startsWith('btn:oct:')) {
        const chIdx = Number(controlId.split(':')[2]);
        setChannels((prev) =>
          prev.map((ch, i) => {
            if (i !== chIdx) return ch;
            const nextOct: -1 | 0 | 1 =
              ch.octaveShift === -1 ? 0 : ch.octaveShift === 0 ? 1 : -1;
            return { ...ch, octaveShift: nextOct };
          })
        );
        return;
      }

      if (controlId === 'btn:eqToggle') {
        setParams((prev) => {
          const next = { ...prev, eqEnabled: !prev.eqEnabled };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'btn:reverbToggle') {
        setParams((prev) => {
          const nextRevOn = !(prev.fxEnabled && prev.reverbEnabled);
          const next = { ...prev, fxEnabled: true, reverbEnabled: nextRevOn };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'btn:delayToggle') {
        setParams((prev) => {
          const nextDlyOn = !(prev.fxEnabled && prev.delayEnabled);
          const next = { ...prev, fxEnabled: true, delayEnabled: nextDlyOn };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'btn:fxToggle') {
        setParams((prev) => {
          const anyCurrentlyOn = prev.fxEnabled && (prev.reverbEnabled || prev.delayEnabled);
          const nextState = !anyCurrentlyOn;
          const next = {
            ...prev,
            fxEnabled: true,
            reverbEnabled: nextState,
            delayEnabled: nextState,
          };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'btn:compToggle' || controlId === 'knob:compressor') {
        setParams((prev) => {
          const next = { ...prev, compressorEnabled: !prev.compressorEnabled };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'btn:padToggle') {
        setParams((prev) => {
          const nextOn = !prev.padEnabled;
          if (nextOn) {
            stageSoundEngine.ensureContext();
          }
          const next = { ...prev, padEnabled: nextOn };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'knob:padNote') {
        setParams((prev) => {
          const next = { ...prev, padNote: (prev.padNote + 1) % 12 };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'knob:padVolume') {
        setParams((prev) => {
          const nextVol =
            prev.padVolume > 0 ? 0 : lastNonZeroFxRef.current.padVolume || 65;
          const next = { ...prev, padVolume: nextVol };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'knob:padOctave') {
        setParams((prev) => {
          const nextOct = prev.padOctave >= 2 ? -2 : prev.padOctave + 1;
          const next = { ...prev, padOctave: nextOct };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'knob:bass') {
        setParams((prev) => {
          const nextBass = prev.bass !== 50 ? 50 : lastNonZeroFxRef.current.bass || 70;
          const next = { ...prev, eqEnabled: true, bass: nextBass };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'knob:mid') {
        setParams((prev) => {
          const nextMid = prev.mid !== 50 ? 50 : lastNonZeroFxRef.current.mid || 70;
          const next = { ...prev, eqEnabled: true, mid: nextMid };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'knob:treb') {
        setParams((prev) => {
          const nextTreb = prev.treb !== 50 ? 50 : lastNonZeroFxRef.current.treb || 70;
          const next = { ...prev, eqEnabled: true, treb: nextTreb };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'knob:reverb') {
        setParams((prev) => {
          const nextReverb = prev.reverb > 0 ? 0 : lastNonZeroFxRef.current.reverb || 34;
          const next = { ...prev, fxEnabled: true, reverbEnabled: true, reverb: nextReverb };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'knob:delay') {
        setParams((prev) => {
          const nextDelay = prev.delay > 0 ? 0 : lastNonZeroFxRef.current.delay || 12;
          const next = { ...prev, fxEnabled: true, delayEnabled: true, delay: nextDelay };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'btn:transpDown') {
        setParams((prev) => {
          const next = { ...prev, transpose: Math.max(-24, prev.transpose - 1) };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'btn:transpReset') {
        setParams((prev) => {
          const next = { ...prev, transpose: 0 };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'btn:transpUp') {
        setParams((prev) => {
          const next = { ...prev, transpose: Math.min(24, prev.transpose + 1) };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'knob:velCurve') {
        setParams((prev) => {
          const next = {
            ...prev,
            velocityCurveAmount: 0,
            velocityCurve: inferVelocityPreset(0, prev.velocityMin, prev.velocityMax),
          };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'knob:velMax') {
        setParams((prev) => {
          const next = {
            ...prev,
            velocityMax: 127,
            velocityCurve: inferVelocityPreset(prev.velocityCurveAmount, prev.velocityMin, 127),
          };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'knob:velMin') {
        setParams((prev) => {
          const next = {
            ...prev,
            velocityMin: 1,
            velocityCurve: inferVelocityPreset(prev.velocityCurveAmount, 1, prev.velocityMax),
          };
          stateRef.current.params = next;
          return next;
        });
        return;
      }

      if (controlId === 'btn:panic') {
        handlePanic();
      }
    },
    [handlePanic]
  );

  // Apply continuous 0..127 value to an assigned fader or knob
  const applyAssignedContinuousValue = useCallback(
    (controlId: AssignableControlId, midiVal7Bit: number) => {
      const clamped7 = Math.max(0, Math.min(127, midiVal7Bit));
      const pct = Math.round((clamped7 / 127) * 100);
      if (controlId === 'fader:master') {
        updateParams({ masterVolume: pct, masterMuted: false });
      } else if (controlId === 'knob:bass') {
        updateParams({ bass: pct, eqEnabled: true });
      } else if (controlId === 'knob:mid') {
        updateParams({ mid: pct, eqEnabled: true });
      } else if (controlId === 'knob:treb') {
        updateParams({ treb: pct, eqEnabled: true });
      } else if (controlId === 'knob:reverb') {
        updateParams({ reverb: pct, fxEnabled: true, reverbEnabled: true });
      } else if (controlId === 'knob:delay') {
        updateParams({ delay: pct, fxEnabled: true, delayEnabled: true });
      } else if (controlId === 'knob:compressor') {
        updateParams({ compressor: pct, compressorEnabled: true });
      } else if (controlId === 'knob:padNote') {
        const noteIdx = Math.min(11, Math.floor((clamped7 / 128) * 12));
        updateParams({ padNote: noteIdx });
      } else if (controlId === 'knob:padVolume') {
        updateParams({ padVolume: pct });
      } else if (controlId === 'knob:padOctave') {
        const octVal = Math.min(2, Math.floor((clamped7 / 128) * 5) - 2);
        updateParams({ padOctave: octVal });
      } else if (controlId === 'knob:velCurve') {
        const nextCurve = clampVelocityCurveAmount(Math.round((clamped7 / 127) * 100) - 50);
        const cur = stateRef.current.params;
        updateParams({
          velocityCurveAmount: nextCurve,
          velocityCurve: inferVelocityPreset(nextCurve, cur.velocityMin, cur.velocityMax),
        });
      } else if (controlId === 'knob:velMax') {
        const nextMax = clampMidiVelocity(Math.round(1 + (clamped7 / 127) * 126));
        const cur = stateRef.current.params;
        updateParams({
          velocityMax: nextMax,
          velocityCurve: inferVelocityPreset(cur.velocityCurveAmount, cur.velocityMin, nextMax),
        });
      } else if (controlId === 'knob:velMin') {
        const nextMin = clampMidiVelocity(Math.round(1 + (clamped7 / 127) * 126));
        const cur = stateRef.current.params;
        updateParams({
          velocityMin: nextMin,
          velocityCurve: inferVelocityPreset(cur.velocityCurveAmount, nextMin, cur.velocityMax),
        });
      } else if (controlId.startsWith('fader:ch:')) {
        const chIdx = Number(controlId.split(':')[2]);
        updateChannel(chIdx, { volume: pct, muted: false });
      }
    },
    [updateChannel, updateParams]
  );

  const triggerNoteOn = useCallback(
    (midiNote: number, velocity: number) => {
      const cur = stateRef.current;
      // If user held a control for 3s and tests by pressing a key on the virtual/computer keyboard, recognize it automatically too
      if (cur.learningControlId) {
        pulseMidiLed();
        assignMidiBinding(cur.learningControlId, { kind: 'note', number: midiNote });
        return;
      }

      const entries = Object.entries(cur.midiAssignments) as Array<
        [AssignableControlId, MidiBinding | undefined]
      >;
      const matchedVirtualNoteControls = entries.filter(
        ([, b]) => b?.kind === 'note' && b.number === midiNote && !b.channel
      );
      if (matchedVirtualNoteControls.length > 0) {
        pulseMidiLed();
        matchedVirtualNoteControls.forEach(([id]) => executeAssignedDiscreteAction(id));
        return;
      }

      const rawVel127 = clampMidiVelocity(velocity);
      const mappedVel127 = computeMappedMidiVelocity(
        rawVel127,
        cur.params.velocityCurveAmount,
        cur.params.velocityMin,
        cur.params.velocityMax
      );
      stageSoundEngine.noteOn(midiNote, rawVel127, cur.channels, cur.patchMap);
      setActiveNotes((prev) => {
        const next = new Set(prev);
        next.add(midiNote);
        return next;
      });
      setNoteVelocities((prev) => {
        const next = new Map(prev);
        next.set(midiNote, rawVel127);
        return next;
      });
      setMidi((prev) => ({
        ...prev,
        lastNoteMidi: midiNote,
        lastVelocity: rawVel127,
        lastMappedVelocity: mappedVel127,
      }));
      pulseMidiLed();
    },
    [assignMidiBinding, executeAssignedDiscreteAction, pulseMidiLed]
  );

  const triggerNoteOff = useCallback(
    (midiNote: number, releaseVelocity = 64) => {
      stageSoundEngine.noteOff(midiNote, releaseVelocity);
      setActiveNotes((prev) => {
        if (!prev.has(midiNote)) return prev;
        const next = new Set(prev);
        next.delete(midiNote);
        return next;
      });
      setSustainedNotes(new Set(stageSoundEngine.getSustainedMidiNotes()));
      pulseMidiLed();
    },
    [pulseMidiLed]
  );

  const handleToggleSustainLatch = useCallback(() => {
    setSustainLatched((prev) => {
      const next = !prev;
      stateRef.current.sustainLatched = next;
      stageSoundEngine.setSustainLevel(next ? 1.0 : 0.0);
      setSustainedNotes(new Set(stageSoundEngine.getSustainedMidiNotes()));
      setMidi((m) => ({
        ...m,
        sustainActive: next,
        sustainValue: next ? 127 : 0,
      }));
      return next;
    });
    pulseMidiLed();
  }, [pulseMidiLed]);

  const handleToggleSostenuto = useCallback(() => {
    setMidi((prev) => {
      const next = !prev.sostenutoActive;
      stageSoundEngine.setSostenuto(next);
      setSustainedNotes(new Set(stageSoundEngine.getSustainedMidiNotes()));
      return { ...prev, sostenutoActive: next };
    });
    pulseMidiLed();
  }, [pulseMidiLed]);

  const handleToggleSoftPedal = useCallback(() => {
    setMidi((prev) => {
      const next = !prev.softPedalActive;
      stageSoundEngine.setSoftPedal(next);
      return { ...prev, softPedalActive: next };
    });
    pulseMidiLed();
  }, [pulseMidiLed]);

  const handlePitchBendChange = useCallback(
    (normBend: number) => {
      const clamped = Math.max(-1, Math.min(1, normBend));
      stageSoundEngine.setPitchBend(clamped);
      setMidi((prev) => ({ ...prev, pitchBend: clamped }));
      pulseMidiLed();
    },
    [pulseMidiLed]
  );

  const handleExpressionChange = useCallback(
    (val127: number) => {
      const clamped = Math.max(0, Math.min(127, Math.round(val127)));
      stageSoundEngine.setExpression(clamped / 127);
      setMidi((prev) => ({ ...prev, expression: clamped }));
      pulseMidiLed();
    },
    [pulseMidiLed]
  );

  const handleAuditionPatch = useCallback(
    (patch: SoundPatch) => {
      const tempMap = new Map(patchMap);
      tempMap.set(patch.id, patch);
      const tempChannels: MixerChannel[] = INITIAL_CHANNELS.map((c, idx) => ({
        ...c,
        patchId: idx === 0 ? patch.id : c.patchId,
        volume: idx === 0 ? 90 : 0,
        muted: idx !== 0,
      }));
      const chord = [60, 64, 67, 72];
      chord.forEach((n, i) => {
        window.setTimeout(() => {
          stageSoundEngine.noteOn(n, 88, tempChannels, tempMap);
        }, i * 50);
        window.setTimeout(() => {
          stageSoundEngine.noteOff(n);
        }, 850 + i * 35);
      });
      window.setTimeout(() => {
        stageSoundEngine.syncChannelFaders(stateRef.current.channels);
      }, 950);
    },
    [patchMap]
  );

  const handleTestHardwareAudio = useCallback(() => {
    const testChord = [60, 64, 67, 72];
    const activeChans = stateRef.current.channels;
    const currentMap = stateRef.current.patchMap;
    stageSoundEngine.ensureContext();
    testChord.forEach((note, idx) => {
      window.setTimeout(() => {
        stageSoundEngine.noteOn(note, 92, activeChans, currentMap);
      }, idx * 60);
      window.setTimeout(() => {
        stageSoundEngine.noteOff(note);
      }, 900 + idx * 40);
    });
  }, []);

  const handleImportFiles = useCallback(
    async (fileList: FileList, targetChannelIndex?: number) => {
      setIsImporting(true);
      setImportError(null);
      try {
        const ctx = stageSoundEngine.ensureContext();
        const parsedBatch = await importAudioLibraryFiles(fileList, ctx);
        const uploadToServer = defaultRetentionPolicy !== 'session';
        const rawPersistenceCache = new Map<
          File,
          Promise<{ rawAssetUrl?: string; rawByteLength: number }>
        >();

        const nowMs = Date.now();
        const importedAll: SoundPatch[] = [];
        for (let i = 0; i < parsedBatch.length; i++) {
          const { patch: p, primaryFile } = parsedBatch[i];
          let rawPromise = rawPersistenceCache.get(primaryFile);
          if (!rawPromise) {
            rawPromise = persistOriginalRawAudioFile(primaryFile, uploadToServer);
            rawPersistenceCache.set(primaryFile, rawPromise);
          }
          const rawMeta = await rawPromise;
          importedAll.push(
            applyRetentionPolicyToPatch(
              {
                ...p,
                rawAssetUrl: rawMeta.rawAssetUrl,
                rawByteLength: p.rawByteLength ?? rawMeta.rawByteLength,
                rawPresetIndex: p.rawPresetIndex ?? i,
              },
              defaultRetentionPolicy,
              nowMs
            )
          );
        }

        if (importedAll.length > 0) {
          const primaryImported = importedAll[0];

          // Align hardware sample rate 1:1 with the attached file when no other layer is active
          const hasOtherActiveLayers = channels.some(
            (c) =>
              Boolean(c.patchId && stateRef.current.patchMap.has(c.patchId)) &&
              c.volume > 0 &&
              !c.muted
          );
          if (
            !hasOtherActiveLayers &&
            (primaryImported.sampleRate === 44100 ||
              primaryImported.sampleRate === 48000 ||
              primaryImported.sampleRate === 96000) &&
            primaryImported.sampleRate !== stateRef.current.params.sampleRate
          ) {
            updateParams({ sampleRate: primaryImported.sampleRate });
          }

          const emptySlotIdx = channels.findIndex(
            (c) => !c.patchId || !stateRef.current.patchMap.has(c.patchId)
          );
          const zeroVolIdx = channels.findIndex((c) => c.volume === 0);
          const assignIdx =
            targetChannelIndex !== undefined
              ? targetChannelIndex
              : emptySlotIdx >= 0
              ? emptySlotIdx
              : zeroVolIdx;
          const finalIdx = assignIdx >= 0 ? assignIdx : 0;

          const nextChannels = channels.map((ch, i) =>
            i === finalIdx
              ? {
                  ...ch,
                  patchId: primaryImported.id,
                  volume: ch.volume > 0 ? ch.volume : 88,
                  muted: false,
                }
              : ch
          );

          const nextPatches = [...importedAll, ...patches];
          setPatches(nextPatches);
          setChannels(nextChannels);
          void persistPatchesEverywhere(
            nextPatches,
            nextChannels,
            hydratedPermanentRef.current ? 'replace' : 'merge'
          );
          flashMidiBanner(
            `PIANO LIBRARY: ${primaryImported.name.toUpperCase()}`,
            2400
          );
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Erro ao importar arquivo de áudio.';
        setImportError(message);
        flashMidiBanner(message, 3400);
        setPickerChannelIdx((prev) => (prev === null ? 0 : prev));
      } finally {
        setIsImporting(false);
      }
    },
    [channels, defaultRetentionPolicy, flashMidiBanner, patches, updateParams]
  );

  const handleAppDragEnter = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    appDragDepthRef.current += 1;
    setIsDraggingOverApp(true);
  }, []);

  const handleAppDragOver = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }, []);

  const handleAppDragLeave = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    appDragDepthRef.current = Math.max(0, appDragDepthRef.current - 1);
    if (appDragDepthRef.current === 0) {
      setIsDraggingOverApp(false);
    }
  }, []);

  const handleAppDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      appDragDepthRef.current = 0;
      setIsDraggingOverApp(false);
      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
        void handleImportFiles(
          e.dataTransfer.files,
          pickerChannelIdx !== null ? pickerChannelIdx : undefined
        );
      }
    },
    [handleImportFiles, pickerChannelIdx]
  );

  const handleClearChannelPatch = useCallback(
    (channelIdx: number) => {
      updateChannel(channelIdx, { patchId: '', volume: 0, muted: false });
      flashMidiBanner(`PIANO ${channelIdx + 1}: VAZIO`, 1500);
    },
    [flashMidiBanner, updateChannel]
  );

  const handleReorderPatches = useCallback(
    (sourcePatchId: string, targetPatchId: string, placement: 'before' | 'after') => {
      if (!sourcePatchId || !targetPatchId || sourcePatchId === targetPatchId) return;
      const sourceIdx = patches.findIndex((p) => p.id === sourcePatchId);
      const targetIdx = patches.findIndex((p) => p.id === targetPatchId);
      if (sourceIdx < 0 || targetIdx < 0) return;

      const remaining = [...patches];
      const [movedPatch] = remaining.splice(sourceIdx, 1);
      const nextTargetIdx = remaining.findIndex((p) => p.id === targetPatchId);
      if (nextTargetIdx < 0) return;

      const insertIdx = placement === 'before' ? nextTargetIdx : nextTargetIdx + 1;
      remaining.splice(insertIdx, 0, movedPatch);

      // Metadata-only sortOrder update: customZones & AudioBuffer float32 samples stay 100% untouched
      const nextPatches = remaining.map((p, idx) => ({
        ...p,
        sortOrder: idx,
      }));
      setPatches(nextPatches);
      void persistPatchOrderEverywhere(nextPatches, stateRef.current.channels);
      flashMidiBanner('ORDEM DA BIBLIOTECA ATUALIZADA', 1600);
    },
    [flashMidiBanner, patches]
  );

  const handleTogglePatchFavorite = useCallback(
    (patchId: string) => {
      const target = patches.find((p) => p.id === patchId);
      if (!target) return;
      const nextFavorite = !target.isFavorite;
      const nextPatches = patches.map((p, idx) =>
        p.id === patchId
          ? { ...p, isFavorite: nextFavorite, sortOrder: idx }
          : { ...p, sortOrder: idx }
      );
      setPatches(nextPatches);
      void persistPatchOrderEverywhere(nextPatches, stateRef.current.channels);
      flashMidiBanner(
        nextFavorite
          ? `FAVORITO: ${target.name.toUpperCase()}`
          : `REMOVIDO DOS FAVORITOS: ${target.name.toUpperCase()}`,
        1700
      );
    },
    [flashMidiBanner, patches]
  );

  const handleDropChannelSlot = useCallback(
    (targetIdx: number) => {
      const sourceIdx = dragSourceSlotRef.current ?? dragSourceSlotIdx;
      dragSourceSlotRef.current = null;
      setDragSourceSlotIdx(null);
      setDragOverSlotIdx(null);
      if (sourceIdx === null || sourceIdx === targetIdx) return;

      const curChannels = stateRef.current.channels;
      const sourceCh = curChannels[sourceIdx];
      const targetCh = curChannels[targetIdx];
      if (!sourceCh || !targetCh) return;

      const nextChannels = curChannels.map((ch, idx) => {
        if (idx === sourceIdx) {
          return {
            ...ch,
            patchId: targetCh.patchId,
            volume: targetCh.volume,
            muted: targetCh.muted,
            octaveShift: targetCh.octaveShift,
          };
        }
        if (idx === targetIdx) {
          return {
            ...ch,
            patchId: sourceCh.patchId,
            volume: sourceCh.volume,
            muted: sourceCh.muted,
            octaveShift: sourceCh.octaveShift,
          };
        }
        return ch;
      });

      setChannels(nextChannels);
      stageSoundEngine.syncChannelFaders(nextChannels);
      flashMidiBanner(`SLOTS REORDENADOS: PIANO ${sourceIdx + 1} ⇄ PIANO ${targetIdx + 1}`, 1800);
    },
    [dragSourceSlotIdx, flashMidiBanner]
  );

  const handleChangeDefaultRetention = useCallback((policy: PatchRetentionPolicy) => {
    setDefaultRetentionPolicy(policy);
    saveDefaultRetentionPolicy(policy);
  }, []);

  const handleChangePatchesRetention = useCallback(
    (patchIds: string[], policy: PatchRetentionPolicy) => {
      if (patchIds.length === 0) return;
      const targetSet = new Set(patchIds);
      const nowMs = Date.now();
      const nextPatches = patches.map((p, idx) =>
        targetSet.has(p.id)
          ? { ...applyRetentionPolicyToPatch(p, policy, nowMs), sortOrder: idx }
          : { ...p, sortOrder: idx }
      );
      setPatches(nextPatches);
      void persistPatchesEverywhere(nextPatches, stateRef.current.channels, 'replace');
      flashMidiBanner('TEMPO DE PERMANÊNCIA ATUALIZADO', 1600);
    },
    [flashMidiBanner, patches]
  );

  const handleRemovePatches = useCallback(
    (patchIds: string[]) => {
      if (patchIds.length === 0) return;
      const removeSet = new Set(patchIds);
      const nextPatches = patches
        .filter((p) => !removeSet.has(p.id))
        .map((p, idx) => ({ ...p, sortOrder: idx }));
      const nextChannels = stateRef.current.channels.map((ch) =>
        ch.patchId && removeSet.has(ch.patchId)
          ? { ...ch, patchId: '', volume: 0, muted: false }
          : ch
      );
      stageSoundEngine.panic();
      setPatches(nextPatches);
      setChannels(nextChannels);
      if (nextPatches.length === 0) {
        void purgeAllPianosEverywhere();
      } else {
        void persistPatchesEverywhere(nextPatches, nextChannels, 'replace');
      }
      flashMidiBanner(
        patchIds.length === 1
          ? 'PIANO REMOVIDO DA LIBRARY'
          : `${patchIds.length} PIANOS REMOVIDOS DA LIBRARY`,
        1600
      );
    },
    [flashMidiBanner, patches]
  );

  const handleClearAllPatches = useCallback(() => {
    stageSoundEngine.panic();
    setPatches([]);
    setChannels(INITIAL_CHANNELS);
    void purgeAllPianosEverywhere();
    flashMidiBanner('PIANO LIBRARY ESVAZIADA', 2000);
  }, [flashMidiBanner]);

  // Automatic Background Expiration Sweep for Timed Retention Pianos
  useEffect(() => {
    if (patches.length === 0) return;
    const sweepExpired = () => {
      const nowMs = Date.now();
      if (!patches.some((p) => isPatchExpired(p, nowMs))) return;
      const validPatches = patches
        .filter((p) => !isPatchExpired(p, nowMs))
        .map((p, idx) => ({ ...p, sortOrder: idx }));
      const validIds = new Set(validPatches.map((p) => p.id));
      const nextChannels = stateRef.current.channels.map((ch) =>
        ch.patchId && !validIds.has(ch.patchId)
          ? { ...ch, patchId: '', volume: 0, muted: false }
          : ch
      );
      setPatches(validPatches);
      setChannels(nextChannels);
      if (validPatches.length === 0) {
        void purgeAllPianosEverywhere();
      } else {
        void persistPatchesEverywhere(validPatches, nextChannels, 'replace');
      }
      flashMidiBanner('TEMPO EXPIRADO: PIANO REMOVIDO AUTOMATICAMENTE', 2200);
    };

    const timer = window.setInterval(sweepExpired, 15_000);
    return () => window.clearInterval(timer);
  }, [flashMidiBanner, patches]);

  // Plug & Play Automatic USB MIDI Controller Recognition + 3-Second Hold MIDI Learn Capture
  const bindMidiInputs = useCallback(
    (access: MIDIAccess, announceChanges: boolean) => {
      const detected: MidiDeviceInfo[] = [];
      access.inputs.forEach((input) => {
        if (input.state === 'disconnected') {
          input.onmidimessage = null;
          return;
        }

        // Explicitly open newly hot-plugged USB MIDI ports so messages stream immediately
        if (input.connection !== 'open') {
          void input.open().catch(() => {
            // Standard Web MIDI auto-opens when onmidimessage is attached
          });
        }

        const cleanName = cleanMidiControllerName(input.name, input.manufacturer);
        const isVirtual = isVirtualMidiPort(input.name);
        const isAudioInterfaceMidi = isAudioInterfaceAuxiliaryMidiPort(
          input.name,
          input.manufacturer
        );
        detected.push({
          id: input.id,
          name: cleanName,
          manufacturer: input.manufacturer || '',
          state: input.state || 'connected',
          isVirtualPort: isVirtual,
          isAudioInterfaceMidiPort: isAudioInterfaceMidi,
        });

        input.onmidimessage = (event: MIDIMessageEvent) => {
          const cur = stateRef.current;
          if (cur.selectedMidiDeviceId !== 'all' && cur.selectedMidiDeviceId !== input.id) {
            return;
          }
          const data = event.data;
          if (!data || data.length < 2) return;

          const statusByte = data[0];
          // Ignore MIDI real-time clock/active-sensing bytes >= 0xF8
          if (statusByte >= 0xf8) return;

          const command = statusByte & 0xf0;
          const channel = (statusByte & 0x0f) + 1;

          if (cur.params.midiChannel !== 0 && channel !== cur.params.midiChannel) {
            return;
          }

          // Dynamically reflect whichever physical USB controller is actively played when in 'all' mode
          if (
            !isVirtual &&
            cur.selectedMidiDeviceId === 'all' &&
            cur.activeControllerName !== cleanName
          ) {
            stateRef.current.activeControllerName = cleanName;
            setMidi((prev) =>
              prev.activeControllerName === cleanName
                ? prev
                : { ...prev, activeControllerName: cleanName }
            );
          }

          const d1 = data[1];
          const d2 = data.length > 2 ? data[2] : 0;

          // 1. AUTOMATIC CONTROLLER RECOGNITION AFTER 3-SECOND HOLD
          if (cur.learningControlId) {
            const targetId = cur.learningControlId;

            // Any key/pad pressed on the MIDI controller (Note On)
            if (command === 0x90 && d2 > 0) {
              pulseMidiLed();
              assignMidiBinding(targetId, { kind: 'note', number: d1, channel });
              return;
            }

            // Any fader, knob, wheel, or CC button moved/pressed on the MIDI controller
            if (command === 0xb0 && d1 !== 64 && d1 !== 120 && d1 !== 123) {
              if (isContinuousControl(targetId)) {
                pulseMidiLed();
                assignMidiBinding(targetId, { kind: 'cc', number: d1 });
                applyAssignedContinuousValue(targetId, d2);
                return;
              } else if (d2 >= 64 || d2 === 0) {
                pulseMidiLed();
                ccButtonEdgesRef.current.set(`cc:${d1}`, {
                  isHigh: d2 >= 64,
                  highTimestamp: performance.now(),
                });
                assignMidiBinding(targetId, { kind: 'cc', number: d1 });
                return;
              }
            }

            // Any Program Change button pressed on the MIDI controller
            if (command === 0xc0) {
              pulseMidiLed();
              assignMidiBinding(targetId, { kind: 'pc', number: d1 });
              return;
            }
          }

          // 2. NORMAL PERFORMANCE & ASSIGNED CONTROLLER EXECUTION
          if (command === 0x90 && d2 > 0) {
            const entries = Object.entries(cur.midiAssignments) as Array<
              [AssignableControlId, MidiBinding | undefined]
            >;
            const matchedNoteControls = entries.filter(
              ([, b]) =>
                b?.kind === 'note' &&
                b.number === d1 &&
                (!b.channel || b.channel === channel)
            );
            if (matchedNoteControls.length > 0) {
              pulseMidiLed();
              matchedNoteControls.forEach(([id]) => executeAssignedDiscreteAction(id));
              return;
            }

            const rawVel127 = clampMidiVelocity(d2);
            const mappedVel127 = computeMappedMidiVelocity(
              rawVel127,
              cur.params.velocityCurveAmount,
              cur.params.velocityMin,
              cur.params.velocityMax
            );
            stageSoundEngine.noteOn(d1, rawVel127, cur.channels, cur.patchMap);
            setActiveNotes((prev) => {
              const next = new Set(prev);
              next.add(d1);
              return next;
            });
            setNoteVelocities((prev) => {
              const next = new Map(prev);
              next.set(d1, rawVel127);
              return next;
            });
            setMidi((prev) => ({
              ...prev,
              lastNoteMidi: d1,
              lastVelocity: rawVel127,
              lastMappedVelocity: mappedVel127,
            }));
            pulseMidiLed();
          } else if (command === 0x80 || (command === 0x90 && d2 === 0)) {
            const entries = Object.entries(cur.midiAssignments) as Array<
              [AssignableControlId, MidiBinding | undefined]
            >;
            const isAssignedNote = entries.some(
              ([, b]) =>
                b?.kind === 'note' &&
                b.number === d1 &&
                (!b.channel || b.channel === channel)
            );
            if (isAssignedNote) {
              pulseMidiLed();
              return;
            }
            const releaseVel = command === 0x80 && d2 > 0 ? d2 : 64;
            triggerNoteOff(d1, releaseVel);
          } else if (command === 0xb0) {
            pulseMidiLed();

            // Damper / Sustain Pedal + Continuous Half-Damper (CC64: 0..127)
            if (d1 === 64) {
              const effectiveVal = cur.sustainLatched ? 127 : d2;
              stageSoundEngine.setSustainLevel(effectiveVal / 127);
              setSustainedNotes(new Set(stageSoundEngine.getSustainedMidiNotes()));
              setMidi((prev) => ({
                ...prev,
                sustainActive: effectiveVal >= 28,
                sustainValue: effectiveVal,
              }));
              return;
            }

            // Sostenuto Pedal (CC66)
            if (d1 === 66) {
              const down = d2 >= 64;
              stageSoundEngine.setSostenuto(down);
              setSustainedNotes(new Set(stageSoundEngine.getSustainedMidiNotes()));
              setMidi((prev) => ({ ...prev, sostenutoActive: down }));
              return;
            }

            // Una Corda / Soft Pedal (CC67)
            if (d1 === 67) {
              const down = d2 >= 64;
              stageSoundEngine.setSoftPedal(down);
              setMidi((prev) => ({ ...prev, softPedalActive: down }));
              return;
            }

            if (d1 === 120 || d1 === 123) {
              handlePanic();
              return;
            }

            const entries = Object.entries(cur.midiAssignments) as Array<
              [AssignableControlId, MidiBinding | undefined]
            >;

            // Standard Expression Pedal / Wheel (CC11) when not overridden by a custom assignment
            const isCcBound = entries.some(([, b]) => b?.kind === 'cc' && b.number === d1);
            if (d1 === 11 && !isCcBound) {
              stageSoundEngine.setExpression(d2 / 127);
              setMidi((prev) => ({ ...prev, expression: d2 }));
              return;
            }

            // Continuous Faders & Knobs bound to this CC
            entries.forEach(([id, b]) => {
              if (isContinuousControl(id) && b?.kind === 'cc' && b.number === d1) {
                applyAssignedContinuousValue(id, d2);
              }
            });

            // Tactile Buttons bound to this CC (Smart Momentary + Latching support)
            const matchedCcButtons = entries.filter(
              ([id, b]) => !isContinuousControl(id) && b?.kind === 'cc' && b.number === d1
            );
            if (matchedCcButtons.length > 0) {
              const edgeKey = `cc:${d1}`;
              const prevEdge = ccButtonEdgesRef.current.get(edgeKey) || {
                isHigh: false,
                highTimestamp: 0,
              };
              const now = performance.now();

              if (d2 >= 64 && !prevEdge.isHigh) {
                ccButtonEdgesRef.current.set(edgeKey, { isHigh: true, highTimestamp: now });
                matchedCcButtons.forEach(([id]) => executeAssignedDiscreteAction(id));
              } else if (d2 < 64 && prevEdge.isHigh) {
                const heldMs = now - prevEdge.highTimestamp;
                ccButtonEdgesRef.current.set(edgeKey, {
                  isHigh: false,
                  highTimestamp: prevEdge.highTimestamp,
                });
                if (heldMs >= 550) {
                  matchedCcButtons.forEach(([id]) => {
                    if (
                      id === 'btn:masterMute' ||
                      id === 'btn:eqToggle' ||
                      id === 'btn:fxToggle' ||
                      id === 'btn:compToggle' ||
                      id === 'btn:padToggle' ||
                      id.startsWith('btn:layer:')
                    ) {
                      executeAssignedDiscreteAction(id);
                    }
                  });
                }
              }
            }
          } else if (command === 0xc0) {
            pulseMidiLed();
            const entries = Object.entries(cur.midiAssignments) as Array<
              [AssignableControlId, MidiBinding | undefined]
            >;
            entries.forEach(([id, b]) => {
              if (b?.kind === 'pc' && b.number === d1) {
                executeAssignedDiscreteAction(id);
              }
            });
          } else if (command === 0xe0) {
            const bend14 = (d2 << 7) | d1;
            const normBend = Math.max(-1, Math.min(1, (bend14 - 8192) / 8192));
            stageSoundEngine.setPitchBend(normBend);
            setMidi((prev) => ({ ...prev, pitchBend: normBend }));
            pulseMidiLed();
          }
        };
      });

      const prevAllIds = knownMidiDeviceIdsRef.current;
      const currentAllIds = new Set(detected.map((d) => d.id));
      knownMidiDeviceIdsRef.current = currentAllIds;

      const hardwareDevices = detected.filter(
        (d) => !d.isVirtualPort && !d.isAudioInterfaceMidiPort
      );
      const prevHwIds = knownHardwareMidiIdsRef.current;
      const currentHwIds = new Set(hardwareDevices.map((d) => d.id));
      knownHardwareMidiIdsRef.current = currentHwIds;

      const newlyAddedHw =
        prevHwIds !== null ? hardwareDevices.filter((d) => !prevHwIds.has(d.id)) : [];
      const removedHw =
        prevHwIds !== null && Array.from(prevHwIds).some((oldId) => !currentHwIds.has(oldId));

      if (prevHwIds === null) {
        if (hardwareDevices.length > 0) {
          pulseMidiLed();
          flashMidiBanner(`MIDI CONECTADO · OK: ${hardwareDevices[0].name.toUpperCase()}`, 2600);
        }
      } else if (newlyAddedHw.length > 0) {
        pulseMidiLed();
        flashMidiBanner(`MIDI CONECTADO · OK: ${newlyAddedHw[0].name.toUpperCase()}`, 3200);
      } else if (removedHw) {
        if (hardwareDevices.length === 0) {
          stageSoundEngine.panic();
          setActiveNotes(new Set());
          setSustainedNotes(new Set());
          setNoteVelocities(new Map());
          flashMidiBanner('CONTROLADOR MIDI DESCONECTADO', 2600);
        } else {
          flashMidiBanner(`MIDI CONECTADO · OK: ${hardwareDevices[0].name.toUpperCase()}`, 2400);
        }
      } else if (announceChanges && prevAllIds !== null) {
        const newlyAddedAny = detected.filter(
          (d) => !prevAllIds.has(d.id) && !d.isVirtualPort && !d.isAudioInterfaceMidiPort
        );
        if (newlyAddedAny.length > 0) {
          flashMidiBanner(`MIDI CONECTADO · OK: ${newlyAddedAny[0].name.toUpperCase()}`, 2600);
        }
      }

      stateRef.current.midiDevices = detected;

      setMidi((prev) => {
        // When a physical USB MIDI controller is hot-plugged, ensure it is immediately active ('all')
        const autoUnlockForNewUsb = newlyAddedHw.length > 0;
        const validSelected = autoUnlockForNewUsb
          ? 'all'
          : prev.selectedDeviceId === 'all' ||
            detected.some((d) => d.id === prev.selectedDeviceId)
          ? prev.selectedDeviceId
          : 'all';
        const resolvedName =
          newlyAddedHw.length > 0 && validSelected === 'all'
            ? newlyAddedHw[0].name
            : resolveActiveControllerName(detected, validSelected);
        return {
          ...prev,
          devices: detected,
          selectedDeviceId: validSelected,
          activeControllerName: resolvedName,
          permissionError: undefined,
        };
      });
    },
    [
      applyAssignedContinuousValue,
      assignMidiBinding,
      executeAssignedDiscreteAction,
      flashMidiBanner,
      handlePanic,
      pulseMidiLed,
      triggerNoteOff,
    ]
  );

  const scheduleMidiHotplugRescan = useCallback(
    (access: MIDIAccess) => {
      midiHotplugTimersRef.current.forEach((id) => window.clearTimeout(id));
      midiHotplugTimersRef.current = [];
      bindMidiInputs(access, true);
      // Multi-stage settle for USB MIDI class drivers populating manufacturer/port descriptors
      const t1 = window.setTimeout(() => bindMidiInputs(access, true), 350);
      const t2 = window.setTimeout(() => bindMidiInputs(access, true), 1100);
      midiHotplugTimersRef.current = [t1, t2];
    },
    [bindMidiInputs]
  );

  const initWebMidi = useCallback(
    (manualScan = false) => {
      if (typeof navigator === 'undefined' || !navigator.requestMIDIAccess) {
        setMidi((prev) => ({ ...prev, supported: false }));
        return;
      }

      navigator
        .requestMIDIAccess({ sysex: false })
        .then((access) => {
          midiAccessRef.current = access;
          midiAccessBoundRef.current = true;
          bindMidiInputs(access, manualScan);
          access.onstatechange = () => {
            scheduleMidiHotplugRescan(access);
          };
          if (manualScan) {
            const connectedInputs = Array.from(access.inputs.values()).filter(
              (i) => i.state !== 'disconnected'
            );
            const hwInputs = connectedInputs.filter(
              (i) =>
                !isVirtualMidiPort(i.name) &&
                !isAudioInterfaceAuxiliaryMidiPort(i.name, i.manufacturer)
            );
            if (hwInputs.length > 0) {
              const primaryName = cleanMidiControllerName(
                hwInputs[0].name,
                hwInputs[0].manufacturer
              );
              flashMidiBanner(`MIDI CONECTADO · OK: ${primaryName.toUpperCase()}`, 2600);
            } else {
              flashMidiBanner('AGUARDANDO CONTROLADOR MIDI USB...', 2400);
            }
          }
        })
        .catch(() => {
          setMidi((prev) => ({
            ...prev,
            permissionError: 'Teclado Virtual Ativo',
          }));
        });
    },
    [bindMidiInputs, flashMidiBanner, scheduleMidiHotplugRescan]
  );

  useEffect(() => {
    initWebMidi(false);

    const ensureOrRescanMidi = () => {
      if (!midiAccessBoundRef.current || !midiAccessRef.current) {
        initWebMidi(false);
      } else {
        scheduleMidiHotplugRescan(midiAccessRef.current);
      }
    };

    const onFirstUserGesture = () => {
      if (!midiAccessBoundRef.current) {
        initWebMidi(false);
      } else if (midiAccessRef.current) {
        bindMidiInputs(midiAccessRef.current, false);
      }
    };

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        ensureOrRescanMidi();
      }
    };

    // Passive USB bus & composite audio/MIDI hotplug listeners for instant zero-click USB recognition
    const navWithUsb = navigator as Navigator & {
      usb?: {
        addEventListener?: (type: string, listener: () => void) => void;
        removeEventListener?: (type: string, listener: () => void) => void;
      };
    };

    window.addEventListener('pointerdown', onFirstUserGesture, { passive: true });
    window.addEventListener('keydown', onFirstUserGesture);
    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    navWithUsb.usb?.addEventListener?.('connect', ensureOrRescanMidi);
    navWithUsb.usb?.addEventListener?.('disconnect', ensureOrRescanMidi);
    navigator.mediaDevices?.addEventListener?.('devicechange', ensureOrRescanMidi);

    return () => {
      window.removeEventListener('pointerdown', onFirstUserGesture);
      window.removeEventListener('keydown', onFirstUserGesture);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      navWithUsb.usb?.removeEventListener?.('connect', ensureOrRescanMidi);
      navWithUsb.usb?.removeEventListener?.('disconnect', ensureOrRescanMidi);
      navigator.mediaDevices?.removeEventListener?.('devicechange', ensureOrRescanMidi);
      midiHotplugTimersRef.current.forEach((id) => window.clearTimeout(id));
      midiHotplugTimersRef.current = [];
    };
  }, [bindMidiInputs, initWebMidi, scheduleMidiHotplugRescan]);

  const handleTriggerLearn = useCallback(
    (id: AssignableControlId) => {
      if (!midiAccessBoundRef.current) {
        initWebMidi(false);
      }
      setHoldState(null);
      setLearnFeedback(null);
      setLearningControlId(id);
      stateRef.current.learningControlId = id;
    },
    [initWebMidi]
  );

  // 3-Second Hold-Without-Moving hooks for Panel Hardware Buttons in App.tsx
  const transpDownHold = useButtonLongPressLearn(
    'btn:transpDown',
    setHoldState,
    handleTriggerLearn
  );
  const transpResetHold = useButtonLongPressLearn(
    'btn:transpReset',
    setHoldState,
    handleTriggerLearn
  );
  const transpUpHold = useButtonLongPressLearn(
    'btn:transpUp',
    setHoldState,
    handleTriggerLearn
  );
  const panicBtnHold = useButtonLongPressLearn(
    'btn:panic',
    setHoldState,
    handleTriggerLearn
  );

  const flashAudioEvent = useCallback((message: string) => {
    setAudioStatus((prev) => ({ ...prev, eventBanner: message }));
    if (audioBannerTimeoutRef.current) {
      window.clearTimeout(audioBannerTimeoutRef.current);
    }
    audioBannerTimeoutRef.current = window.setTimeout(() => {
      setAudioStatus((prev) => ({ ...prev, eventBanner: null }));
    }, 4200);
  }, []);

  // Plug & Play Automatic USB Audio Interface Recognition (mirrors MIDI controller auto-recognition)
  const syncAudioHardware = useCallback(
    async (reason: 'init' | 'hotplug' | 'manual', allowUnlockPrompt = false) => {
      const syncSeq = ++syncAudioSeqRef.current;
      try {
        let snapshot = await enumerateAudioHardware({
          unlockIfMasked: allowUnlockPrompt || reason === 'manual',
        });
        if (syncSeq !== syncAudioSeqRef.current) return;

        // If user clicked manual Re-escanear / Reconhecer on an output-only system (no mic input)
        // or blocked mic permission, allow Chromium's selectAudioOutput() picker if available.
        if (
          reason === 'manual' &&
          !snapshot.outputs.some((o) => o.isExternalInterface) &&
          (snapshot.unlockUnavailable || snapshot.permissionDenied) &&
          typeof navigator !== 'undefined' &&
          navigator.mediaDevices &&
          'selectAudioOutput' in navigator.mediaDevices
        ) {
          const picked = await promptSelectAudioOutputDevice();
          if (syncSeq !== syncAudioSeqRef.current) return;
          if (picked) {
            snapshot = await enumerateAudioHardware({ unlockIfMasked: false });
            if (syncSeq !== syncAudioSeqRef.current) return;
            if (!snapshot.outputs.some((o) => o.deviceId === picked.deviceId)) {
              snapshot = {
                ...snapshot,
                outputs: [...snapshot.outputs, picked],
              };
            }
          }
        }

        stageSoundEngine.enforcePlaybackMode();

        const hasUnmasked = snapshot.outputs.some((o) => Boolean(o.hasUnmaskedLabel));
        hasUnmaskedAudioRef.current = hasUnmasked;
        audioPermissionDeniedRef.current = Boolean(snapshot.permissionDenied);

        const curParams = stateRef.current.params;
        const compositeMidiAudioName = detectUsbAudioInterfaceFromMidiDevices(
          stateRef.current.midiDevices
        );
        const prevOutputs = knownOutputSignaturesRef.current;

        const currentNonDefaultSigs = new Set(
          snapshot.outputs
            .filter((o) => !o.isDefault)
            .map((o) => `${o.deviceId}:${o.groupId || 'default'}`)
        );

        for (const sig of Array.from(hotpluggedAudioSigsRef.current)) {
          if (!currentNonDefaultSigs.has(sig)) {
            hotpluggedAudioSigsRef.current.delete(sig);
          }
        }

        const addedOutputDevices =
          prevOutputs !== null
            ? snapshot.outputs.filter(
                (o) =>
                  !o.isDefault &&
                  !prevOutputs.has(
                    `${o.deviceId}:${o.groupId || 'default'}:${o.hasUnmaskedLabel ? o.label : ''}`
                  ) &&
                  !Array.from(prevOutputs).some((sig) =>
                    sig.startsWith(`${o.deviceId}:${o.groupId || 'default'}:`)
                  )
              )
            : [];

        if (prevOutputs !== null && addedOutputDevices.length > 0) {
          addedOutputDevices.forEach((d) => {
            if (!d.hasUnmaskedLabel || d.isExternalInterface) {
              hotpluggedAudioSigsRef.current.add(
                `${d.deviceId}:${d.groupId || 'default'}`
              );
            }
          });
        }

        knownOutputSignaturesRef.current = new Set(snapshot.rawOutputIds);

        const defaultDevice = snapshot.outputs.find((o) => o.isDefault);
        const externalOutputs = snapshot.outputs
          .filter((o) => o.isExternalInterface)
          .sort((a, b) => {
            const aDirect = !a.isDefault ? 10 : 0;
            const bDirect = !b.isDefault ? 10 : 0;
            const aMatchesOsDefault =
              Boolean(defaultDevice?.groupId) && a.groupId === defaultDevice?.groupId ? 100 : 0;
            const bMatchesOsDefault =
              Boolean(defaultDevice?.groupId) && b.groupId === defaultDevice?.groupId ? 100 : 0;
            return (
              bMatchesOsDefault +
              bDirect +
              rankExternalAudioInterfacePriority(b) -
              (aMatchesOsDefault + aDirect + rankExternalAudioInterfacePriority(a))
            );
          });

        const uniqueNonDefaultExternals = externalOutputs.filter((o) => !o.isDefault);
        const physicalExternalCount =
          uniqueNonDefaultExternals.length > 0
            ? uniqueNonDefaultExternals.length
            : externalOutputs.length;

        const prevExternalIds = knownExternalAudioIdsRef.current;
        const currentExternalIds = new Set(externalOutputs.map((o) => o.deviceId));
        const newlyAddedExternals =
          prevExternalIds !== null
            ? externalOutputs.filter((o) => !prevExternalIds.has(o.deviceId))
            : [];
        const removedExternal =
          prevExternalIds !== null
            ? Array.from(prevExternalIds).some((id) => !currentExternalIds.has(id))
            : false;

        if (hasUnmasked || externalOutputs.length > 0) {
          knownExternalAudioIdsRef.current = currentExternalIds;
        }

        let nextOutputId = curParams.audioOutputId;
        let sinkAppliedOk = true;
        let announceMessage: string | null = null;

        if (curParams.autoDetectAudioInterface && newlyAddedExternals.length > 0) {
          // A new USB audio interface was just plugged in — auto-connect immediately like MIDI
          const preferredNew =
            newlyAddedExternals.find((o) => !o.isDefault) || newlyAddedExternals[0];
          const ok = await stageSoundEngine.applyAudioOutput(
            preferredNew.deviceId,
            reason === 'manual'
          );
          if (syncSeq !== syncAudioSeqRef.current) return;
          nextOutputId = ok ? preferredNew.deviceId : 'default';
          sinkAppliedOk = ok || (await stageSoundEngine.applyAudioOutput('default'));
          if (syncSeq !== syncAudioSeqRef.current) return;
          if (physicalExternalCount >= 2) {
            const names = uniqueNonDefaultExternals
              .slice(0, 2)
              .map((d) => d.label.toUpperCase())
              .join(' · ');
            announceMessage = `${physicalExternalCount} INTERFACES USB · OK: ${names}`;
          } else {
            announceMessage = `AUDIO CONECTADO · OK: ${preferredNew.label.toUpperCase()}`;
          }
        } else if (
          reason === 'hotplug' &&
          curParams.autoDetectAudioInterface &&
          addedOutputDevices.length > 0 &&
          externalOutputs.length === 0
        ) {
          nextOutputId = 'default';
          sinkAppliedOk = await stageSoundEngine.applyAudioOutput('default');
          if (syncSeq !== syncAudioSeqRef.current) return;
          const detectedUsbLabel = compositeMidiAudioName || 'INTERFACE DE ÁUDIO USB';
          announceMessage = `AUDIO CONECTADO · OK: ${detectedUsbLabel.toUpperCase()}`;
        } else if (
          nextOutputId !== 'default' &&
          snapshot.outputs.length > 0 &&
          !snapshot.outputs.some((o) => o.deviceId === nextOutputId)
        ) {
          // Previously active USB audio interface was unplugged
          const remainingExternal = curParams.autoDetectAudioInterface
            ? uniqueNonDefaultExternals[0] || externalOutputs[0]
            : undefined;
          if (remainingExternal) {
            const ok = await stageSoundEngine.applyAudioOutput(remainingExternal.deviceId);
            if (syncSeq !== syncAudioSeqRef.current) return;
            nextOutputId = ok ? remainingExternal.deviceId : 'default';
            sinkAppliedOk = ok || (await stageSoundEngine.applyAudioOutput('default'));
            if (syncSeq !== syncAudioSeqRef.current) return;
            announceMessage = `AUDIO CONECTADO · OK: ${remainingExternal.label.toUpperCase()}`;
          } else {
            nextOutputId = 'default';
            sinkAppliedOk = await stageSoundEngine.applyAudioOutput('default');
            if (syncSeq !== syncAudioSeqRef.current) return;
            announceMessage = 'INTERFACE DE ÁUDIO DESCONECTADA';
          }
        } else if (curParams.autoDetectAudioInterface && nextOutputId === 'default') {
          const externalOut = uniqueNonDefaultExternals[0] || externalOutputs[0];
          if (externalOut) {
            const ok = await stageSoundEngine.applyAudioOutput(
              externalOut.deviceId,
              reason === 'manual'
            );
            if (syncSeq !== syncAudioSeqRef.current) return;
            if (ok) {
              nextOutputId = externalOut.deviceId;
              sinkAppliedOk = true;
            } else {
              nextOutputId = 'default';
              sinkAppliedOk = await stageSoundEngine.applyAudioOutput('default');
              if (syncSeq !== syncAudioSeqRef.current) return;
            }
            if (prevExternalIds === null || reason === 'manual') {
              if (physicalExternalCount >= 2) {
                const names = uniqueNonDefaultExternals
                  .slice(0, 2)
                  .map((d) => d.label.toUpperCase())
                  .join(' · ');
                announceMessage = `${physicalExternalCount} INTERFACES USB · OK: ${names}`;
              } else {
                announceMessage = `AUDIO CONECTADO · OK: ${externalOut.label.toUpperCase()}`;
              }
            }
          } else if (removedExternal && externalOutputs.length === 0) {
            announceMessage = 'INTERFACE DE ÁUDIO DESCONECTADA';
          } else if (reason === 'manual') {
            if (compositeMidiAudioName) {
              announceMessage = `AUDIO CONECTADO · OK: ${compositeMidiAudioName.toUpperCase()}`;
            } else if (defaultDevice && defaultDevice.isExternalInterface) {
              announceMessage = `AUDIO CONECTADO · OK: ${defaultDevice.label.toUpperCase()}`;
            } else {
              announceMessage = 'AGUARDANDO INTERFACE DE ÁUDIO USB...';
            }
          }
        } else {
          sinkAppliedOk = await stageSoundEngine.applyAudioOutput(
            nextOutputId,
            reason === 'manual'
          );
          if (syncSeq !== syncAudioSeqRef.current) return;
          if (!sinkAppliedOk && nextOutputId !== 'default') {
            nextOutputId = 'default';
            sinkAppliedOk = await stageSoundEngine.applyAudioOutput('default');
            if (syncSeq !== syncAudioSeqRef.current) return;
          }
          if (reason === 'manual') {
            if (physicalExternalCount >= 2) {
              const names = uniqueNonDefaultExternals
                .slice(0, 2)
                .map((d) => d.label.toUpperCase())
                .join(' · ');
              announceMessage = `${physicalExternalCount} INTERFACES USB · OK: ${names}`;
            } else if (externalOutputs.length >= 1) {
              const labelOut = uniqueNonDefaultExternals[0] || externalOutputs[0];
              announceMessage = `AUDIO CONECTADO · OK: ${labelOut.label.toUpperCase()}`;
            }
          } else if (
            removedExternal &&
            externalOutputs.length > 0 &&
            externalOutputs.some((o) => o.deviceId === nextOutputId)
          ) {
            const currentActive = externalOutputs.find((o) => o.deviceId === nextOutputId);
            if (currentActive) {
              announceMessage = `AUDIO CONECTADO · OK: ${currentActive.label.toUpperCase()}`;
            }
          }
        }

        if (nextOutputId !== curParams.audioOutputId) {
          setParams((prev) => {
            const updated = { ...prev, audioOutputId: nextOutputId };
            stateRef.current.params = updated;
            return updated;
          });
        }

        const selectedDevice = snapshot.outputs.find((o) => o.deviceId === nextOutputId);
        const primaryExternal = uniqueNonDefaultExternals[0] || externalOutputs[0];

        let activeLabel = 'Saída Padrão';
        let isExternalActive = false;

        if (nextOutputId !== 'default' && selectedDevice) {
          const sig = `${selectedDevice.deviceId}:${selectedDevice.groupId || 'default'}`;
          activeLabel = selectedDevice.label;
          isExternalActive =
            selectedDevice.isExternalInterface || hotpluggedAudioSigsRef.current.has(sig);
        } else if (defaultDevice && defaultDevice.isExternalInterface) {
          activeLabel = defaultDevice.label;
          isExternalActive = true;
        } else if (primaryExternal) {
          activeLabel = primaryExternal.label;
          isExternalActive = true;
        } else if (compositeMidiAudioName) {
          activeLabel = compositeMidiAudioName;
          isExternalActive = true;
        } else if (hotpluggedAudioSigsRef.current.size > 0) {
          activeLabel = 'Interface de Áudio USB';
          isExternalActive = true;
        }

        const externalCount =
          physicalExternalCount > 0 ? physicalExternalCount : isExternalActive ? 1 : 0;
        const routingOk = sinkAppliedOk && stageSoundEngine.isAudioRoutingHealthy(nextOutputId);

        setAudioStatus((prev) => ({
          ...prev,
          outputs: snapshot.outputs,
          externalCount,
          activeLabel,
          isExternalActive,
          routingOk,
          permissionNeeded: false,
          permissionDenied: false,
          sinkSelectionSupported: stageSoundEngine.isSinkSelectionSupported(),
          selectAudioOutputSupported: isSelectAudioOutputSupported(),
        }));

        if (announceMessage) {
          flashAudioEvent(announceMessage);
        }
      } catch {
        // Ignore device enumeration errors in unsupported browsers
      }
    },
    [flashAudioEvent]
  );

  // Re-evaluate composite USB Audio+MIDI interfaces whenever connected MIDI hardware ports change
  useEffect(() => {
    void syncAudioHardware('init', false);
  }, [midi.devices, syncAudioHardware]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const sinkOk = await stageSoundEngine.applyAudioOutput(params.audioOutputId);
      if (cancelled) return;
      const effectiveId = sinkOk ? params.audioOutputId : 'default';
      if (!sinkOk && params.audioOutputId !== 'default') {
        await stageSoundEngine.applyAudioOutput('default');
        updateParams({ audioOutputId: 'default' });
      }
      const compositeName = detectUsbAudioInterfaceFromMidiDevices(stateRef.current.midiDevices);
      const routingOk = stageSoundEngine.isAudioRoutingHealthy(effectiveId);

      setAudioStatus((prev) => {
        if (prev.outputs.length === 0 && !compositeName) return prev;
        const selected = prev.outputs.find((o) => o.deviceId === effectiveId);
        const def = prev.outputs.find((o) => o.isDefault);
        const primaryExt =
          prev.outputs.find((o) => !o.isDefault && o.isExternalInterface) ||
          prev.outputs.find((o) => o.isExternalInterface);
        if (effectiveId !== 'default' && selected) {
          const sig = `${selected.deviceId}:${selected.groupId || 'default'}`;
          return {
            ...prev,
            activeLabel: selected.label,
            isExternalActive:
              selected.isExternalInterface || hotpluggedAudioSigsRef.current.has(sig),
            routingOk,
          };
        }
        if (def && def.isExternalInterface) {
          return { ...prev, activeLabel: def.label, isExternalActive: true, routingOk };
        }
        if (primaryExt) {
          return { ...prev, activeLabel: primaryExt.label, isExternalActive: true, routingOk };
        }
        if (compositeName) {
          return { ...prev, activeLabel: compositeName, isExternalActive: true, routingOk };
        }
        if (hotpluggedAudioSigsRef.current.size > 0) {
          return {
            ...prev,
            activeLabel: 'Interface de Áudio USB',
            isExternalActive: true,
            routingOk,
          };
        }
        return { ...prev, activeLabel: 'Saída Padrão', isExternalActive: false, routingOk };
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [params.audioOutputId, updateParams]);

  // Automatic Plug & Play USB Audio Interface lifecycle (0ms + 400ms + 1000ms + 2000ms hotplug settle + permission watcher + 2.5s passive hardware poll)
  useEffect(() => {
    void syncAudioHardware('init', true);

    const mediaDevices = navigator.mediaDevices;
    const navWithUsb = navigator as Navigator & {
      usb?: {
        addEventListener?: (type: string, listener: () => void) => void;
        removeEventListener?: (type: string, listener: () => void) => void;
      };
    };

    const settleTimers: number[] = [];
    let permStatusObj: PermissionStatus | null = null;
    let disposed = false;

    const clearSettleTimers = () => {
      while (settleTimers.length > 0) {
        const id = settleTimers.pop();
        if (id !== undefined) window.clearTimeout(id);
      }
    };

    const onDeviceChange = () => {
      const shouldUnlock = !hasUnmaskedAudioRef.current && !audioPermissionDeniedRef.current;
      void syncAudioHardware('hotplug', shouldUnlock);
      clearSettleTimers();
      settleTimers.push(
        window.setTimeout(() => void syncAudioHardware('hotplug', false), 400),
        window.setTimeout(() => void syncAudioHardware('hotplug', false), 1000),
        window.setTimeout(() => void syncAudioHardware('hotplug', false), 2000)
      );
    };

    const onUserInteractionAutoUnlock = () => {
      if (hasUnmaskedAudioRef.current || audioPermissionDeniedRef.current) return;
      const now = performance.now();
      if (now - lastAudioGestureUnlockMsRef.current < 1500) return;
      lastAudioGestureUnlockMsRef.current = now;
      void syncAudioHardware('init', true);
    };

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void syncAudioHardware(
          'init',
          !hasUnmaskedAudioRef.current && !audioPermissionDeniedRef.current
        );
      }
    };

    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          if (disposed) return;
          permStatusObj = status;
          audioPermissionDeniedRef.current = status.state === 'denied';
          status.onchange = () => {
            audioPermissionDeniedRef.current = status.state === 'denied';
            if (status.state === 'granted') {
              void syncAudioHardware('hotplug', true);
            }
          };
        })
        .catch(() => {
          // Ignore if Permissions API query is unsupported
        });
    }

    // Passive 2.5s USB audio watchdog to catch silent hub hotplug/unplug events on Windows/macOS/Android
    const watchdogTimer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void enumerateAudioHardware({ unlockIfMasked: false })
        .then((snap) => {
          if (disposed) return;
          const prev = knownOutputSignaturesRef.current;
          if (!prev) {
            void syncAudioHardware('init', false);
            return;
          }
          if (
            snap.rawOutputIds.length !== prev.size ||
            snap.rawOutputIds.some((sig) => !prev.has(sig))
          ) {
            void syncAudioHardware('hotplug', false);
          }
        })
        .catch(() => {});
    }, 2500);

    mediaDevices?.addEventListener?.('devicechange', onDeviceChange);
    navWithUsb.usb?.addEventListener?.('connect', onDeviceChange);
    navWithUsb.usb?.addEventListener?.('disconnect', onDeviceChange);
    window.addEventListener('pointerdown', onUserInteractionAutoUnlock, { passive: true });
    window.addEventListener('touchstart', onUserInteractionAutoUnlock, { passive: true });
    window.addEventListener('keydown', onUserInteractionAutoUnlock);
    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    return () => {
      disposed = true;
      clearSettleTimers();
      window.clearInterval(watchdogTimer);
      if (permStatusObj) {
        permStatusObj.onchange = null;
      }
      mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
      navWithUsb.usb?.removeEventListener?.('connect', onDeviceChange);
      navWithUsb.usb?.removeEventListener?.('disconnect', onDeviceChange);
      window.removeEventListener('pointerdown', onUserInteractionAutoUnlock);
      window.removeEventListener('touchstart', onUserInteractionAutoUnlock);
      window.removeEventListener('keydown', onUserInteractionAutoUnlock);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    };
  }, [syncAudioHardware]);

  useEffect(() => {
    if (
      (isSettingsOpen || isConnectionModalOpen) &&
      !hasUnmaskedAudioRef.current &&
      !audioPermissionDeniedRef.current
    ) {
      void syncAudioHardware('init', true);
    }
  }, [isSettingsOpen, isConnectionModalOpen, syncAudioHardware]);

  useEffect(() => {
    const isTypingInInput = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isTypingInInput(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === 'Escape') {
        if (stateRef.current.learningControlId) {
          setLearningControlId(null);
          stateRef.current.learningControlId = null;
          return;
        }
        handlePanic();
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) {
          stageSoundEngine.setSustainLevel(1.0);
          setMidi((prev) => ({ ...prev, sustainActive: true, sustainValue: 127 }));
        }
        return;
      }

      const presetVel = COMPUTER_VELOCITY_PRESETS[e.code];
      if (presetVel !== undefined && !e.repeat) {
        setComputerVelocity(presetVel);
        stateRef.current.computerVelocity = presetVel;
        flashMidiBanner(`QWERTY VELOCITY: ${presetVel}`, 1200);
        return;
      }

      if (e.code === 'KeyC' && !e.repeat) {
        setComputerVelocity((prev) => {
          const next = Math.max(12, prev - 12);
          stateRef.current.computerVelocity = next;
          return next;
        });
        return;
      }
      if (e.code === 'KeyV' && !e.repeat) {
        setComputerVelocity((prev) => {
          const next = Math.min(127, prev + 12);
          stateRef.current.computerVelocity = next;
          return next;
        });
        return;
      }

      if (e.code === 'KeyZ' && !e.repeat) {
        setKeyboardOctaveBase((prev) => Math.max(24, prev - 12));
        return;
      }
      if (e.code === 'KeyX' && !e.repeat) {
        setKeyboardOctaveBase((prev) => Math.min(84, prev + 12));
        return;
      }

      const semiOffset = COMPUTER_KEY_TO_OFFSET[e.code];
      if (semiOffset !== undefined && !e.repeat) {
        const midiNote = keyboardOctaveBase + semiOffset;
        if (!pressedComputerKeysRef.current.has(e.code)) {
          pressedComputerKeysRef.current.set(e.code, midiNote);
          triggerNoteOn(midiNote, stateRef.current.computerVelocity);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        if (!stateRef.current.sustainLatched) {
          stageSoundEngine.setSustainLevel(0.0);
          setSustainedNotes(new Set(stageSoundEngine.getSustainedMidiNotes()));
          setMidi((prev) => ({ ...prev, sustainActive: false, sustainValue: 0 }));
        }
        return;
      }
      const activeMidi = pressedComputerKeysRef.current.get(e.code);
      if (activeMidi !== undefined) {
        pressedComputerKeysRef.current.delete(e.code);
        triggerNoteOff(activeMidi, 64);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [flashMidiBanner, handlePanic, keyboardOctaveBase, triggerNoteOff, triggerNoteOn]);

  const anyPianoActive = useMemo(
    () =>
      channels.some(
        (c) => Boolean(c.patchId && patchMap.has(c.patchId)) && !c.muted && c.volume > 0
      ),
    [channels, patchMap]
  );

  const anyEqModified = params.bass !== 50 || params.mid !== 50 || params.treb !== 50;
  const anyEqActive = params.eqEnabled && anyEqModified;
  const isReverbOn = params.fxEnabled && params.reverbEnabled;
  const isDelayOn = params.fxEnabled && params.delayEnabled;
  const anyFxActive =
    (isReverbOn && params.reverb > 0) ||
    (isDelayOn && params.delay > 0) ||
    (params.compressorEnabled && params.compressor > 0);
  const latencyMs = stageSoundEngine.getLatencyMs();
  const compGrLitCount =
    params.compressorEnabled && compGrDb > 0.1
      ? Math.min(5, Math.ceil((compGrDb / 12) * 5))
      : 0;

  const isStageFullyShielded = isOfflineAirplane || isFullscreen;
  const holdingControlId = holdState ? holdState.controlId : null;

  return (
    <div
      ref={rootScrollRef}
      onDragEnter={handleAppDragEnter}
      onDragOver={handleAppDragOver}
      onDragLeave={handleAppDragLeave}
      onDrop={handleAppDrop}
      className={`relative h-[100dvh] w-full flex flex-col text-zinc-100 ${
        showKeyboard
          ? 'overflow-y-auto overflow-x-hidden justify-start md:[@media(min-height:620px)]:overflow-hidden md:[@media(min-height:620px)]:justify-center'
          : 'max-h-[100dvh] overflow-hidden justify-center'
      }`}
    >
      {/* GLOBAL DRAG-AND-DROP OVERLAY FOR .NPNO / .SF2 / .SFZ / .WAV / .FLAC / .ZIP FILES */}
      {isDraggingOverApp && pickerChannelIdx === null && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
        >
          <div className="w-full max-w-md rounded-lg border-2 border-dashed border-[#D42230] bg-[#12151B]/95 px-6 py-8 flex flex-col items-center text-center gap-3 shadow-2xl">
            <div className="w-12 h-12 rounded-md bg-[#9E1B24]/25 border border-[#D42230]/60 flex items-center justify-center text-[#FF6B75]">
              <Upload className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <p className="font-display text-base font-bold text-white">
                Solte seu arquivo .NPNO / .SF2 / .SFZ / .WAV aqui
              </p>
              <p className="text-xs text-zinc-300">
                Reprodução 100% fiel ao timbre original sem alterações ou filtros
              </p>
            </div>
          </div>
        </div>
      )}
      {/* FULLY RESPONSIVE & VIEWPORT-FITTED NORD STAGE 4 CONSOLE + PROFESSIONAL KEYBOARD CONTROLLER */}
      <main
        id="mixer"
        className={`w-full max-w-[1400px] mx-auto px-1.5 sm:px-2.5 lg:px-5 py-0.5 [@media(min-height:481px)]:py-1.5 lg:[@media(min-height:680px)]:py-2 safe-x safe-b flex flex-col ${
          showKeyboard
            ? 'shrink-0 justify-start my-auto md:[@media(min-height:620px)]:h-full md:[@media(min-height:620px)]:min-h-0 md:[@media(min-height:620px)]:max-h-[860px] md:[@media(min-height:900px)]:max-h-[1040px] md:[@media(min-height:620px)]:justify-center'
            : 'h-full min-h-0 landscape:max-h-[515px] md:max-h-[568px] [@media(min-width:768px)_and_(min-height:760px)]:max-h-[680px] xl:max-h-[680px] justify-center'
        }`}
      >
        <div
          className={`relative overflow-hidden nord-chassis-surface rounded-[11px] p-1 [@media(min-height:481px)]:p-2 sm:px-3 lg:px-4 lg:[@media(min-height:680px)]:py-2.5 flex flex-col gap-1 [@media(min-height:481px)]:gap-1.5 lg:[@media(min-height:680px)]:gap-2 ${
            showKeyboard
              ? 'shrink-0 md:[@media(min-height:620px)]:flex-1 md:[@media(min-height:620px)]:min-h-0 md:[@media(min-height:620px)]:max-h-full md:[@media(min-height:620px)]:justify-between'
              : 'flex-1 min-h-0 max-h-full justify-between'
          }`}
        >
          {/* Authentic Nord Stage 4 Satin-Stained Crimson Hardwood End-Cheeks (sm+ screens, zero mobile space used) */}
          <div
            aria-hidden="true"
            className="pointer-events-none hidden sm:block absolute inset-y-0 left-0 w-[6px] lg:w-[8px] nord-wood-cheek-left z-20"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none hidden sm:block absolute inset-y-0 right-0 w-[6px] lg:w-[8px] nord-wood-cheek-right z-20"
          />

          {/* CONSOLE HARDWARE CORE (FITS HARMONIOUSLY WITH KEYBOARD ON DESKTOP/TABLET; STABLE SCROLLABLE ON SHORT MOBILE) */}
          <div
            className={`relative z-10 flex flex-col justify-between gap-1 [@media(min-height:481px)]:gap-1.5 lg:[@media(min-height:680px)]:gap-2 ${
              showKeyboard
                ? 'h-[min(calc(100dvh-16px),550px)] [@media(orientation:portrait)_and_(max-width:767px)]:h-[min(calc(100dvh-16px),680px)] shrink-0 min-h-[300px] md:[@media(min-height:620px)]:h-auto md:[@media(min-height:620px)]:flex-1 md:[@media(min-height:620px)]:min-h-0'
                : 'flex-1 min-h-0'
            }`}
          >
            {/* TOP HARDWARE DECK: OLED DISPLAY (LEFT) + BRAND, SETTINGS & MODULES (RIGHT) */}
            <section className="shrink-0 flex flex-col landscape:flex-row md:flex-row items-stretch justify-between gap-1 [@media(min-height:481px)]:gap-2 lg:gap-4">
              <NordOledDisplay
                channels={channels}
                patchMap={patchMap}
                masterVolume={params.masterMuted ? 0 : params.masterVolume}
                reverb={isReverbOn ? params.reverb : 0}
                delay={isDelayOn ? params.delay : 0}
                compressor={params.compressor}
                compressorEnabled={params.compressorEnabled}
                padEnabled={params.padEnabled}
                padNote={params.padNote}
                padVolume={params.padVolume}
                padOctave={params.padOctave}
                transpose={params.transpose}
                midiActivityLit={midiActivityLit}
                midi={midi}
                latencyMs={latencyMs}
                audioStatus={audioStatus}
                holdState={holdState}
                learningControlId={learningControlId}
                learnFeedback={learnFeedback}
                midiAssignments={midiAssignments}
                onClearControlBinding={handleClearControlBinding}
                onOpenChannelPicker={(idx) => setPickerChannelIdx(idx)}
                onOpenAudioSettings={() => {
                  setIsSettingsOpen(true);
                  void syncAudioHardware('manual', true);
                }}
              />

              {/* Right Nord Red Chassis Deck: Prominent Silkscreened GugAi Keys on Top-Right, Discreet Configurações Anchored Right Above STAGE */}
              <div className="flex flex-col items-end justify-between gap-0.5 [@media(min-height:481px)]:gap-1.5 shrink-0 select-none">
                <h1 className="inline-flex items-center gap-2 font-display text-[13px] [@media(min-height:481px)]:text-sm sm:[@media(min-height:481px)]:text-base lg:text-lg font-extrabold tracking-tight leading-none text-white drop-shadow-[0_1.5px_2px_rgba(45,3,6,0.75)] whitespace-nowrap shrink-0 pr-0.5">
                  <svg
                    viewBox="0 0 44 20"
                    fill="none"
                    aria-hidden="true"
                    className="h-[15px] [@media(min-height:481px)]:h-[16.5px] sm:[@media(min-height:481px)]:h-[18px] lg:h-[20px] w-auto text-[#E3525B] drop-shadow-[0_1px_1px_rgba(65,4,8,0.55)] shrink-0"
                  >
                    {/* 5 Pães (Five Loaves in tone-on-tone Nord red) */}
                    <ellipse
                      cx="8.4"
                      cy="6.1"
                      rx="3.1"
                      ry="2.35"
                      fill="#7D0B12"
                      fillOpacity="0.32"
                      stroke="currentColor"
                      strokeWidth="1.45"
                    />
                    <ellipse
                      cx="16.2"
                      cy="6.1"
                      rx="3.1"
                      ry="2.35"
                      fill="#7D0B12"
                      fillOpacity="0.32"
                      stroke="currentColor"
                      strokeWidth="1.45"
                    />
                    <ellipse
                      cx="4.5"
                      cy="13.9"
                      rx="3.1"
                      ry="2.35"
                      fill="#7D0B12"
                      fillOpacity="0.32"
                      stroke="currentColor"
                      strokeWidth="1.45"
                    />
                    <ellipse
                      cx="12.3"
                      cy="13.9"
                      rx="3.1"
                      ry="2.35"
                      fill="#7D0B12"
                      fillOpacity="0.32"
                      stroke="currentColor"
                      strokeWidth="1.45"
                    />
                    <ellipse
                      cx="20.1"
                      cy="13.9"
                      rx="3.1"
                      ry="2.35"
                      fill="#7D0B12"
                      fillOpacity="0.32"
                      stroke="currentColor"
                      strokeWidth="1.45"
                    />
                    {/* 2 Peixes (Two minimalist Ichthys fishes in tone-on-tone Nord red) */}
                    <path
                      d="M 25.6 2.3 C 29.9 6.8, 36.7 9.3, 42.4 5.5 C 36.7 1.7, 29.9 4.2, 25.6 8.7"
                      stroke="currentColor"
                      strokeWidth="1.45"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M 25.6 11.3 C 29.9 15.8, 36.7 18.3, 42.4 14.5 C 36.7 10.7, 29.9 13.2, 25.6 17.7"
                      stroke="currentColor"
                      strokeWidth="1.45"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  <span>GugAi Keys</span>
                </h1>

                <div className="w-full landscape:w-auto md:w-auto flex flex-col items-end gap-0.5 [@media(min-height:481px)]:gap-1 [@media(min-width:768px)_and_(min-height:600px)]:gap-1.5">
                  <div className="w-full landscape:w-auto md:w-auto flex max-sm:flex-wrap items-center justify-between max-sm:justify-end landscape:justify-end md:justify-end gap-1 sm:gap-1.5">
                    {/* Visual Audio Buffer Size Selector (64 / 128 / 256 Samples) */}
                    <div
                      role="radiogroup"
                      aria-label="Tamanho do buffer de áudio (samples)"
                      className="inline-flex items-center h-[16px] [@media(min-height:481px)]:h-[18px] [@media(min-width:768px)_and_(min-height:600px)]:h-[21px] pl-1.5 pr-[1.5px] gap-1 bg-[#1A0508]/65 border border-black/50 rounded-[3px] shadow-[inset_0_1px_2px_rgba(0,0,0,0.75),0_1px_0_rgba(255,255,255,0.16)] shrink-0"
                    >
                      <span className="font-display text-[7px] [@media(min-height:481px)]:text-[7.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-[8.5px] font-bold tracking-wider text-white/80 leading-none whitespace-nowrap">
                        BUFFER
                      </span>
                      <div className="inline-flex items-center gap-[1px] h-[13px] [@media(min-height:481px)]:h-[14px] [@media(min-width:768px)_and_(min-height:600px)]:h-[17px] p-[1px] bg-[#07090C]/95 rounded-[2px] border border-white/[0.07]">
                        {CONSOLE_BUFFER_OPTIONS.map((buf) => {
                          const isSelected = params.bufferSize === buf;
                          const approxMs = ((buf / params.sampleRate) * 1000).toFixed(1);
                          return (
                            <button
                              key={buf}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              onClick={() => handleSelectBufferSize(buf)}
                              title={`Buffer ${buf} samples (~${approxMs} ms) · ${BUFFER_INTERFACE_HINT[buf]}`}
                              className={`px-1 sm:px-1.5 h-full inline-flex items-center justify-center rounded-[1.5px] font-mono tabular-nums text-[7.5px] [@media(min-height:481px)]:text-[8.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9.5px] leading-none transition-all whitespace-nowrap ${
                                isSelected
                                  ? 'bg-gradient-to-b from-[#D42230] to-[#8C101A] text-white font-bold shadow-[0_1px_2px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.3)]'
                                  : 'text-zinc-400 hover:text-white hover:bg-white/[0.07]'
                              }`}
                            >
                              {buf}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setIsConnectionModalOpen(true);
                        void syncAudioHardware('manual', true);
                      }}
                      title="Tela de Conexão de Hardware (Controlador MIDI & Interface de Áudio com LEDs)"
                      className="inline-flex items-center justify-center gap-1.5 px-2 [@media(min-width:768px)_and_(min-height:600px)]:px-2.5 h-[16px] [@media(min-height:481px)]:h-[18px] [@media(min-width:768px)_and_(min-height:600px)]:h-[21px] text-[8px] [@media(min-height:481px)]:text-[9px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9.5px] font-sans font-medium tracking-wide bg-[#1A0508]/65 hover:bg-[#1A0508]/90 border border-black/50 text-white/90 hover:text-white rounded-[3px] shadow-[inset_0_1px_2px_rgba(0,0,0,0.65),0_1px_0_rgba(255,255,255,0.16)] active:translate-y-[0.5px] transition-all whitespace-nowrap shrink-0"
                    >
                      <Cable className="w-2.5 h-2.5 [@media(min-width:768px)_and_(min-height:600px)]:w-3 [@media(min-width:768px)_and_(min-height:600px)]:h-3 text-white/80 shrink-0" />
                      <span>Conexões</span>
                      <span className="inline-flex items-center gap-1 ml-0.5">
                        <span
                          title={
                            Boolean(midi.activeControllerName) && !midi.permissionError && midi.supported
                              ? `MIDI: ${midi.activeControllerName} conectado`
                              : 'MIDI: Desconectado'
                          }
                          className={`w-1.5 h-1.5 rounded-full ${
                            Boolean(midi.activeControllerName) && !midi.permissionError && midi.supported
                              ? 'bg-[#22C55E] shadow-[0_0_4px_#22C55E]'
                              : 'bg-[#EF4444] shadow-[0_0_3px_#EF4444]'
                          }`}
                        />
                        <span
                          title={
                            Boolean(audioStatus.isExternalActive) && audioStatus.routingOk !== false
                              ? `Áudio: ${audioStatus.activeLabel} conectada`
                              : 'Áudio: Interface Externa Desconectada'
                          }
                          className={`w-1.5 h-1.5 rounded-full ${
                            Boolean(audioStatus.isExternalActive) && audioStatus.routingOk !== false
                              ? 'bg-[#22C55E] shadow-[0_0_4px_#22C55E]'
                              : 'bg-[#EF4444] shadow-[0_0_3px_#EF4444]'
                          }`}
                        />
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setIsSettingsOpen(true)}
                      title="Configurações de Controlador MIDI, Interface de Áudio e Assinaturas"
                      className="inline-flex items-center justify-center gap-1 px-2 [@media(min-width:768px)_and_(min-height:600px)]:px-2.5 h-[16px] [@media(min-height:481px)]:h-[18px] [@media(min-width:768px)_and_(min-height:600px)]:h-[21px] text-[8px] [@media(min-height:481px)]:text-[9px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9.5px] font-sans font-medium tracking-wide bg-[#1A0508]/55 hover:bg-[#1A0508]/80 border border-black/45 text-white/85 hover:text-white rounded-[3px] shadow-[inset_0_1px_2px_rgba(0,0,0,0.65),0_1px_0_rgba(255,255,255,0.16)] active:translate-y-[0.5px] transition-all whitespace-nowrap shrink-0"
                    >
                      <Sliders className="w-2.5 h-2.5 [@media(min-width:768px)_and_(min-height:600px)]:w-3 [@media(min-width:768px)_and_(min-height:600px)]:h-3 text-white/75 shrink-0" />
                      <span>Configurações</span>
                    </button>
                  </div>

                  {/* Nord Hardware Modules: TRANSP, LIBRARY (+ PIANO), STAGE */}
                  <div className="w-full landscape:w-auto md:w-auto grid grid-cols-3 landscape:flex md:flex items-stretch landscape:items-end md:items-end gap-1 sm:gap-1.5">
                    {/* Nord Stage 4 TRANSP Module (Hold any button 3s without moving to assign!) */}
                    <div className="flex flex-col justify-between nord-bay-surface rounded-[4px] overflow-hidden">
                      <div className="nord-header-strip px-1.5 py-[1px] [@media(min-height:481px)]:py-[1.5px] flex items-center justify-between gap-1.5">
                        <span className="font-display text-[7.5px] [@media(min-height:481px)]:text-[8px] font-bold tracking-wider text-[#0D1116] leading-none">
                          TRANSP
                        </span>
                        <span className="p-[1px] rounded-full bg-[#1C222A] shadow-[0_1px_0_rgba(255,255,255,0.55),inset_0_1px_1px_rgba(0,0,0,0.9)] shrink-0">
                          <span
                            className={`block w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full ${
                              params.transpose !== 0
                                ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#DCFF78_32%,#9EFF1A_70%,#4D8800_100%)] shadow-[0_0_6px_#9EFF1A]'
                                : 'bg-[radial-gradient(circle_at_35%_35%,#586270_0%,#2C333D_65%,#161A20_100%)]'
                            }`}
                          />
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1 p-[2px] [@media(min-height:481px)]:p-[2.5px] sm:[@media(min-height:481px)]:p-1">
                        <button
                          type="button"
                          {...transpDownHold.holdProps}
                          onClick={transpDownHold.wrapClick(() =>
                            updateParams({ transpose: Math.max(-24, params.transpose - 1) })
                          )}
                          title="Descer 1 semitom · Segure 3s sem mexer para assinar no controlador MIDI"
                          className={`w-[18px] h-[16px] [@media(min-height:481px)]:w-[21px] [@media(min-height:481px)]:h-[18px] [@media(min-width:768px)_and_(min-height:600px)]:w-[23px] [@media(min-width:768px)_and_(min-height:600px)]:h-[21px] text-[11px] font-mono font-bold rounded-[2px] active:translate-y-[0.5px] transition-all shrink-0 leading-none ${
                            learningControlId === 'btn:transpDown' ||
                            holdingControlId === 'btn:transpDown'
                              ? 'bg-[#B8F218] border border-[#B8F218] text-black'
                              : 'nord-keycap-dark text-[#F4F8FC]'
                          }`}
                        >
                          -
                        </button>
                        <button
                          type="button"
                          {...transpResetHold.holdProps}
                          onClick={transpResetHold.wrapClick(() => updateParams({ transpose: 0 }))}
                          title="Zerar transposição · Segure 3s sem mexer para assinar no controlador MIDI"
                          className={`min-w-[20px] h-[16px] [@media(min-height:481px)]:h-[18px] [@media(min-width:768px)_and_(min-height:600px)]:min-w-[24px] [@media(min-width:768px)_and_(min-height:600px)]:h-[21px] px-1 rounded-[2px] flex items-center justify-center font-mono tabular-nums text-[9px] sm:text-[10px] font-bold leading-none border transition-all ${
                            learningControlId === 'btn:transpReset' ||
                            holdingControlId === 'btn:transpReset'
                              ? 'bg-[#B8F218] border-[#B8F218] text-black'
                              : 'bg-[#06090D] border-[#0B0F15] text-[#EAF7FF] shadow-[inset_0_1.5px_3px_rgba(0,0,0,0.95),0_1px_0_rgba(255,255,255,0.06)]'
                          }`}
                        >
                          {params.transpose > 0 ? `+${params.transpose}` : params.transpose}
                        </button>
                        <button
                          type="button"
                          {...transpUpHold.holdProps}
                          onClick={transpUpHold.wrapClick(() =>
                            updateParams({ transpose: Math.min(24, params.transpose + 1) })
                          )}
                          title="Subir 1 semitom · Segure 3s sem mexer para assinar no controlador MIDI"
                          className={`w-[18px] h-[16px] [@media(min-height:481px)]:w-[21px] [@media(min-height:481px)]:h-[18px] [@media(min-width:768px)_and_(min-height:600px)]:w-[23px] [@media(min-width:768px)_and_(min-height:600px)]:h-[21px] text-[11px] font-mono font-bold rounded-[2px] active:translate-y-[0.5px] transition-all shrink-0 leading-none ${
                            learningControlId === 'btn:transpUp' ||
                            holdingControlId === 'btn:transpUp'
                              ? 'bg-[#B8F218] border border-[#B8F218] text-black'
                              : 'nord-keycap-dark text-[#F4F8FC]'
                          }`}
                        >
                          +
                        </button>
                      </div>
                    </div>

                    {/* Nord Stage 4 PIANO LIBRARY Module */}
                    <div className="flex flex-col justify-between nord-bay-surface rounded-[4px] overflow-hidden">
                      <div className="nord-header-strip px-1.5 py-[1px] [@media(min-height:481px)]:py-[1.5px] flex items-center justify-between gap-1.5">
                        <span className="font-display text-[7.5px] [@media(min-height:481px)]:text-[8px] font-bold tracking-wider text-[#0D1116] leading-none whitespace-nowrap">
                          PIANO LIBRARY
                        </span>
                        <span className="p-[1px] rounded-full bg-[#1C222A] shadow-[0_1px_0_rgba(255,255,255,0.55),inset_0_1px_1px_rgba(0,0,0,0.9)] shrink-0">
                          <span
                            className={`block w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full ${
                              isImporting
                                ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#DCFF78_32%,#9EFF1A_70%,#4D8800_100%)] shadow-[0_0_7px_#B8F218]'
                                : patches.length > 0
                                ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#FF9999_28%,#FF1E1E_68%,#8C0000_100%)] shadow-[0_0_5px_#FF2424]'
                                : 'bg-[radial-gradient(circle_at_35%_35%,#586270_0%,#2C333D_65%,#161A20_100%)]'
                            }`}
                          />
                        </span>
                      </div>
                      <div className="p-[2px] [@media(min-height:481px)]:p-[2.5px] sm:[@media(min-height:481px)]:p-1 flex items-center justify-center gap-1">
                        <input
                          ref={quickFileInputRef}
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(e) => {
                            if (e.target.files && e.target.files.length > 0) {
                              void handleImportFiles(e.target.files);
                              e.target.value = '';
                            }
                          }}
                        />
                        <button
                          type="button"
                          disabled={isImporting}
                          onClick={() => quickFileInputRef.current?.click()}
                          title="Incluir arquivo na Piano Library (.NPNO / .NSMP / .SF2 / .WAV / .ZIP)"
                          className="flex-1 inline-flex items-center justify-center gap-0.5 px-1.5 [@media(min-width:768px)_and_(min-height:600px)]:px-2 h-[16px] [@media(min-height:481px)]:h-[18px] [@media(min-width:768px)_and_(min-height:600px)]:h-[21px] text-[8px] [@media(min-height:481px)]:text-[8.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9.5px] font-display font-bold tracking-wider uppercase nord-keycap-dark text-[#F4F8FC] rounded-[2px] active:translate-y-[0.5px] transition-all whitespace-nowrap leading-none"
                        >
                          <Plus className="w-2.5 h-2.5 text-[#B8F218] shrink-0" />
                          <span>{isImporting ? 'LENDO' : 'INCLUIR'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const targetIdx = channels.findIndex(
                              (c) => Boolean(c.patchId && patchMap.has(c.patchId))
                            );
                            setPickerChannelIdx(targetIdx >= 0 ? targetIdx : 0);
                          }}
                          title="Abrir Piano Library"
                          className="inline-flex items-center justify-center gap-1 px-1.5 [@media(min-width:768px)_and_(min-height:600px)]:px-2 h-[16px] [@media(min-height:481px)]:h-[18px] [@media(min-width:768px)_and_(min-height:600px)]:h-[21px] text-[8px] [@media(min-height:481px)]:text-[8.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9.5px] font-display font-bold tracking-wider uppercase nord-keycap-dark text-[#BFE7FF] rounded-[2px] active:translate-y-[0.5px] transition-all whitespace-nowrap leading-none"
                        >
                          <HardDrive className="w-2.5 h-2.5 shrink-0" />
                          <span className="hidden sm:inline">ABRIR</span>
                        </button>
                      </div>
                    </div>

                    {/* Nord Stage 4 STAGE SHIELD (PALCO), KEYBED & ASSIGNABLE PANIC (Hold 3s to assign) */}
                    <div className="flex flex-col justify-between nord-bay-surface rounded-[4px] overflow-hidden">
                      <div className="nord-header-strip px-1.5 py-[1px] [@media(min-height:481px)]:py-[1.5px] flex items-center justify-between gap-1.5">
                        <span className="font-display text-[7.5px] [@media(min-height:481px)]:text-[8px] font-bold tracking-wider text-[#0D1116] leading-none">
                          STAGE
                        </span>
                        <span className="p-[1px] rounded-full bg-[#1C222A] shadow-[0_1px_0_rgba(255,255,255,0.55),inset_0_1px_1px_rgba(0,0,0,0.9)] shrink-0">
                          <span
                            className={`block w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full ${
                              panicFlash || isStageFullyShielded || wakeLockActive
                                ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#DCFF78_32%,#9EFF1A_70%,#4D8800_100%)] shadow-[0_0_6px_#9EFF1A]'
                                : showKeyboard
                                ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#FF9999_28%,#FF1E1E_68%,#8C0000_100%)] shadow-[0_0_5px_#FF2424]'
                                : 'bg-[radial-gradient(circle_at_35%_35%,#586270_0%,#2C333D_65%,#161A20_100%)]'
                            }`}
                          />
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1 p-[2px] [@media(min-height:481px)]:p-[2.5px] sm:[@media(min-height:481px)]:p-1">
                        <button
                          type="button"
                          onClick={() => setIsStageShieldOpen(true)}
                          title="Blindagem de Palco: Microfone Bloqueado, Tela Sempre Acesa e Bloqueio de Interrupções"
                          className={`flex-1 inline-flex items-center justify-center gap-1 px-1.5 [@media(min-width:768px)_and_(min-height:600px)]:px-2 h-[16px] [@media(min-height:481px)]:h-[18px] [@media(min-width:768px)_and_(min-height:600px)]:h-[21px] text-[8px] [@media(min-height:481px)]:text-[8.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9.5px] font-display font-bold tracking-wider uppercase rounded-[2px] active:translate-y-[0.5px] transition-all whitespace-nowrap leading-none ${
                            isStageFullyShielded
                              ? 'nord-keycap-dark text-[#B8F218]'
                              : 'nord-keycap-dark text-[#D6F57A]'
                          }`}
                        >
                          <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                          <span className="hidden lg:inline">PALCO</span>
                        </button>

                        <button
                          type="button"
                          aria-pressed={showKeyboard}
                          onClick={() => {
                            hasToggledKeyboardRef.current = true;
                            setShowKeyboard((prev) => !prev);
                          }}
                          title="Mostrar/ocultar teclado controlador profissional sensível ao toque"
                          className={`flex-1 inline-flex items-center justify-center gap-1 px-1.5 [@media(min-width:768px)_and_(min-height:600px)]:px-2 h-[16px] [@media(min-height:481px)]:h-[18px] [@media(min-width:768px)_and_(min-height:600px)]:h-[21px] text-[8px] [@media(min-height:481px)]:text-[8.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9.5px] font-display font-bold tracking-wider uppercase rounded-[2px] active:translate-y-[0.5px] transition-all whitespace-nowrap leading-none ${
                            showKeyboard
                              ? 'nord-keycap-dark text-[#BFE7FF] ring-1 ring-inset ring-[#BFE7FF]/35'
                              : 'nord-keycap-dark text-[#CBD5E1]'
                          }`}
                        >
                          <Keyboard className="w-2.5 h-2.5 shrink-0" />
                          <span className="hidden xl:inline">TECLADO</span>
                        </button>

                        <button
                          type="button"
                          {...panicBtnHold.holdProps}
                          onClick={panicBtnHold.wrapClick(handlePanic)}
                          title="Cortar notas presas imediatamente (Esc) · Segure 3s sem mexer para assinar no controlador MIDI"
                          className={`flex-1 inline-flex items-center justify-center gap-1 px-1.5 [@media(min-width:768px)_and_(min-height:600px)]:px-2 h-[16px] [@media(min-height:481px)]:h-[18px] [@media(min-width:768px)_and_(min-height:600px)]:h-[21px] text-[8px] [@media(min-height:481px)]:text-[8.5px] [@media(min-width:768px)_and_(min-height:600px)]:text-[9.5px] font-display font-bold tracking-wider uppercase rounded-[2px] active:translate-y-[0.5px] transition-all whitespace-nowrap leading-none ${
                            learningControlId === 'btn:panic' ||
                            holdingControlId === 'btn:panic'
                              ? 'bg-[#B8F218] border border-[#B8F218] text-black'
                              : panicFlash
                              ? 'nord-keycap-dark text-[#B8F218]'
                              : 'nord-keycap-dark text-[#FF9E9E]'
                          }`}
                        >
                          <AlertOctagon className="w-2.5 h-2.5 text-[#FF4B4B] shrink-0" />
                          <span className="hidden sm:inline">
                            {panicFlash ? 'RESET' : 'PANIC'}
                          </span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* ADAPTIVE NORD STAGE 4 CONSOLE GRID (EXPANDED PIANO SECTION · CLEARLY LEGIBLE EFFECTS RACK TOP · COMPACT VELOCITY GRAPH BOTTOM) */}
            <section className="flex-1 min-h-0 flex flex-col">
              <div className="flex-1 min-h-0 grid grid-cols-[minmax(52px,1.25fr)_minmax(0,5.75fr)] max-md:landscape:grid-cols-[minmax(46px,1.05fr)_minmax(0,9.15fr)_minmax(224px,5.8fr)] md:grid-cols-[minmax(54px,1.1fr)_minmax(0,9.2fr)_minmax(258px,5.7fr)] grid-rows-[auto_minmax(0,1fr)_auto] landscape:grid-rows-[minmax(0,1.76fr)_minmax(82px,0.66fr)] md:grid-rows-[minmax(0,1.82fr)_minmax(96px,0.68fr)] [@media(max-height:599px)]:landscape:grid-rows-[minmax(0,1.76fr)_minmax(76px,0.62fr)] gap-1 [@media(min-height:481px)]:gap-1.5 lg:gap-2 items-stretch">
                {/* Bay 1: MASTER VOLUME FADER & ASSIGNABLE MUTE BUTTON */}
                <div className="col-span-1 order-1 landscape:col-start-1 landscape:row-start-1 landscape:row-span-2 md:col-start-1 md:row-start-1 md:row-span-2 h-full min-h-0 flex flex-col min-w-0">
                  <MasterFaderStrip
                    volume={params.masterVolume}
                    muted={params.masterMuted}
                    peakLevel={masterPeak}
                    faderBinding={midiAssignments['fader:master']}
                    muteBtnBinding={midiAssignments['btn:masterMute']}
                    holdingControlId={holdingControlId}
                    learningControlId={learningControlId}
                    onHoldChange={setHoldState}
                    onTriggerLearn={handleTriggerLearn}
                    onVolumeChange={(vol) => updateParams({ masterVolume: vol, masterMuted: false })}
                    onToggleMute={() => updateParams({ masterMuted: !params.masterMuted })}
                  />
                </div>

                {/* Bay 2: EXPANDED NORD STAGE 4 "PIANO SECTION" WITH 5 FULLY ASSIGNABLE FADERS & LAYER BUTTONS */}
                <div className="col-span-2 landscape:col-span-1 landscape:col-start-2 landscape:row-start-1 landscape:row-span-2 md:col-span-1 md:col-start-2 md:row-start-1 md:row-span-2 order-3 landscape:order-2 md:order-2 h-full min-h-0 min-w-0 flex flex-col nord-bay-surface rounded-[4px] overflow-hidden">
                  <div className="shrink-0 nord-header-strip px-2 sm:px-2.5 py-[3px] [@media(min-height:481px)]:py-1 flex items-center justify-between gap-2 select-none">
                    <div className="flex items-baseline gap-2 min-w-0">
                      <span className="font-display text-[9.5px] sm:text-[10.5px] font-bold tracking-widest text-[#0D1116] leading-none whitespace-nowrap">
                        PIANO SECTION
                      </span>
                      <span className="hidden sm:inline font-display text-[8.5px] sm:text-[9px] font-semibold tracking-wider text-[#2B333E] leading-none truncate">
                        {patches.length > 0
                          ? `GugAi Keys · ${patches.length} ${
                              patches.length === 1 ? 'PIANO NA LIBRARY' : 'PIANOS NA LIBRARY'
                            }`
                          : 'GugAi Keys · PIANO LIBRARY'}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-display text-[8.5px] sm:text-[9px] font-bold tracking-wider text-[#0D1116] leading-none">
                        ON
                      </span>
                      <span className="p-[1px] rounded-full bg-[#1C222A] shadow-[0_1px_0_rgba(255,255,255,0.55),inset_0_1px_1.5px_rgba(0,0,0,0.9)] shrink-0">
                        <span
                          className={`block w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full transition-all duration-100 ${
                            anyPianoActive
                              ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#FF9999_28%,#FF1E1E_68%,#8C0000_100%)] shadow-[0_0_7px_#FF2424]'
                              : 'bg-[radial-gradient(circle_at_35%_35%,#586270_0%,#2C333D_65%,#161A20_100%)]'
                          }`}
                        />
                      </span>
                    </div>
                  </div>

                  <div className="flex-1 min-h-0 grid grid-cols-5 grid-rows-[minmax(0,1fr)] divide-x divide-[#0D1218]">
                    {channels.map((ch, idx) => {
                      const patch = ch.patchId ? patchMap.get(ch.patchId) : undefined;
                      const faderId = `fader:ch:${idx}` as AssignableControlId;
                      const layerBtnId = `btn:layer:${idx}` as AssignableControlId;
                      const octBtnId = `btn:oct:${idx}` as AssignableControlId;
                      return (
                        <ChannelFaderStrip
                          key={ch.index}
                          channel={ch}
                          patch={patch}
                          isSounding={activeNotes.size > 0}
                          faderBinding={midiAssignments[faderId]}
                          layerBtnBinding={midiAssignments[layerBtnId]}
                          octBtnBinding={midiAssignments[octBtnId]}
                          holdingControlId={holdingControlId}
                          learningControlId={learningControlId}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          onVolumeChange={(vol) => updateChannel(idx, { volume: vol, muted: false })}
                          onToggleMute={() => updateChannel(idx, { muted: !ch.muted })}
                          onOctaveChange={(oct) => updateChannel(idx, { octaveShift: oct })}
                          onOpenPatchPicker={() => setPickerChannelIdx(idx)}
                          isSlotDragTarget={
                            dragOverSlotIdx === idx &&
                            dragSourceSlotIdx !== null &&
                            dragSourceSlotIdx !== idx
                          }
                          onSlotDragStart={(slotIdx) => {
                            dragSourceSlotRef.current = slotIdx;
                            setDragSourceSlotIdx(slotIdx);
                          }}
                          onSlotDragOver={(slotIdx) => {
                            if (dragSourceSlotRef.current !== null && dragSourceSlotRef.current !== slotIdx) {
                              setDragOverSlotIdx(slotIdx);
                            }
                          }}
                          onSlotDragLeave={(slotIdx) => {
                            setDragOverSlotIdx((prev) => (prev === slotIdx ? null : prev));
                          }}
                          onSlotDrop={handleDropChannelSlot}
                          onSlotDragEnd={() => {
                            dragSourceSlotRef.current = null;
                            setDragSourceSlotIdx(null);
                            setDragOverSlotIdx(null);
                          }}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* Bay 3A (UPPER RIGHT): NORD STAGE 4 "EQ | EFFECTS | PAD" RACK (ENLARGED FOR STAGE LEGIBILITY) */}
                <div className="col-span-1 order-2 landscape:col-start-3 landscape:row-start-1 md:col-start-3 md:row-start-1 landscape:order-3 md:order-3 h-full min-h-0 min-w-0 flex flex-col justify-between nord-bay-surface rounded-[4px] overflow-hidden select-none">
                  {/* Split Brushed-Silver Nord Header: [ EQ | EFFECTS | PAD ] */}
                  <div className="shrink-0 nord-header-strip grid grid-cols-[minmax(0,1fr)_minmax(0,1.28fr)_minmax(0,1fr)] divide-x divide-[#8E98A4]">
                    {/* Column 1 Header: EQ + Unified FLAT Switch + Status LED */}
                    <div className="px-1.5 sm:px-2 py-[2.5px] [@media(min-height:481px)]:py-[3.5px] flex items-center justify-between gap-1 min-w-0">
                      <span className="font-display text-[8.5px] sm:text-[9.5px] font-bold tracking-wider text-[#0D1116] leading-none truncate">
                        EQ
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            updateParams({ eqEnabled: true, bass: 50, mid: 50, treb: 50 });
                            flashMidiBanner('EQ: 0dB FLAT', 1500);
                          }}
                          title="Zerar equalizador para resposta plana de estúdio (0dB Flat)"
                          className={`h-[13px] sm:h-[14px] px-1.5 rounded-[2px] nord-keycap-dark font-display text-[6px] sm:text-[6.5px] font-bold tracking-wider uppercase leading-none flex items-center justify-center transition-all active:translate-y-[0.5px] whitespace-nowrap shrink-0 ${
                            anyEqModified ? 'text-[#B8F218]' : 'text-[#DCE5EF]'
                          }`}
                        >
                          FLAT
                        </button>
                        <span className="p-[1px] rounded-full bg-[#1C222A] shadow-[0_1px_0_rgba(255,255,255,0.55),inset_0_1px_1px_rgba(0,0,0,0.9)] shrink-0">
                          <span
                            aria-hidden="true"
                            className={`block w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full ${
                              !params.eqEnabled
                                ? 'bg-[radial-gradient(circle_at_35%_35%,#586270_0%,#2C333D_65%,#161A20_100%)]'
                                : anyEqActive
                                ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#FF9999_28%,#FF1E1E_68%,#8C0000_100%)] shadow-[0_0_6px_#FF2424]'
                                : 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#DCFF78_32%,#9EFF1A_70%,#4D8800_100%)] shadow-[0_0_5px_#9EFF1A]'
                            }`}
                          />
                        </span>
                      </div>
                    </div>

                    {/* Column 2 Header: EFFECTS + Status LED */}
                    <div className="px-1.5 sm:px-2 py-[2.5px] [@media(min-height:481px)]:py-[3.5px] flex items-center justify-between gap-1 min-w-0">
                      <span className="font-display text-[8.5px] sm:text-[9.5px] font-bold tracking-wider text-[#0D1116] leading-none truncate">
                        EFFECTS
                      </span>
                      <span className="p-[1px] rounded-full bg-[#1C222A] shadow-[0_1px_0_rgba(255,255,255,0.55),inset_0_1px_1px_rgba(0,0,0,0.9)] shrink-0">
                        <span
                          aria-hidden="true"
                          className={`block w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full ${
                            anyFxActive
                              ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#FF9999_28%,#FF1E1E_68%,#8C0000_100%)] shadow-[0_0_6px_#FF2424]'
                              : 'bg-[radial-gradient(circle_at_35%_35%,#586270_0%,#2C333D_65%,#161A20_100%)]'
                          }`}
                        />
                      </span>
                    </div>

                    {/* Column 3 Header: PAD + Selected Note Readout + Status LED */}
                    <div className="px-1.5 sm:px-2 py-[2.5px] [@media(min-height:481px)]:py-[3.5px] flex items-center justify-between gap-1 min-w-0">
                      <span className="font-display text-[8.5px] sm:text-[9.5px] font-bold tracking-wider text-[#0D1116] leading-none truncate">
                        PAD
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="h-[13px] sm:h-[14px] px-1.5 rounded-[2px] bg-[#0B0E13] text-[#BFE7FF] font-mono text-[6.5px] sm:text-[7px] font-bold leading-none tabular-nums inline-flex items-center justify-center shadow-[inset_0_1px_2px_rgba(0,0,0,0.9)]">
                          {NOTE_NAMES[((params.padNote % 12) + 12) % 12]}
                        </span>
                        <span className="p-[1px] rounded-full bg-[#1C222A] shadow-[0_1px_0_rgba(255,255,255,0.55),inset_0_1px_1px_rgba(0,0,0,0.9)] shrink-0">
                          <span
                            aria-hidden="true"
                            className={`block w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full ${
                              params.padEnabled && params.padVolume > 0
                                ? 'bg-[radial-gradient(circle_at_35%_35%,#FFFFFF_0%,#FF9999_28%,#FF1E1E_68%,#8C0000_100%)] shadow-[0_0_6px_#FF2424]'
                                : 'bg-[radial-gradient(circle_at_35%_35%,#586270_0%,#2C333D_65%,#161A20_100%)]'
                            }`}
                          />
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* 3x3 Studio Rotary Matrix: [EQ: Bass/Mid/Treb] | [EFFECTS: Reverb/Delay/Comp] | [PAD: Tom/Vol/Oitava] */}
                  <div className="flex-1 min-h-0 grid grid-cols-[minmax(0,1fr)_minmax(0,1.32fr)_minmax(0,1fr)] divide-x divide-[#0D1218]">
                    {/* Column 1 (EQ): BASS · MID · TREB */}
                    <div className="min-h-0 grid grid-rows-3 divide-y divide-[#0E141C]">
                      <div className="min-h-0 flex items-center justify-center py-[2px] [@media(min-height:481px)]:py-1 px-1">
                        <RotaryKnob
                          controlId="knob:bass"
                          label="Bass"
                          value={params.bass}
                          defaultValue={50}
                          mode="bipolar"
                          size="effects"
                          disabled={!params.eqEnabled}
                          binding={midiAssignments['knob:bass']}
                          isHoldingLearn={holdingControlId === 'knob:bass'}
                          isLearningCc={learningControlId === 'knob:bass'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          onChange={(val) => updateParams({ bass: val, eqEnabled: true })}
                        />
                      </div>
                      <div className="min-h-0 flex items-center justify-center py-[2px] [@media(min-height:481px)]:py-1 px-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]">
                        <RotaryKnob
                          controlId="knob:mid"
                          label="Mid"
                          value={params.mid}
                          defaultValue={50}
                          mode="bipolar"
                          size="effects"
                          disabled={!params.eqEnabled}
                          binding={midiAssignments['knob:mid']}
                          isHoldingLearn={holdingControlId === 'knob:mid'}
                          isLearningCc={learningControlId === 'knob:mid'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          onChange={(val) => updateParams({ mid: val, eqEnabled: true })}
                        />
                      </div>
                      <div className="min-h-0 flex items-center justify-center py-[2px] [@media(min-height:481px)]:py-1 px-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]">
                        <RotaryKnob
                          controlId="knob:treb"
                          label="Treb"
                          value={params.treb}
                          defaultValue={50}
                          mode="bipolar"
                          size="effects"
                          disabled={!params.eqEnabled}
                          binding={midiAssignments['knob:treb']}
                          isHoldingLearn={holdingControlId === 'knob:treb'}
                          isLearningCc={learningControlId === 'knob:treb'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          onChange={(val) => updateParams({ treb: val, eqEnabled: true })}
                        />
                      </div>
                    </div>

                    {/* Column 2 (EFFECTS): REVERB · DELAY · COMP + Voicing Switches */}
                    <div className="min-h-0 grid grid-rows-3 divide-y divide-[#0E141C] shadow-[inset_1px_0_0_rgba(255,255,255,0.03)]">
                      {/* Row 1: REVERB + Acoustic Space Selector (STG / HALL / CATH) */}
                      <div className="min-h-0 flex items-center justify-center gap-1 sm:gap-1.5 py-[2px] [@media(min-height:481px)]:py-1 px-1">
                        <RotaryKnob
                          controlId="knob:reverb"
                          label="Reverb"
                          value={params.reverb}
                          defaultValue={34}
                          size="effects"
                          disabled={!isReverbOn}
                          binding={midiAssignments['knob:reverb']}
                          isHoldingLearn={holdingControlId === 'knob:reverb'}
                          isLearningCc={learningControlId === 'knob:reverb'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          onChange={(val) =>
                            updateParams({ reverb: val, fxEnabled: true, reverbEnabled: true })
                          }
                        />
                        <div className="w-[25px] sm:w-[28px] lg:w-[30px] flex flex-col items-stretch gap-1 shrink-0">
                          <span className="hidden md:[@media(min-height:481px)]:block font-display text-[5.5px] lg:text-[6px] font-bold tracking-wider uppercase text-[#94A3B8] text-center leading-none">
                            TYPE
                          </span>
                          <div className="p-[1px] bg-[#05070A] border border-[#0B0F14] rounded-[2px] shadow-[inset_0_1.5px_3px_rgba(0,0,0,0.95)]">
                            <button
                              type="button"
                              onClick={() => {
                                const nextSpace = NEXT_REVERB_SPACE[params.reverbType];
                                updateParams({
                                  reverbType: nextSpace,
                                  fxEnabled: true,
                                  reverbEnabled: true,
                                });
                                flashMidiBanner(REVERB_SPACE_OLED_NAME[nextSpace], 1600);
                              }}
                              title="Alternar Acústica do Reverb: Studio Stage (1.5s) · Concert Hall (2.8s) · Cathedral (4.5s)"
                              className={`w-full h-[14px] [@media(min-height:481px)]:h-[16px] lg:h-[17px] rounded-[1.5px] nord-keycap-dark font-display text-[6px] sm:text-[6.5px] lg:text-[7px] font-bold tracking-wider uppercase leading-none flex items-center justify-center transition-all active:translate-y-[0.5px] whitespace-nowrap ${
                                isReverbOn
                                  ? params.reverbType !== 'stage'
                                    ? 'text-[#BFE7FF]'
                                    : 'text-[#F4F8FC]'
                                  : 'text-[#8695A6]'
                              }`}
                            >
                              {REVERB_SPACE_BADGE[params.reverbType]}
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Row 2: DELAY + Stereo Ping-Pong / Analog Tape Echo Selector */}
                      <div className="min-h-0 flex items-center justify-center gap-1 sm:gap-1.5 py-[2px] [@media(min-height:481px)]:py-1 px-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]">
                        <RotaryKnob
                          controlId="knob:delay"
                          label="Delay"
                          value={params.delay}
                          defaultValue={12}
                          size="effects"
                          disabled={!isDelayOn}
                          binding={midiAssignments['knob:delay']}
                          isHoldingLearn={holdingControlId === 'knob:delay'}
                          isLearningCc={learningControlId === 'knob:delay'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          onChange={(val) =>
                            updateParams({ delay: val, fxEnabled: true, delayEnabled: true })
                          }
                        />
                        <div className="w-[25px] sm:w-[28px] lg:w-[30px] flex flex-col items-stretch gap-1 shrink-0">
                          <span className="hidden md:[@media(min-height:481px)]:block font-display text-[5.5px] lg:text-[6px] font-bold tracking-wider uppercase text-[#94A3B8] text-center leading-none">
                            MODE
                          </span>
                          <div className="p-[1px] bg-[#05070A] border border-[#0B0F14] rounded-[2px] shadow-[inset_0_1.5px_3px_rgba(0,0,0,0.95)]">
                            <button
                              type="button"
                              onClick={() => {
                                const nextDelayMode =
                                  params.delayMode === 'pingpong' ? 'tape' : 'pingpong';
                                updateParams({
                                  delayMode: nextDelayMode,
                                  fxEnabled: true,
                                  delayEnabled: true,
                                });
                                flashMidiBanner(
                                  nextDelayMode === 'tape'
                                    ? 'DELAY: ANALOG TAPE ECHO'
                                    : 'DELAY: STEREO PING-PONG',
                                  1600
                                );
                              }}
                              title="Alternar Modo do Delay: Stereo Ping-Pong · Analog Tape Echo"
                              className={`w-full h-[14px] [@media(min-height:481px)]:h-[16px] lg:h-[17px] rounded-[1.5px] nord-keycap-dark font-display text-[6px] sm:text-[6.5px] lg:text-[7px] font-bold tracking-wider uppercase leading-none flex items-center justify-center transition-all active:translate-y-[0.5px] whitespace-nowrap ${
                                isDelayOn
                                  ? params.delayMode === 'tape'
                                    ? 'text-[#BFE7FF]'
                                    : 'text-[#F4F8FC]'
                                  : 'text-[#8695A6]'
                              }`}
                            >
                              {params.delayMode === 'tape' ? 'TAPE' : 'PING'}
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Row 3: COMP + Live 5-LED Gain Reduction Meter + Optical Warm / VCA Fast Selector */}
                      <div className="min-h-0 flex items-center justify-center gap-1 sm:gap-1.5 py-[2px] [@media(min-height:481px)]:py-1 px-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]">
                        <RotaryKnob
                          controlId="knob:compressor"
                          label="Comp"
                          value={params.compressor}
                          defaultValue={35}
                          size="effects"
                          disabled={!params.compressorEnabled}
                          binding={midiAssignments['knob:compressor']}
                          isHoldingLearn={holdingControlId === 'knob:compressor'}
                          isLearningCc={learningControlId === 'knob:compressor'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          onChange={(val) =>
                            updateParams({ compressor: val, compressorEnabled: true })
                          }
                        />
                        <div className="w-[25px] sm:w-[28px] lg:w-[30px] flex flex-col items-stretch gap-1 shrink-0">
                          <div
                            aria-hidden="true"
                            title={
                              params.compressorEnabled && compGrDb > 0.05
                                ? `Redução de Ganho: -${compGrDb.toFixed(1)} dB`
                                : 'Medidor de Redução de Ganho (GR)'
                            }
                            className="w-full h-[4px] [@media(min-height:481px)]:h-[5px] bg-[#05070A] p-[0.5px] border border-[#0A0E13] rounded-[1px] flex flex-row-reverse justify-between gap-[1px] shadow-[inset_0_1px_2px_rgba(0,0,0,1)]"
                          >
                            {[1, 2, 3, 4, 5].map((seg) => {
                              const lit = seg <= compGrLitCount;
                              return (
                                <div
                                  key={seg}
                                  className={`flex-1 h-full rounded-[0.5px] transition-all duration-75 ${
                                    lit
                                      ? seg >= 4
                                        ? 'bg-[#FF3B2F] shadow-[0_0_4px_#FF3B2F]'
                                        : 'bg-[#FFB81C] shadow-[0_0_4px_#FFB81C]'
                                      : 'bg-[#171E26]'
                                  }`}
                                />
                              );
                            })}
                          </div>

                          <div className="p-[1px] bg-[#05070A] border border-[#0B0F14] rounded-[2px] shadow-[inset_0_1.5px_3px_rgba(0,0,0,0.95)]">
                            <button
                              type="button"
                              onClick={() => {
                                const nextCompMode = params.compMode === 'warm' ? 'fast' : 'warm';
                                updateParams({ compMode: nextCompMode, compressorEnabled: true });
                                flashMidiBanner(
                                  nextCompMode === 'warm'
                                    ? 'COMP: OPTICAL WARM'
                                    : 'COMP: VCA FAST PUNCH',
                                  1600
                                );
                              }}
                              title="Alternar Caráter do Compressor: Optical Warm (Suave/Valvulado) · VCA Fast (Ataque Rápido)"
                              className={`w-full h-[14px] [@media(min-height:481px)]:h-[16px] lg:h-[17px] rounded-[1.5px] nord-keycap-dark font-display text-[6px] sm:text-[6.5px] lg:text-[7px] font-bold tracking-wider uppercase leading-none flex items-center justify-center transition-all active:translate-y-[0.5px] whitespace-nowrap ${
                                params.compressorEnabled
                                  ? params.compMode === 'fast'
                                    ? 'text-[#BFE7FF]'
                                    : 'text-[#F4F8FC]'
                                  : 'text-[#8695A6]'
                              }`}
                            >
                              {params.compMode === 'fast' ? 'FAST' : 'WARM'}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Column 3 (PAD): TOM (C..B) · VOLUME · OITAVA (-2..+2) */}
                    <div className="min-h-0 grid grid-rows-3 divide-y divide-[#0E141C] shadow-[inset_1px_0_0_rgba(255,255,255,0.03)]">
                      <div className="min-h-0 flex items-center justify-center py-[2px] [@media(min-height:481px)]:py-1 px-1">
                        <RotaryKnob
                          controlId="knob:padNote"
                          label="Tom"
                          value={params.padNote}
                          defaultValue={0}
                          min={0}
                          max={11}
                          step={1}
                          mode="selector"
                          size="effects"
                          standbyLit
                          disabled={!params.padEnabled}
                          formatValue={(val) => NOTE_NAMES[((val % 12) + 12) % 12] || 'C'}
                          binding={midiAssignments['knob:padNote']}
                          isHoldingLearn={holdingControlId === 'knob:padNote'}
                          isLearningCc={learningControlId === 'knob:padNote'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          onChange={(val) => updateParams({ padNote: val })}
                        />
                      </div>
                      <div className="min-h-0 flex items-center justify-center py-[2px] [@media(min-height:481px)]:py-1 px-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]">
                        <RotaryKnob
                          controlId="knob:padVolume"
                          label="Vol"
                          value={params.padVolume}
                          defaultValue={65}
                          min={0}
                          max={100}
                          step={1}
                          size="effects"
                          standbyLit
                          disabled={!params.padEnabled}
                          binding={midiAssignments['knob:padVolume']}
                          isHoldingLearn={holdingControlId === 'knob:padVolume'}
                          isLearningCc={learningControlId === 'knob:padVolume'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          onChange={(val) => updateParams({ padVolume: val })}
                        />
                      </div>
                      <div className="min-h-0 flex items-center justify-center py-[2px] [@media(min-height:481px)]:py-1 px-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.025)]">
                        <RotaryKnob
                          controlId="knob:padOctave"
                          label="Oitava"
                          value={params.padOctave}
                          defaultValue={0}
                          min={-2}
                          max={2}
                          step={1}
                          mode="bipolar"
                          size="effects"
                          standbyLit
                          disabled={!params.padEnabled}
                          formatValue={(val) => (val > 0 ? `+${val}` : `${val}`)}
                          binding={midiAssignments['knob:padOctave']}
                          isHoldingLearn={holdingControlId === 'knob:padOctave'}
                          isLearningCc={learningControlId === 'knob:padOctave'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          onChange={(val) => updateParams({ padOctave: val })}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Nord Hardware Switch Deck: [ 1 EQ | 2 Rev | 3 Dly | 4 Comp ] + [ 5 Pad ] */}
                  <div className="shrink-0 border-t border-[#0C1016] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] bg-gradient-to-b from-[#161B22] to-[#11151B]">
                    <div className="grid grid-cols-[minmax(0,2.32fr)_minmax(0,1fr)] divide-x divide-[#0D1218]">
                      <div className="px-1.5 sm:px-2 py-1 [@media(min-height:481px)]:py-1.5 grid grid-cols-4 gap-1 sm:gap-1.5 items-end">
                        <NordEffectToggleButton
                          controlId="btn:eqToggle"
                          slotNumber={1}
                          label="EQ"
                          compact
                          active={params.eqEnabled}
                          binding={midiAssignments['btn:eqToggle']}
                          isHoldingLearn={holdingControlId === 'btn:eqToggle'}
                          isLearningCc={learningControlId === 'btn:eqToggle'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          title="Ativar/Desativar Equalizador de 3 Bandas · Segure 3s sem mexer para assinar no controlador MIDI"
                          onToggle={() => {
                            const next = !params.eqEnabled;
                            updateParams({ eqEnabled: next });
                            flashMidiBanner(next ? 'EQ: ATIVO' : 'EQ: BYPASS', 1400);
                          }}
                        />

                        <NordEffectToggleButton
                          controlId="btn:reverbToggle"
                          slotNumber={2}
                          label="Reverb"
                          shortLabel="Rev"
                          compact
                          active={isReverbOn}
                          binding={midiAssignments['btn:reverbToggle']}
                          isHoldingLearn={holdingControlId === 'btn:reverbToggle'}
                          isLearningCc={learningControlId === 'btn:reverbToggle'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          title="Ativar/Desativar Reverb com cauda natural (Spillover) · Segure 3s sem mexer para assinar no controlador MIDI"
                          onToggle={() => {
                            const next = !isReverbOn;
                            updateParams({ fxEnabled: true, reverbEnabled: next });
                            flashMidiBanner(
                              next ? 'REVERB: ATIVO' : 'REVERB: BYPASS (SPILLOVER)',
                              1400
                            );
                          }}
                        />

                        <NordEffectToggleButton
                          controlId="btn:delayToggle"
                          slotNumber={3}
                          label="Delay"
                          shortLabel="Dly"
                          compact
                          active={isDelayOn}
                          binding={midiAssignments['btn:delayToggle']}
                          isHoldingLearn={holdingControlId === 'btn:delayToggle'}
                          isLearningCc={learningControlId === 'btn:delayToggle'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          title="Ativar/Desativar Delay com cauda natural (Spillover) · Segure 3s sem mexer para assinar no controlador MIDI"
                          onToggle={() => {
                            const next = !isDelayOn;
                            updateParams({ fxEnabled: true, delayEnabled: next });
                            flashMidiBanner(
                              next ? 'DELAY: ATIVO' : 'DELAY: BYPASS (SPILLOVER)',
                              1400
                            );
                          }}
                        />

                        <NordEffectToggleButton
                          controlId="btn:compToggle"
                          slotNumber={4}
                          label="Comp"
                          compact
                          active={params.compressorEnabled}
                          binding={midiAssignments['btn:compToggle']}
                          isHoldingLearn={holdingControlId === 'btn:compToggle'}
                          isLearningCc={learningControlId === 'btn:compToggle'}
                          onHoldChange={setHoldState}
                          onTriggerLearn={handleTriggerLearn}
                          title="Ativar/Desativar Compressor Paralelo de Palco · Segure 3s sem mexer para assinar no controlador MIDI"
                          onToggle={() => {
                            const next = !params.compressorEnabled;
                            updateParams({ compressorEnabled: next });
                            flashMidiBanner(next ? 'COMP: ATIVO' : 'COMP: BYPASS', 1400);
                          }}
                        />
                      </div>

                      <div className="px-1.5 sm:px-2 py-1 [@media(min-height:481px)]:py-1.5 flex items-end justify-center">
                        <div className="w-full max-w-[48px] sm:max-w-[56px]">
                          <NordEffectToggleButton
                            controlId="btn:padToggle"
                            slotNumber={5}
                            label="Pad"
                            compact
                            active={params.padEnabled}
                            binding={midiAssignments['btn:padToggle']}
                            isHoldingLearn={holdingControlId === 'btn:padToggle'}
                            isLearningCc={learningControlId === 'btn:padToggle'}
                            onHoldChange={setHoldState}
                            onTriggerLearn={handleTriggerLearn}
                            title={`Ligar/Desligar Worship Pad Shimmer no tom ${NOTE_NAMES[((params.padNote % 12) + 12) % 12]} · Segure 3s sem mexer para assinar no controlador MIDI`}
                            onToggle={() => {
                              const next = !params.padEnabled;
                              if (next) {
                                stageSoundEngine.ensureContext();
                              }
                              updateParams({ padEnabled: next });
                              const noteLabel = NOTE_NAMES[((params.padNote % 12) + 12) % 12] || 'C';
                              flashMidiBanner(
                                next ? `SHIMMER PAD · TOM ${noteLabel}` : 'PAD DESATIVADO',
                                1400
                              );
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Bay 3B (LOWER SECTION): COMPACT KEYBOARD VELOCITY CURVE GRAPH + CURVA / TOPO / PÉ KNOBS */}
                <div className="col-span-2 order-4 h-[96px] landscape:h-full landscape:col-span-1 landscape:col-start-3 landscape:row-start-2 landscape:order-4 md:h-full md:col-span-1 md:col-start-3 md:row-start-2 md:order-4 min-h-0 min-w-0">
                  <VelocityCurvePanel
                    curveAmount={params.velocityCurveAmount}
                    maxVel={params.velocityMax}
                    minVel={params.velocityMin}
                    lastRawVelocity={midi.lastVelocity}
                    lastMappedVelocity={midi.lastMappedVelocity ?? null}
                    isNoteActive={activeNotes.size > 0}
                    midiAssignments={midiAssignments}
                    holdingControlId={holdingControlId}
                    learningControlId={learningControlId}
                    onHoldChange={setHoldState}
                    onTriggerLearn={handleTriggerLearn}
                    onChangeCurve={(nextCurve) => {
                      const c = clampVelocityCurveAmount(nextCurve);
                      updateParams({
                        velocityCurveAmount: c,
                        velocityCurve: inferVelocityPreset(
                          c,
                          params.velocityMin,
                          params.velocityMax
                        ),
                      });
                    }}
                    onChangeMax={(nextMax) => {
                      const hi = clampMidiVelocity(nextMax);
                      updateParams({
                        velocityMax: hi,
                        velocityCurve: inferVelocityPreset(
                          params.velocityCurveAmount,
                          params.velocityMin,
                          hi
                        ),
                      });
                    }}
                    onChangeMin={(nextMin) => {
                      const lo = clampMidiVelocity(nextMin);
                      updateParams({
                        velocityMin: lo,
                        velocityCurve: inferVelocityPreset(
                          params.velocityCurveAmount,
                          lo,
                          params.velocityMax
                        ),
                      });
                    }}
                    onSelectPreset={(preset) => {
                      const nextPreset = presetToVelocityParams(preset);
                      updateParams(nextPreset);
                      const label =
                        preset === 'soft'
                          ? 'SUAVE'
                          : preset === 'hard'
                          ? 'PESADA'
                          : preset === 'fixed'
                          ? 'FIXA (127)'
                          : 'LINEAR (1–127)';
                      flashMidiBanner(`VELOCITY: ${label}`, 1500);
                    }}
                  />
                </div>
              </div>
            </section>
          </div>

          {/* PROFESSIONAL TOUCH-SENSITIVE PIANO KEYBED & MIDI CONTROLLER BAY */}
          {showKeyboard && (
            <section
              ref={keyboardSectionRef}
              className="relative z-10 h-[112px] sm:h-[126px] [@media(max-height:599px)]:h-[108px] [@media(min-width:768px)_and_(min-height:680px)]:h-[158px] [@media(min-width:768px)_and_(min-height:900px)]:h-[186px] shrink-0 bg-[#0D1015] border border-[#07090D] rounded-[4px] p-1 sm:p-1.5 shadow-[inset_0_2px_8px_rgba(0,0,0,0.95),0_1px_0_rgba(255,255,255,0.14)]"
            >
              <StageKeyboard
                activeNotes={activeNotes}
                sustainedNotes={sustainedNotes}
                noteVelocities={noteVelocities}
                keyboardOctaveBase={keyboardOctaveBase}
                computerVelocity={computerVelocity}
                sustainActive={midi.sustainActive}
                sustainLatched={sustainLatched}
                sostenutoActive={Boolean(midi.sostenutoActive)}
                softPedalActive={Boolean(midi.softPedalActive)}
                pitchBend={midi.pitchBend ?? 0}
                expression={midi.expression ?? 127}
                onShiftOctave={(delta) =>
                  setKeyboardOctaveBase((prev) => Math.max(24, Math.min(84, prev + delta)))
                }
                onChangeComputerVelocity={(nextVel) => {
                  const clamped = clampMidiVelocity(nextVel);
                  setComputerVelocity(clamped);
                  stateRef.current.computerVelocity = clamped;
                }}
                onToggleSustainLatch={handleToggleSustainLatch}
                onToggleSostenuto={handleToggleSostenuto}
                onToggleSoftPedal={handleToggleSoftPedal}
                onPitchBendChange={handlePitchBendChange}
                onExpressionChange={handleExpressionChange}
                onNoteOn={triggerNoteOn}
                onNoteOff={triggerNoteOff}
              />
            </section>
          )}
        </div>
      </main>

      {/* 3-SECOND HOLD PROGRESS & AUTOMATIC MIDI CONTROLLER RECOGNITION OVERLAY */}
      <MidiLearnOverlay
        holdState={holdState}
        learningControlId={learningControlId}
        learnFeedback={learnFeedback}
        currentBinding={learningControlId ? midiAssignments[learningControlId] : undefined}
        activeControllerName={midi.activeControllerName}
        onCancelLearn={() => {
          setLearningControlId(null);
          stateRef.current.learningControlId = null;
        }}
        onClearBinding={handleClearControlBinding}
      />

      {/* PIANO LIBRARY MODAL */}
      <PatchPickerModal
        isOpen={pickerChannelIdx !== null}
        channelIndex={pickerChannelIdx ?? 0}
        currentPatchId={
          pickerChannelIdx !== null ? channels[pickerChannelIdx]?.patchId ?? '' : ''
        }
        channels={channels}
        patches={patches}
        defaultRetentionPolicy={defaultRetentionPolicy}
        isImporting={isImporting}
        importError={importError}
        onSelectPatch={(patch) => {
          if (pickerChannelIdx !== null) {
            updateChannel(pickerChannelIdx, {
              patchId: patch.id,
              muted: false,
              volume:
                channels[pickerChannelIdx].volume === 0 ? 85 : channels[pickerChannelIdx].volume,
            });
          }
        }}
        onAuditionPatch={handleAuditionPatch}
        onImportFiles={(files) =>
          handleImportFiles(files, pickerChannelIdx !== null ? pickerChannelIdx : undefined)
        }
        onReorderPatches={handleReorderPatches}
        onTogglePatchFavorite={handleTogglePatchFavorite}
        onChangeDefaultRetention={handleChangeDefaultRetention}
        onChangePatchesRetention={handleChangePatchesRetention}
        onClearChannelPatch={() => {
          if (pickerChannelIdx !== null) {
            handleClearChannelPatch(pickerChannelIdx);
          }
        }}
        onRemovePatches={handleRemovePatches}
        onClearAllPatches={handleClearAllPatches}
        onClose={() => {
          setPickerChannelIdx(null);
          setImportError(null);
        }}
      />

      {/* STAGE SHIELD (ANTI-INTERRUPTION & ZERO-MIC) MODAL */}
      <StageShieldModal
        isOpen={isStageShieldOpen}
        onClose={() => setIsStageShieldOpen(false)}
        wakeLockEnabled={wakeLockEnabled}
        wakeLockActive={wakeLockActive}
        isFullscreen={isFullscreen}
        isOfflineAirplane={isOfflineAirplane}
        onToggleWakeLock={() => setWakeLockEnabled((prev) => !prev)}
        onToggleFullscreen={() => {
          void handleToggleFullscreen();
        }}
      />

      {/* AUDIO & MIDI SETTINGS MODAL */}
      <AudioSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        params={params}
        onUpdateParams={(partial) => {
          updateParams(partial);
          if (partial.autoDetectAudioInterface === true) {
            void syncAudioHardware('manual', true);
          }
          if (partial.audioOutputId !== undefined) {
            void stageSoundEngine.applyAudioOutput(partial.audioOutputId, true);
          }
        }}
        midi={midi}
        audioStatus={audioStatus}
        midiAssignments={midiAssignments}
        onSelectMidiDevice={(id) =>
          setMidi((prev) => ({
            ...prev,
            selectedDeviceId: id,
            activeControllerName: resolveActiveControllerName(prev.devices, id),
          }))
        }
        onRefreshMidi={() => initWebMidi(true)}
        onRefreshAudioDevices={() => {
          void syncAudioHardware('manual', true);
        }}
        onClearControlBinding={handleClearControlBinding}
        onResetFaderCcs={() => {
          setMidiAssignments(DEFAULT_MIDI_ASSIGNMENTS);
          setLearningControlId(null);
          stateRef.current.learningControlId = null;
        }}
      />

      {/* HARDWARE CONNECTION VERIFICATION SCREEN (STARTUP & ON-DEMAND) */}
      <HardwareConnectionModal
        isOpen={isConnectionModalOpen}
        onClose={() => setIsConnectionModalOpen(false)}
        midi={midi}
        audioStatus={audioStatus}
        params={params}
        onUpdateParams={(partial) => {
          updateParams(partial);
          if (partial.autoDetectAudioInterface === true) {
            void syncAudioHardware('manual', true);
          }
          if (partial.audioOutputId !== undefined) {
            void stageSoundEngine.applyAudioOutput(partial.audioOutputId, true);
          }
        }}
        onSelectMidiDevice={(id) =>
          setMidi((prev) => ({
            ...prev,
            selectedDeviceId: id,
            activeControllerName: resolveActiveControllerName(prev.devices, id),
          }))
        }
        onRefreshHardware={() => {
          initWebMidi(true);
          void syncAudioHardware('manual', true);
        }}
        onTestAudio={handleTestHardwareAudio}
        activeNotes={activeNotes}
        channels={channels}
        patchMap={patchMap}
      />
    </div>
  );
}
