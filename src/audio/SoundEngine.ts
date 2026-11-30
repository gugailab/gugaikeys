import { midiToFreq } from '../data/factoryPatches';
import { getOrBuildNordHdZones } from './nordNpnoEngine';
import { computeMappedMidiVelocity } from './velocityCurveMath';
import {
  BufferSizeOption,
  DecodedSampleZone,
  EngineParams,
  MixerChannel,
  NordPianoTimbreVoicing,
  ReverbSpaceType,
  SoundPatch,
  SynthProfile,
} from '../types/audio';

interface VoiceLayerNode {
  src: AudioBufferSourceNode;
  env: GainNode;
  releaseSec: number;
  baseCents: number;
  auxSources?: AudioScheduledSourceNode[];
}

interface ActiveMultiVoice {
  id: number;
  inputMidi: number;
  layers: VoiceLayerNode[];
  keyDown: boolean;
  sustained: boolean;
  sostenuto: boolean;
  halfDamped: boolean;
  releasing: boolean;
  startedAt: number;
}

interface ActivePadDrone {
  noteIndex: number;
  octaveShift: number;
  env: GainNode;
  sources: AudioBufferSourceNode[];
  cleanupTimer?: number;
}

interface CachedStereoPcm {
  left: Float32Array<ArrayBuffer>;
  right: Float32Array<ArrayBuffer>;
  sampleRate: number;
}

interface WorshipPadKeyProfile {
  noteIndex: number;
  keyName: string;
  semitonesFromC: number;
  subOctaveBlend: number;
  lowShelfDb: number;
  highShelfDb: number;
  airLpHz: number;
}

const WORSHIP_SHIMMER_PAD_C_URL =
  '/assets/aistudio/Pad_em_C____WORSHIP_PAD_SHIMMER_em_C_-_Pads_Teclado_dff97efa.mp3';

// Frame-aligned ~75s slice from byte 0 of the 320 kbps CBR Worship Pad Shimmer in C (~2.86 MB)
const WORSHIP_PAD_SLICE_BYTES = 2_998_857;

// Replicated Worship Shimmer Pad key models derived from the root C (Dó) recording across C..B
const WORSHIP_PAD_KEY_PROFILES: readonly WorshipPadKeyProfile[] = [
  { noteIndex: 0, keyName: 'C', semitonesFromC: 0, subOctaveBlend: 0.0, lowShelfDb: 0.0, highShelfDb: 0.0, airLpHz: 16500 },
  { noteIndex: 1, keyName: 'C#', semitonesFromC: 1, subOctaveBlend: 0.0, lowShelfDb: 0.35, highShelfDb: -0.35, airLpHz: 15800 },
  { noteIndex: 2, keyName: 'D', semitonesFromC: 2, subOctaveBlend: 0.0, lowShelfDb: 0.7, highShelfDb: -0.7, airLpHz: 15000 },
  { noteIndex: 3, keyName: 'D#', semitonesFromC: 3, subOctaveBlend: 0.06, lowShelfDb: 1.0, highShelfDb: -1.05, airLpHz: 14200 },
  { noteIndex: 4, keyName: 'E', semitonesFromC: 4, subOctaveBlend: 0.12, lowShelfDb: 1.25, highShelfDb: -1.4, airLpHz: 13500 },
  { noteIndex: 5, keyName: 'F', semitonesFromC: 5, subOctaveBlend: 0.18, lowShelfDb: 1.45, highShelfDb: -1.75, airLpHz: 12800 },
  { noteIndex: 6, keyName: 'F#', semitonesFromC: 6, subOctaveBlend: 0.24, lowShelfDb: 1.65, highShelfDb: -2.1, airLpHz: 12100 },
  { noteIndex: 7, keyName: 'G', semitonesFromC: 7, subOctaveBlend: 0.3, lowShelfDb: 1.8, highShelfDb: -2.45, airLpHz: 11500 },
  { noteIndex: 8, keyName: 'G#', semitonesFromC: 8, subOctaveBlend: 0.35, lowShelfDb: 1.95, highShelfDb: -2.8, airLpHz: 10900 },
  { noteIndex: 9, keyName: 'A', semitonesFromC: 9, subOctaveBlend: 0.4, lowShelfDb: 2.1, highShelfDb: -3.15, airLpHz: 10300 },
  { noteIndex: 10, keyName: 'A#', semitonesFromC: 10, subOctaveBlend: 0.44, lowShelfDb: 2.25, highShelfDb: -3.5, airLpHz: 9800 },
  { noteIndex: 11, keyName: 'B', semitonesFromC: 11, subOctaveBlend: 0.48, lowShelfDb: 2.4, highShelfDb: -3.85, airLpHz: 9300 },
];

const REFERENCE_ROOTS = [36, 48, 60, 72, 84];

export class StageSoundEngine {
  private ctx: AudioContext | null = null;
  private channelBuses: GainNode[] = [];
  private lastChannels: MixerChannel[] | null = null;
  private padBus: GainNode | null = null;
  private activePadDrone: ActivePadDrone | null = null;
  private padRetuneTimer: number | null = null;
  private worshipPadRawBytesPromise: Promise<ArrayBuffer> | null = null;
  private worshipPadDecodePromise: Promise<CachedStereoPcm | null> | null = null;
  private cachedWorshipPadPcm: CachedStereoPcm | null = null;
  private worshipPadBuffer: AudioBuffer | null = null;
  private worshipPadBufferCtx: AudioContext | null = null;
  private padPhaseCursorSec = 0;
  private masterGain: GainNode | null = null;
  private dryBus: GainNode | null = null;

  // Nord Piano Sub-Bus (100% Pure 1:1 Direct Wire when nordPianoTimbre === 'original')
  private pianoInputBus: GainNode | null = null;
  private pianoTimbreDirectGain: GainNode | null = null;
  private pianoTimbreWetGain: GainNode | null = null;
  private pianoTimbreTrimGain: GainNode | null = null;
  private pianoTimbreLow: BiquadFilterNode | null = null;
  private pianoTimbreMid: BiquadFilterNode | null = null;
  private pianoTimbreHigh: BiquadFilterNode | null = null;
  private lastPedalNoiseAtMs = 0;

  // Studio Reverb Nodes
  private reverbSend: GainNode | null = null;
  private reverbConvolver: ConvolverNode | null = null;
  private reverbToneLp: BiquadFilterNode | null = null;
  private impulseBanks = new Map<ReverbSpaceType, AudioBuffer>();
  private currentReverbType: ReverbSpaceType = 'hall';

  // Studio Delay Nodes (Ping-Pong & Warm Analog Tape)
  private delaySend: GainNode | null = null;
  private delayFeedbackL: GainNode | null = null;
  private delayFeedbackR: GainNode | null = null;
  private delayCrossPanGain: GainNode | null = null;
  private delayMonoSpreadGain: GainNode | null = null;
  private delayToneLp: BiquadFilterNode | null = null;
  private delayFlutterDepth: GainNode | null = null;

  // Studio 3-Band Proportional-Q Equalizer Nodes + True Direct Bypass
  private eqBass: BiquadFilterNode | null = null;
  private eqMid: BiquadFilterNode | null = null;
  private eqTreb: BiquadFilterNode | null = null;
  private eqTrimGain: GainNode | null = null;
  private eqDirectGain: GainNode | null = null;
  private eqWetGain: GainNode | null = null;

  // Studio Hybrid Parallel Optical/VCA Compressor + Dedicated Wet Safety Limiter
  private stageComp: DynamicsCompressorNode | null = null;
  private compWetGain: GainNode | null = null;
  private compDryGain: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private expressionGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private meterBuffer = new Float32Array(256);

  private voiceSeq = 0;
  private activeVoices: ActiveMultiVoice[] = [];
  private preCachedBanks = new Map<SynthProfile, DecodedSampleZone[]>();
  private sustainPedal = false;
  private sustainLevel = 0; // 0..1 continuous half-damper CC64
  private sostenutoPedal = false; // CC66
  private softPedal = false; // CC67 Una Corda
  private expressionLevel = 1.0; // 0..1 CC11
  private pitchBendSemis = 0;
  private pendingSinkId: string | null = null;

  private params: EngineParams = {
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

  public constructor() {
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        void this.fetchWorshipPadSlice().catch(() => {});
      }, 120);
    }
  }

  public isSinkSelectionSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      'AudioContext' in window &&
      'setSinkId' in AudioContext.prototype
    );
  }

  public isAudioContextRunning(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  public enforcePlaybackMode(): void {
    this.enforceExclusivePlaybackSession();
  }

  private enforceExclusivePlaybackSession(): void {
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

    if ('mediaSession' in navigator && navigator.mediaSession) {
      try {
        if ('MediaMetadata' in window) {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: 'GugAi Keys · Modo Palco',
            artist: 'Saída Exclusiva sem Microfone',
          });
        }
        navigator.mediaSession.playbackState = 'playing';
        const blockedActions: MediaSessionAction[] = [
          'pause',
          'stop',
          'seekbackward',
          'seekforward',
          'previoustrack',
          'nexttrack',
        ];
        blockedActions.forEach((action) => {
          try {
            navigator.mediaSession.setActionHandler(action, () => {});
          } catch {
            // Unsupported action on current browser
          }
        });
      } catch {
        // Ignore MediaSession errors
      }
    }
  }

  private createHardwareAudioContext(): AudioContext {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const preferredLatencySec = Number(
      (this.params.bufferSize / this.params.sampleRate).toFixed(6)
    );

    try {
      return new AudioCtx({
        latencyHint: preferredLatencySec,
        sampleRate: this.params.sampleRate,
      });
    } catch {
      try {
        return new AudioCtx({
          latencyHint: preferredLatencySec,
        });
      } catch {
        return new AudioCtx({
          latencyHint: 'interactive',
        });
      }
    }
  }

  private getBufferSmoothingScale(buf: BufferSizeOption = this.params.bufferSize): number {
    if (buf === 64) return 0.72;
    if (buf === 256) return 1.22;
    return 1.0;
  }

  public ensureContext(): AudioContext {
    this.enforceExclusivePlaybackSession();

    if (!this.ctx) {
      this.ctx = this.createHardwareAudioContext();

      this.ctx.onstatechange = () => {
        if (
          this.ctx &&
          typeof document !== 'undefined' &&
          document.visibilityState === 'visible' &&
          (this.ctx.state === 'suspended' || (this.ctx.state as string) === 'interrupted')
        ) {
          void this.ctx.resume().catch(() => {});
        }
      };

      this.buildStudioImpulseBanks(this.ctx);
      this.setupSignalGraph(this.ctx);
      this.buildFactoryMultisamples(this.ctx);
      void this.ensureWorshipPadLoaded(this.ctx);
      if (this.lastChannels) {
        this.syncChannelFaders(this.lastChannels, true);
      }
      void this.applyAudioOutput(this.params.audioOutputId);
    }
    if (
      this.ctx.state === 'suspended' ||
      (this.ctx.state as string) === 'interrupted'
    ) {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private reconfigureAudioContext(): void {
    const prevCtx = this.ctx;
    if (!prevCtx) return;

    if (this.padRetuneTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.padRetuneTimer);
      this.padRetuneTimer = null;
    }

    if (this.activePadDrone) {
      if (this.activePadDrone.cleanupTimer && typeof window !== 'undefined') {
        window.clearTimeout(this.activePadDrone.cleanupTimer);
      }
      for (const src of this.activePadDrone.sources) {
        try {
          src.stop();
        } catch {
          // Safe cleanup
        }
      }
      try {
        this.activePadDrone.env.disconnect();
      } catch {
        // Safe cleanup
      }
      this.activePadDrone = null;
    }

    for (const voice of this.activeVoices) {
      for (const layer of voice.layers) {
        try {
          layer.src.onended = null;
          layer.src.stop();
        } catch {
          // Safe cleanup
        }
        if (layer.auxSources) {
          for (const aux of layer.auxSources) {
            try {
              aux.stop();
            } catch {
              // Safe cleanup
            }
          }
        }
      }
    }
    this.activeVoices = [];

    prevCtx.onstatechange = null;
    void prevCtx.close().catch(() => {});

    this.ctx = null;
    this.channelBuses = [];
    this.padBus = null;
    this.masterGain = null;
    this.dryBus = null;
    this.pianoInputBus = null;
    this.pianoTimbreDirectGain = null;
    this.pianoTimbreWetGain = null;
    this.pianoTimbreTrimGain = null;
    this.pianoTimbreLow = null;
    this.pianoTimbreMid = null;
    this.pianoTimbreHigh = null;
    this.reverbSend = null;
    this.reverbConvolver = null;
    this.reverbToneLp = null;
    this.delaySend = null;
    this.delayFeedbackL = null;
    this.delayFeedbackR = null;
    this.delayCrossPanGain = null;
    this.delayMonoSpreadGain = null;
    this.delayToneLp = null;
    this.delayFlutterDepth = null;
    this.eqBass = null;
    this.eqMid = null;
    this.eqTreb = null;
    this.eqTrimGain = null;
    this.eqDirectGain = null;
    this.eqWetGain = null;
    this.stageComp = null;
    this.compWetGain = null;
    this.compDryGain = null;
    this.limiter = null;
    this.expressionGain = null;
    this.analyser = null;
    this.worshipPadBuffer = null;
    this.worshipPadBufferCtx = null;

    this.ensureContext();
  }

  private createSoftSaturationCurve(driveAmount: number): Float32Array<ArrayBuffer> {
    const samples = 1024;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    const norm = Math.tanh(driveAmount);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / (samples - 1) - 1;
      curve[i] = Math.tanh(x * driveAmount) / norm;
    }
    return curve;
  }

  private buildStudioImpulseBanks(ctx: AudioContext): void {
    this.impulseBanks.set('stage', this.createAcousticSpaceImpulse(ctx, 1.55, 3.1, 7800, 1900, 0.46));
    this.impulseBanks.set('hall', this.createAcousticSpaceImpulse(ctx, 2.85, 2.55, 9200, 1550, 0.42));
    this.impulseBanks.set('cathedral', this.createAcousticSpaceImpulse(ctx, 4.45, 2.15, 8400, 1200, 0.36));
  }

  /**
   * Synthesizes a high-density acoustic impulse response with discrete stereo Hass early reflections,
   * progressive frequency-dependent air absorption (RT60 high damping), and low-mud filtering.
   */
  private createAcousticSpaceImpulse(
    ctx: AudioContext,
    durationSec: number,
    decayCurve: number,
    initialCutoffHz: number,
    tailCutoffHz: number,
    gainScale: number
  ): AudioBuffer {
    const sr = ctx.sampleRate;
    const length = Math.floor(sr * durationSec);
    const impulse = ctx.createBuffer(2, length, sr);

    const earlyReflectionsMs = [
      { msL: 11.3, msR: 14.7, amp: 0.58 },
      { msL: 19.1, msR: 22.9, amp: 0.46 },
      { msL: 28.7, msR: 33.4, amp: 0.38 },
      { msL: 41.2, msR: 38.1, amp: 0.31 },
      { msL: 54.6, msR: 59.8, amp: 0.24 },
      { msL: 68.3, msR: 63.5, amp: 0.19 },
    ];

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let lpState = 0;
      let hpState = 0;
      let prevIn = 0;
      const hpCoeff = Math.exp((-2 * Math.PI * 115) / sr);

      for (let i = 0; i < length; i++) {
        const t = i / length;
        const env = Math.pow(1 - t, decayCurve);
        const attackBloom = i < sr * 0.018 ? i / (sr * 0.018) : 1;

        // Progressive air-absorption lowpass across the reverb tail (removes digital white-noise fizz)
        const currentFc = initialCutoffHz * Math.pow(tailCutoffHz / initialCutoffHz, Math.pow(t, 0.72));
        const lpAlpha = 1 - Math.exp((-2 * Math.PI * currentFc) / sr);

        const rawNoise = (Math.random() * 2 - 1) * env * attackBloom;
        lpState += lpAlpha * (rawNoise - lpState);

        // Gentle high-pass to keep low-frequency tail crystal clear
        hpState = hpCoeff * (hpState + lpState - prevIn);
        prevIn = lpState;

        data[i] = hpState * gainScale;
      }

      // Inject discrete 3D early reflections
      for (const er of earlyReflectionsMs) {
        const idx = Math.floor(((ch === 0 ? er.msL : er.msR) / 1000) * sr);
        if (idx > 0 && idx < length - 2) {
          const sign = idx % 2 === 0 ? 1 : -1;
          data[idx] += sign * er.amp * gainScale * 0.85;
          data[idx + 1] += sign * er.amp * gainScale * 0.42;
        }
      }
    }

    return impulse;
  }

  private setupSignalGraph(ctx: AudioContext): void {
    this.dryBus = ctx.createGain();
    this.dryBus.gain.value = 1.0;

    // =========================================================================
    // 1. STUDIO MODULATED STEREO REVERB (STAGE / HALL / CATHEDRAL)
    // =========================================================================
    this.reverbSend = ctx.createGain();
    const reverbPreDelay = ctx.createDelay(0.1);
    reverbPreDelay.delayTime.value = 0.018; // 18ms studio pre-delay preserves dry piano attack clarity

    const reverbHpFilter = ctx.createBiquadFilter();
    reverbHpFilter.type = 'highpass';
    reverbHpFilter.frequency.value = 140;
    reverbHpFilter.Q.value = 0.65;

    this.reverbToneLp = ctx.createBiquadFilter();
    this.reverbToneLp.type = 'lowpass';
    this.reverbToneLp.frequency.value = 7200;
    this.reverbToneLp.Q.value = 0.55;

    this.reverbConvolver = ctx.createConvolver();
    this.currentReverbType = this.params.reverbType;
    this.reverbConvolver.buffer =
      this.impulseBanks.get(this.params.reverbType) ||
      this.impulseBanks.get('hall') ||
      null;

    // Subtle Lexicon-style stereo quadrature tail modulation (adds organic lushness)
    const revSplitter = ctx.createChannelSplitter(2);
    const revMerger = ctx.createChannelMerger(2);
    const revModDelayL = ctx.createDelay(0.02);
    const revModDelayR = ctx.createDelay(0.02);
    revModDelayL.delayTime.value = 0.0045;
    revModDelayR.delayTime.value = 0.0053;

    const revLfo = ctx.createOscillator();
    revLfo.type = 'sine';
    revLfo.frequency.value = 0.42;
    const revLfoGainL = ctx.createGain();
    const revLfoGainR = ctx.createGain();
    revLfoGainL.gain.value = 0.00065;
    revLfoGainR.gain.value = -0.00065;
    revLfo.connect(revLfoGainL);
    revLfo.connect(revLfoGainR);
    revLfoGainL.connect(revModDelayL.delayTime);
    revLfoGainR.connect(revModDelayR.delayTime);
    revLfo.start();

    const reverbReturn = ctx.createGain();
    reverbReturn.gain.value = 0.92;

    this.reverbSend.connect(reverbPreDelay);
    reverbPreDelay.connect(reverbHpFilter);
    reverbHpFilter.connect(this.reverbToneLp);
    this.reverbToneLp.connect(this.reverbConvolver);
    this.reverbConvolver.connect(revSplitter);
    revSplitter.connect(revModDelayL, 0);
    revSplitter.connect(revModDelayR, 1);
    revModDelayL.connect(revMerger, 0, 0);
    revModDelayR.connect(revMerger, 0, 1);
    revMerger.connect(reverbReturn);

    // =========================================================================
    // 2. STUDIO DUAL-MODE DELAY (STEREO PING-PONG & WARM ANALOG TAPE ECHO)
    // =========================================================================
    this.delaySend = ctx.createGain();

    const delayHpFilter = ctx.createBiquadFilter();
    delayHpFilter.type = 'highpass';
    delayHpFilter.frequency.value = 175;
    delayHpFilter.Q.value = 0.65;

    this.delayToneLp = ctx.createBiquadFilter();
    this.delayToneLp.type = 'lowpass';
    this.delayToneLp.frequency.value = 4200;
    this.delayToneLp.Q.value = 0.6;

    const delayTapeSaturation = ctx.createWaveShaper();
    delayTapeSaturation.curve = this.createSoftSaturationCurve(1.45);
    delayTapeSaturation.oversample = '2x';

    const delayL = ctx.createDelay(2.0);
    const delayR = ctx.createDelay(2.0);
    delayL.delayTime.value = 0.34;
    delayR.delayTime.value = 0.34;

    // Subtle analog tape wow/flutter LFO (engaged in TAPE mode)
    const flutterOsc = ctx.createOscillator();
    flutterOsc.type = 'sine';
    flutterOsc.frequency.value = 0.68;
    this.delayFlutterDepth = ctx.createGain();
    this.delayFlutterDepth.gain.value = 0.0;
    flutterOsc.connect(this.delayFlutterDepth);
    this.delayFlutterDepth.connect(delayL.delayTime);
    this.delayFlutterDepth.connect(delayR.delayTime);
    flutterOsc.start();

    this.delayFeedbackL = ctx.createGain();
    this.delayFeedbackR = ctx.createGain();
    this.delayFeedbackL.gain.value = 0.36;
    this.delayFeedbackR.gain.value = 0.36;

    // Cross-ping-pong vs Warm stereo tape routing gains
    this.delayCrossPanGain = ctx.createGain();
    this.delayMonoSpreadGain = ctx.createGain();
    this.delayCrossPanGain.gain.value = 1.0;
    this.delayMonoSpreadGain.gain.value = 0.0;

    const feedbackDampLp = ctx.createBiquadFilter();
    feedbackDampLp.type = 'lowpass';
    feedbackDampLp.frequency.value = 2900;

    const delayMerger = ctx.createChannelMerger(2);

    this.delaySend.connect(delayHpFilter);
    delayHpFilter.connect(this.delayToneLp);
    this.delayToneLp.connect(delayTapeSaturation);

    // Input feeds Left delay directly, and Right delay when in warm stereo tape mode
    delayTapeSaturation.connect(delayL);
    delayTapeSaturation.connect(this.delayMonoSpreadGain);
    this.delayMonoSpreadGain.connect(delayR);

    // Ping-Pong bounce L -> R -> Feedback -> L
    delayL.connect(this.delayCrossPanGain);
    this.delayCrossPanGain.connect(delayR);

    delayR.connect(this.delayFeedbackR);
    this.delayFeedbackR.connect(feedbackDampLp);
    feedbackDampLp.connect(delayL);

    delayL.connect(delayMerger, 0, 0);
    delayR.connect(delayMerger, 0, 1);

    const delayReturn = ctx.createGain();
    delayReturn.gain.value = 0.82;
    delayMerger.connect(delayReturn);

    // =========================================================================
    // 3. 5 DEDICATED LIVE PIANO LAYER BUSES + CONTINUOUS STAGE PAD BUS
    // =========================================================================
    // Nord Piano Engine Sub-Bus (100% Pure 1:1 Direct Wire Bypass by default)
    this.pianoInputBus = ctx.createGain();
    this.pianoInputBus.gain.value = 1.0;

    this.pianoTimbreDirectGain = ctx.createGain();
    this.pianoTimbreDirectGain.gain.value = 1.0;

    this.pianoTimbreWetGain = ctx.createGain();
    this.pianoTimbreWetGain.gain.value = 0.0;

    this.pianoTimbreTrimGain = ctx.createGain();
    this.pianoTimbreTrimGain.gain.value = 1.0;

    this.pianoTimbreLow = ctx.createBiquadFilter();
    this.pianoTimbreLow.type = 'lowshelf';
    this.pianoTimbreLow.frequency.value = 130;
    this.pianoTimbreLow.gain.value = 0;

    this.pianoTimbreMid = ctx.createBiquadFilter();
    this.pianoTimbreMid.type = 'peaking';
    this.pianoTimbreMid.frequency.value = 1150;
    this.pianoTimbreMid.Q.value = 0.9;
    this.pianoTimbreMid.gain.value = 0;

    this.pianoTimbreHigh = ctx.createBiquadFilter();
    this.pianoTimbreHigh.type = 'highshelf';
    this.pianoTimbreHigh.frequency.value = 4200;
    this.pianoTimbreHigh.gain.value = 0;

    // Pure 1:1 Direct Wire Path (active whenever nordPianoTimbre === 'original')
    this.pianoInputBus.connect(this.pianoTimbreDirectGain);
    this.pianoTimbreDirectGain.connect(this.pianoTimbreTrimGain);

    // Optional Nord Piano Timbre Voicing Path (engaged ONLY when user selects SOFT/MID/BRIGHT/DYNO)
    this.pianoInputBus.connect(this.pianoTimbreLow);
    this.pianoTimbreLow.connect(this.pianoTimbreMid);
    this.pianoTimbreMid.connect(this.pianoTimbreHigh);
    this.pianoTimbreHigh.connect(this.pianoTimbreWetGain);
    this.pianoTimbreWetGain.connect(this.pianoTimbreTrimGain);

    this.pianoTimbreTrimGain.connect(this.dryBus);
    this.pianoTimbreTrimGain.connect(this.reverbSend);
    this.pianoTimbreTrimGain.connect(this.delaySend);

    this.channelBuses = [];
    for (let ch = 0; ch < 5; ch++) {
      const chGain = ctx.createGain();
      chGain.gain.value = ch === 0 ? 0.85 : ch === 1 ? 0.35 : 0;
      chGain.connect(this.pianoInputBus);
      this.channelBuses.push(chGain);
    }

    this.padBus = ctx.createGain();
    this.padBus.gain.value = 0.44;
    const padReverbFeed = ctx.createGain();
    padReverbFeed.gain.value = 0.16; // Gentle acoustic glue; shimmer reverb is native to the C pad sample
    this.padBus.connect(this.dryBus);
    this.padBus.connect(padReverbFeed);
    padReverbFeed.connect(this.reverbSend);

    // =========================================================================
    // 4. CONSOLE-GRADE 3-BAND PROPORTIONAL-Q EQUALIZER + TRUE DIRECT BYPASS
    // =========================================================================
    const masterMixBus = ctx.createGain();
    masterMixBus.gain.value = 1.0;

    this.eqBass = ctx.createBiquadFilter();
    this.eqBass.type = 'lowshelf';
    this.eqBass.frequency.value = 105;
    this.eqBass.gain.value = 0;

    this.eqMid = ctx.createBiquadFilter();
    this.eqMid.type = 'peaking';
    this.eqMid.frequency.value = 1250;
    this.eqMid.Q.value = 0.85;
    this.eqMid.gain.value = 0;

    this.eqTreb = ctx.createBiquadFilter();
    this.eqTreb.type = 'highshelf';
    this.eqTreb.frequency.value = 6200;
    this.eqTreb.gain.value = 0;

    this.eqWetGain = ctx.createGain();
    this.eqWetGain.gain.value = 0.0;

    this.eqDirectGain = ctx.createGain();
    this.eqDirectGain.gain.value = 1.0;

    this.eqTrimGain = ctx.createGain();
    this.eqTrimGain.gain.value = 1.0;

    // =========================================================================
    // 5. STUDIO HYBRID PARALLEL OPTICAL/VCA BUS COMPRESSOR + TRANSPARENT CEILING
    // =========================================================================
    this.stageComp = ctx.createDynamicsCompressor();
    this.stageComp.knee.value = 16;
    this.stageComp.attack.value = 0.014;
    this.stageComp.release.value = 0.22;

    this.compWetGain = ctx.createGain();
    this.compWetGain.gain.value = 0.0;

    this.compDryGain = ctx.createGain();
    this.compDryGain.gain.value = 1.0;

    // Safety limiter is ONLY placed on the parallel compressor wet return so the dry path
    // never passes through Web Audio DynamicsCompressorNode pre-emphasis/phase coloration!
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -0.2;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.001;
    this.limiter.release.value = 0.05;

    this.expressionGain = ctx.createGain();
    this.expressionGain.gain.value = Math.pow(this.expressionLevel, 1.5);

    this.masterGain = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;

    // Master Signal Routing (100% Pure Bit-Transparent Dry Wire — Zero Filters, Zero Compressor Coloration)
    this.dryBus.connect(masterMixBus);
    reverbReturn.connect(masterMixBus);
    delayReturn.connect(masterMixBus);

    // True Direct Wire Bypass when EQ is flat or disabled
    masterMixBus.connect(this.eqDirectGain);
    this.eqDirectGain.connect(this.eqTrimGain);

    // Proportional-Q EQ Chain (engaged only when EQ is active and non-flat)
    masterMixBus.connect(this.eqBass);
    this.eqBass.connect(this.eqMid);
    this.eqMid.connect(this.eqTreb);
    this.eqTreb.connect(this.eqWetGain);
    this.eqWetGain.connect(this.eqTrimGain);

    // Parallel Stage Compression Wet Path
    this.eqTrimGain.connect(this.stageComp);
    this.stageComp.connect(this.compWetGain);
    this.compWetGain.connect(this.limiter);
    this.limiter.connect(this.expressionGain);

    // 100% Pure Uncolored Dry Path (Direct Unity GainNodes straight to DAC)
    this.eqTrimGain.connect(this.compDryGain);
    this.compDryGain.connect(this.expressionGain);

    this.expressionGain.connect(this.masterGain);
    this.masterGain.connect(this.analyser);
    this.masterGain.connect(ctx.destination);

    this.applyBusLevels();
  }

  private buildFactoryMultisamples(ctx: AudioContext): void {
    const profiles: SynthProfile[] = [
      'royal-grand',
      'velvet-upright',
      'tine-ep',
      'chamber-strings',
      'tonewheel-organ',
      'stage-grand-sf2',
      'fm-crystal-ep',
      'warm-analog-pad',
      'finger-bass',
      'live-brass',
    ];

    for (const profile of profiles) {
      const zones: DecodedSampleZone[] = [];
      REFERENCE_ROOTS.forEach((rootMidi, idx) => {
        const lowKey = idx === 0 ? 0 : rootMidi - 6;
        const highKey = idx === REFERENCE_ROOTS.length - 1 ? 127 : rootMidi + 5;
        const isSustained =
          profile === 'chamber-strings' ||
          profile === 'tonewheel-organ' ||
          profile === 'warm-analog-pad' ||
          profile === 'live-brass';

        const dur = isSustained ? 2.6 : 3.5;
        const sr = ctx.sampleRate;
        const frames = Math.floor(sr * dur);
        const buf = ctx.createBuffer(2, frames, sr);
        const left = buf.getChannelData(0);
        const right = buf.getChannelData(1);
        const f0 = midiToFreq(rootMidi);

        const cycleSamples = Math.max(1, Math.round(sr / f0));
        const loopStartSample = cycleSamples * Math.floor((sr * 0.55) / cycleSamples);
        const loopEndSample = cycleSamples * Math.floor((sr * 2.25) / cycleSamples);

        for (let i = 0; i < frames; i++) {
          const t = i / sr;
          let sampleL = 0;
          let sampleR = 0;

          if (
            profile === 'royal-grand' ||
            profile === 'stage-grand-sf2' ||
            profile === 'velvet-upright'
          ) {
            const bright =
              profile === 'stage-grand-sf2' ? 1.25 : profile === 'velvet-upright' ? 0.52 : 0.95;
            const inharm = 0.00018;
            const partials = [1, 2, 3, 4, 5, 6, 7, 8];
            const weights = [1.0, 0.56, 0.34, 0.21, 0.14, 0.09, 0.05, 0.03];
            for (let p = 0; p < partials.length; p++) {
              const n = partials[p];
              const fn = f0 * n * Math.sqrt(1 + inharm * n * n);
              if (fn > sr * 0.44) break;
              const pDecay = Math.exp(-t * (0.82 + n * 0.56) * (f0 / 220) * 0.55);
              const w = weights[p] * Math.pow(bright, (n - 1) * 0.45);
              sampleL += Math.sin(2 * Math.PI * fn * t) * w * pDecay;
              sampleR += Math.sin(2 * Math.PI * (fn * 1.0006) * t + p * 0.3) * w * pDecay;
            }
            const hammer =
              Math.exp(-t * 160) *
              Math.sin(2 * Math.PI * f0 * 7.5 * t) *
              (profile === 'velvet-upright' ? 0.05 : 0.15);
            sampleL = (sampleL + hammer) * 0.4;
            sampleR = (sampleR + hammer) * 0.4;
          } else if (profile === 'tine-ep' || profile === 'fm-crystal-ep') {
            const modIndex = (profile === 'fm-crystal-ep' ? 2.4 : 1.35) * Math.exp(-t * 4.5);
            const ratio = profile === 'fm-crystal-ep' ? 14 : 7;
            const bell =
              Math.sin(2 * Math.PI * f0 * ratio * t) *
              Math.exp(-t * 11) *
              (profile === 'fm-crystal-ep' ? 0.24 : 0.15);
            const bodyEnv = Math.exp(-t * 1.35);
            const mod = Math.sin(2 * Math.PI * f0 * 2 * t) * modIndex;
            sampleL = (Math.sin(2 * Math.PI * f0 * t + mod) * bodyEnv + bell) * 0.45;
            sampleR =
              (Math.sin(2 * Math.PI * (f0 * 1.0012) * t + mod + 0.35) * bodyEnv + bell * 0.9) *
              0.45;
          } else if (profile === 'tonewheel-organ') {
            const ratios = [0.5, 1.5, 1, 2, 3, 4];
            const amps = [0.45, 0.38, 0.5, 0.22, 0.12, 0.1];
            for (let d = 0; d < ratios.length; d++) {
              const fd = f0 * ratios[d];
              if (fd < sr * 0.44) {
                sampleL += Math.sin(2 * Math.PI * fd * t) * amps[d];
                sampleR += Math.sin(2 * Math.PI * fd * t + 0.2) * amps[d];
              }
            }
            const click = Math.exp(-t * 280) * (Math.random() * 2 - 1) * 0.12;
            sampleL = (sampleL + click) * 0.34;
            sampleR = (sampleL + click) * 0.34;
          } else if (profile === 'chamber-strings' || profile === 'warm-analog-pad') {
            const detunes =
              profile === 'chamber-strings' ? [0.996, 1.0, 1.004, 1.998] : [0.994, 1.0, 1.006, 0.5];
            for (let v = 0; v < detunes.length; v++) {
              const fv = f0 * detunes[v];
              for (let h = 1; h <= (profile === 'warm-analog-pad' ? 5 : 8); h++) {
                if (fv * h > sr * 0.42) break;
                const amp =
                  (1 / h) *
                  (profile === 'warm-analog-pad' ? Math.exp(-h * 0.35) : Math.exp(-h * 0.18));
                sampleL += Math.sin(2 * Math.PI * fv * h * t + v * 1.1) * amp;
                sampleR += Math.sin(2 * Math.PI * fv * h * t + v * 2.1) * amp;
              }
            }
            sampleL *= 0.14;
            sampleR *= 0.14;
          } else if (profile === 'finger-bass') {
            const env = Math.exp(-t * 2.1);
            const pluckEnv = Math.exp(-t * 18);
            sampleL =
              (Math.sin(2 * Math.PI * f0 * t) * 0.72 +
                Math.sin(2 * Math.PI * f0 * 2 * t) * 0.38 * (0.4 + pluckEnv) +
                Math.sin(2 * Math.PI * f0 * 3 * t) * 0.18 * pluckEnv) *
              env *
              0.52;
            sampleR = sampleL;
          } else if (profile === 'live-brass') {
            const brassBright = 1 - Math.exp(-t * 35);
            for (let h = 1; h <= 9; h++) {
              if (f0 * h > sr * 0.42) break;
              const amp = Math.pow(0.76, h - 1) * (h > 2 ? brassBright : 1);
              sampleL += Math.sin(2 * Math.PI * f0 * h * t) * amp;
              sampleR += Math.sin(2 * Math.PI * (f0 * 1.002) * h * t + 0.25) * amp;
            }
            sampleL *= 0.2;
            sampleR *= 0.2;
          }

          left[i] = sampleL;
          right[i] = sampleR;
        }

        zones.push({
          name: `${profile}-${rootMidi}`,
          buffer: buf,
          rootMidi,
          lowKey,
          highKey,
          lowVel: 0,
          highVel: 127,
          loopStartSec: loopStartSample / sr,
          loopEndSec: loopEndSample / sr,
          loopEnabled: isSustained,
          pitchCorrectionCents: 0,
        });
      });

      this.preCachedBanks.set(profile, zones);
    }
  }

  public syncChannelFaders(channels: MixerChannel[], immediate = false): void {
    this.lastChannels = channels.map((ch) => ({ ...ch }));
    if (!this.ctx || this.channelBuses.length === 0) return;
    const now = this.ctx.currentTime;
    const tau = 0.018 * this.getBufferSmoothingScale();
    channels.forEach((ch, idx) => {
      const bus = this.channelBuses[idx];
      if (!bus) return;
      const linear = ch.muted ? 0 : Math.max(0, Math.min(1, ch.volume / 100));
      const gainVal = Math.pow(linear, 1.55);
      if (immediate) {
        bus.gain.cancelScheduledValues(now);
        bus.gain.setValueAtTime(gainVal, now);
      } else {
        bus.gain.setTargetAtTime(gainVal, now, tau);
      }
    });
  }

  private isLogicalDefaultSink(id: string | undefined): boolean {
    if (!id || id === 'default') return true;
    return id.startsWith('usb:') || id.startsWith('hid:') || id.startsWith('midi-audio:');
  }

  public isAudioRoutingHealthy(expectedOutputId: string): boolean {
    if (typeof window === 'undefined') return false;
    const hasAudioCtx =
      'AudioContext' in window ||
      'webkitAudioContext' in (window as unknown as Record<string, unknown>);
    if (!hasAudioCtx) return false;
    if (!this.ctx) return true;
    if ((this.ctx.state as string) === 'closed') return false;
    if (!this.isLogicalDefaultSink(expectedOutputId) && 'sinkId' in this.ctx) {
      if (this.pendingSinkId === expectedOutputId) {
        return true;
      }
      const rawSink = (this.ctx as AudioContext & { sinkId?: string | { type?: string } }).sinkId;
      if (typeof rawSink === 'string') {
        return rawSink === expectedOutputId;
      }
      // AudioSinkInfo object (e.g. { type: 'none' }) or unset while pending
      return false;
    }
    return true;
  }

  public async applyAudioOutput(
    sinkId?: string,
    instantiateContext = false
  ): Promise<boolean> {
    if (sinkId !== undefined) {
      this.params.audioOutputId = sinkId;
    }
    this.enforceExclusivePlaybackSession();
    if (!this.ctx && instantiateContext) {
      this.ensureContext();
    }
    if (!this.ctx) return true;

    if (
      this.ctx.state === 'suspended' ||
      (this.ctx.state as string) === 'interrupted'
    ) {
      await this.ctx.resume().catch(() => {});
    }

    if ('setSinkId' in this.ctx) {
      const sinkCapable = this.ctx as AudioContext & {
        setSinkId?: (id: string) => Promise<void>;
      };
      const targetSink = this.isLogicalDefaultSink(this.params.audioOutputId)
        ? ''
        : this.params.audioOutputId;
      this.pendingSinkId = targetSink;
      try {
        await sinkCapable.setSinkId?.(targetSink);
        return true;
      } catch {
        this.params.audioOutputId = 'default';
        this.pendingSinkId = '';
        await sinkCapable.setSinkId?.('').catch(() => {});
        return false;
      } finally {
        if (this.pendingSinkId === targetSink || this.pendingSinkId === '') {
          this.pendingSinkId = null;
        }
      }
    }
    return true;
  }

  public updateParams(next: Partial<EngineParams>): void {
    const prevOutputId = this.params.audioOutputId;
    const prevBufferSize = this.params.bufferSize;
    const prevSampleRate = this.params.sampleRate;
    this.params = { ...this.params, ...next };

    const hwBufferChanged =
      (next.bufferSize !== undefined && next.bufferSize !== prevBufferSize) ||
      (next.sampleRate !== undefined && next.sampleRate !== prevSampleRate);

    if (hwBufferChanged && this.ctx) {
      this.reconfigureAudioContext();
      return;
    }

    if (this.params.padEnabled && !this.ctx) {
      this.ensureContext();
    }
    if (this.ctx) {
      this.applyBusLevels();
      if (next.audioOutputId !== undefined && next.audioOutputId !== prevOutputId) {
        void this.applyAudioOutput(next.audioOutputId);
      }
    }
  }

  private applyBusLevels(): void {
    if (
      !this.ctx ||
      !this.masterGain ||
      !this.padBus ||
      !this.pianoTimbreDirectGain ||
      !this.pianoTimbreWetGain ||
      !this.pianoTimbreTrimGain ||
      !this.pianoTimbreLow ||
      !this.pianoTimbreMid ||
      !this.pianoTimbreHigh ||
      !this.reverbSend ||
      !this.reverbConvolver ||
      !this.reverbToneLp ||
      !this.delaySend ||
      !this.delayFeedbackR ||
      !this.delayCrossPanGain ||
      !this.delayMonoSpreadGain ||
      !this.delayToneLp ||
      !this.delayFlutterDepth ||
      !this.eqBass ||
      !this.eqMid ||
      !this.eqTreb ||
      !this.eqTrimGain ||
      !this.eqDirectGain ||
      !this.eqWetGain ||
      !this.stageComp ||
      !this.compWetGain ||
      !this.compDryGain
    ) {
      return;
    }
    const now = this.ctx.currentTime;

    // 0. Nord Piano Timbre Voicing (100% Pure 1:1 Direct Wire Bypass when 'original')
    const nordTimbre: NordPianoTimbreVoicing = this.params.nordPianoTimbre ?? 'original';
    if (nordTimbre === 'original') {
      this.pianoTimbreLow.gain.setTargetAtTime(0, now, 0.015);
      this.pianoTimbreMid.gain.setTargetAtTime(0, now, 0.015);
      this.pianoTimbreHigh.gain.setTargetAtTime(0, now, 0.015);
      this.pianoTimbreDirectGain.gain.setTargetAtTime(1.0, now, 0.015);
      this.pianoTimbreWetGain.gain.setTargetAtTime(0.0, now, 0.015);
      this.pianoTimbreTrimGain.gain.setTargetAtTime(1.0, now, 0.015);
    } else {
      let lowFreq = 130;
      let lowGain = 0;
      let midFreq = 1150;
      let midQ = 0.9;
      let midGain = 0;
      let highFreq = 4200;
      let highGain = 0;
      let trim = 1.0;

      if (nordTimbre === 'soft') {
        lowGain = 0.8;
        midFreq = 1350;
        midQ = 0.8;
        midGain = -2.2;
        highFreq = 3200;
        highGain = -4.8;
        trim = 1.02;
      } else if (nordTimbre === 'mid') {
        lowFreq = 140;
        lowGain = -1.5;
        midFreq = 1150;
        midQ = 0.9;
        midGain = 3.6;
        highFreq = 4600;
        highGain = 0.8;
        trim = 0.9;
      } else if (nordTimbre === 'bright') {
        lowGain = -0.6;
        midFreq = 2200;
        midQ = 0.85;
        midGain = 2.2;
        highFreq = 4200;
        highGain = 4.6;
        trim = 0.86;
      } else if (nordTimbre === 'dyno1') {
        lowFreq = 130;
        lowGain = 2.4;
        midFreq = 950;
        midQ = 0.95;
        midGain = -3.2;
        highFreq = 5000;
        highGain = 5.5;
        trim = 0.84;
      } else if (nordTimbre === 'dyno2') {
        lowFreq = 120;
        lowGain = 3.0;
        midFreq = 860;
        midQ = 1.05;
        midGain = -4.6;
        highFreq = 4800;
        highGain = 7.0;
        trim = 0.79;
      }

      this.pianoTimbreLow.frequency.setTargetAtTime(lowFreq, now, 0.018);
      this.pianoTimbreLow.gain.setTargetAtTime(lowGain, now, 0.018);
      this.pianoTimbreMid.frequency.setTargetAtTime(midFreq, now, 0.018);
      this.pianoTimbreMid.Q.setTargetAtTime(midQ, now, 0.018);
      this.pianoTimbreMid.gain.setTargetAtTime(midGain, now, 0.018);
      this.pianoTimbreHigh.frequency.setTargetAtTime(highFreq, now, 0.018);
      this.pianoTimbreHigh.gain.setTargetAtTime(highGain, now, 0.018);
      this.pianoTimbreDirectGain.gain.setTargetAtTime(0.0, now, 0.015);
      this.pianoTimbreWetGain.gain.setTargetAtTime(1.0, now, 0.015);
      this.pianoTimbreTrimGain.gain.setTargetAtTime(trim, now, 0.018);
    }

    // 1. Master Volume
    const normVol = this.params.masterMuted
      ? 0
      : Math.max(0, Math.min(1, this.params.masterVolume / 100));
    this.masterGain.gain.setTargetAtTime(Math.pow(normVol, 1.5), now, 0.015);

    // 2. Effects (Reverb Space + Delay Mode + Natural Tail Spillover Bypass)
    if (this.currentReverbType !== this.params.reverbType) {
      this.currentReverbType = this.params.reverbType;
      const nextImpulse = this.impulseBanks.get(this.params.reverbType);
      if (nextImpulse) {
        this.reverbConvolver.buffer = nextImpulse;
      }
    }

    const revToneCutoff =
      this.params.reverbType === 'stage'
        ? 7800
        : this.params.reverbType === 'cathedral'
        ? 5800
        : 6900;
    this.reverbToneLp.frequency.setTargetAtTime(revToneCutoff, now, 0.025);

    const revActive = this.params.fxEnabled && (this.params.reverbEnabled ?? true);
    const revNorm = revActive
      ? Math.max(0, Math.min(1, this.params.reverb / 100))
      : 0;
    this.reverbSend.gain.setTargetAtTime(Math.pow(revNorm, 1.25) * 0.86, now, 0.02);

    const dlyActive = this.params.fxEnabled && (this.params.delayEnabled ?? true);
    const dlyNorm = dlyActive
      ? Math.max(0, Math.min(1, this.params.delay / 100))
      : 0;
    this.delaySend.gain.setTargetAtTime(Math.pow(dlyNorm, 1.2) * 0.65, now, 0.02);
    this.delayFeedbackR.gain.setTargetAtTime(0.24 + dlyNorm * 0.28, now, 0.025);

    if (this.params.delayMode === 'tape') {
      this.delayToneLp.frequency.setTargetAtTime(2350, now, 0.025);
      this.delayFlutterDepth.gain.setTargetAtTime(0.00048, now, 0.03);
      this.delayCrossPanGain.gain.setTargetAtTime(0.55, now, 0.025);
      this.delayMonoSpreadGain.gain.setTargetAtTime(0.65, now, 0.025);
    } else {
      this.delayToneLp.frequency.setTargetAtTime(4400, now, 0.025);
      this.delayFlutterDepth.gain.setTargetAtTime(0.0, now, 0.03);
      this.delayCrossPanGain.gain.setTargetAtTime(1.0, now, 0.025);
      this.delayMonoSpreadGain.gain.setTargetAtTime(0.0, now, 0.025);
    }

    // 3. 3-Band Proportional-Q Studio Equalizer (with 100% pure direct wire bypass when flat or off)
    const isEqFlat =
      this.params.bass === 50 && this.params.mid === 50 && this.params.treb === 50;

    if (this.params.eqEnabled && !isEqFlat) {
      const bassDb = ((Math.max(0, Math.min(100, this.params.bass)) - 50) / 50) * 15;
      const midDb = ((Math.max(0, Math.min(100, this.params.mid)) - 50) / 50) * 15;
      const trebDb = ((Math.max(0, Math.min(100, this.params.treb)) - 50) / 50) * 15;

      const proportionalMidQ = 0.72 + (Math.abs(midDb) / 15) * 0.88;

      const posBoostSum =
        Math.max(0, bassDb) * 0.22 +
        Math.max(0, midDb) * 0.2 +
        Math.max(0, trebDb) * 0.16;
      const trimLinear = Math.pow(10, -posBoostSum / 20);

      this.eqBass.gain.setTargetAtTime(bassDb, now, 0.018);
      this.eqMid.Q.setTargetAtTime(proportionalMidQ, now, 0.018);
      this.eqMid.gain.setTargetAtTime(midDb, now, 0.018);
      this.eqTreb.gain.setTargetAtTime(trebDb, now, 0.018);
      this.eqDirectGain.gain.setTargetAtTime(0.0, now, 0.015);
      this.eqWetGain.gain.setTargetAtTime(1.0, now, 0.015);
      this.eqTrimGain.gain.setTargetAtTime(trimLinear, now, 0.02);
    } else {
      this.eqBass.gain.setTargetAtTime(0, now, 0.018);
      this.eqMid.gain.setTargetAtTime(0, now, 0.018);
      this.eqTreb.gain.setTargetAtTime(0, now, 0.018);
      this.eqDirectGain.gain.setTargetAtTime(1.0, now, 0.015);
      this.eqWetGain.gain.setTargetAtTime(0.0, now, 0.015);
      this.eqTrimGain.gain.setTargetAtTime(1.0, now, 0.02);
    }

    // 4. Studio Hybrid Parallel Optical/VCA Stage Compressor
    if (this.params.compressorEnabled && this.params.compressor > 0) {
      const amt = Math.max(0, Math.min(1, this.params.compressor / 100));
      const isFast = this.params.compMode === 'fast';

      const targetAttack = isFast ? 0.004 : 0.015;
      const targetRelease = isFast ? 0.11 : 0.24;
      const targetKnee = isFast ? 8 : 18;
      const targetThreshold = -9 - amt * 27; // -9 dB down to -36 dB
      const targetRatio = 1.6 + amt * (isFast ? 7.4 : 5.4);

      // Hybrid NY parallel blend preserves natural piano hammer snap while adding thick sustain
      const wetMix = Math.min(1, 0.35 + amt * 0.65);
      const dryMix = (1 - wetMix) * 0.88;
      const makeupLinear = (1.0 + amt * 0.85) * wetMix;

      this.stageComp.attack.setTargetAtTime(targetAttack, now, 0.02);
      this.stageComp.release.setTargetAtTime(targetRelease, now, 0.02);
      this.stageComp.knee.setTargetAtTime(targetKnee, now, 0.02);
      this.stageComp.threshold.setTargetAtTime(targetThreshold, now, 0.02);
      this.stageComp.ratio.setTargetAtTime(targetRatio, now, 0.02);
      this.compWetGain.gain.setTargetAtTime(makeupLinear, now, 0.02);
      this.compDryGain.gain.setTargetAtTime(dryMix, now, 0.02);
    } else {
      // True uncolored studio bypass
      this.stageComp.threshold.setTargetAtTime(0, now, 0.02);
      this.stageComp.ratio.setTargetAtTime(1, now, 0.02);
      this.compWetGain.gain.setTargetAtTime(0.0, now, 0.02);
      this.compDryGain.gain.setTargetAtTime(1.0, now, 0.02);
    }

    // 5. Worship Shimmer Pad Bus (Sampled C Pad Model Replicated Across C..B)
    const padNorm = Math.max(0, Math.min(1, (this.params.padVolume ?? 65) / 100));
    this.padBus.gain.setTargetAtTime(Math.pow(padNorm, 1.35) * 0.78, now, 0.022);
    this.syncPadDrone();
  }

  private trimToMp3FrameBoundary(buf: ArrayBuffer): ArrayBuffer {
    if (buf.byteLength < 600_000) return buf;
    const bytes = new Uint8Array(buf);
    const minSearchIdx = Math.max(0, bytes.length - 16_384);
    for (let i = bytes.length - 1050; i >= minSearchIdx; i--) {
      if (
        bytes[i] === 0xff &&
        (bytes[i + 1] & 0xfe) === 0xfa &&
        (bytes[i + 2] & 0xf0) === 0xe0
      ) {
        const nextA = i + 1044;
        const nextB = i + 1045;
        const validNext =
          (nextA + 1 < bytes.length && bytes[nextA] === 0xff && (bytes[nextA + 1] & 0xfe) === 0xfa) ||
          (nextB + 1 < bytes.length && bytes[nextB] === 0xff && (bytes[nextB + 1] & 0xfe) === 0xfa);
        if (validNext) {
          return buf.slice(0, i);
        }
      }
    }
    return buf;
  }

  private async readStreamSlice(res: Response, maxBytes: number): Promise<ArrayBuffer> {
    if (res.status === 206) {
      const partial = await res.arrayBuffer();
      return this.trimToMp3FrameBoundary(partial);
    }

    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let collected = 0;

      while (collected < maxBytes) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        chunks.push(value);
        collected += value.byteLength;
      }

      await reader.cancel().catch(() => {});

      const finalLen = Math.min(collected, maxBytes);
      const merged = new Uint8Array(finalLen);
      let offset = 0;
      for (const chunk of chunks) {
        const remaining = finalLen - offset;
        if (remaining <= 0) break;
        const slice = chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
        merged.set(slice, offset);
        offset += slice.byteLength;
      }
      return this.trimToMp3FrameBoundary(merged.buffer);
    }

    const full = await res.arrayBuffer();
    const capped = full.byteLength > maxBytes ? full.slice(0, maxBytes) : full;
    return this.trimToMp3FrameBoundary(capped);
  }

  private fetchWorshipPadSlice(): Promise<ArrayBuffer> {
    if (this.worshipPadRawBytesPromise) {
      return this.worshipPadRawBytesPromise;
    }
    if (typeof window === 'undefined' || typeof fetch === 'undefined') {
      return Promise.reject(new Error('Fetch unavailable'));
    }

    this.worshipPadRawBytesPromise = (async () => {
      try {
        try {
          const rangeRes = await fetch(WORSHIP_SHIMMER_PAD_C_URL, {
            headers: { Range: `bytes=0-${WORSHIP_PAD_SLICE_BYTES - 1}` },
          });
          if (rangeRes.ok || rangeRes.status === 206) {
            return await this.readStreamSlice(rangeRes, WORSHIP_PAD_SLICE_BYTES);
          }
        } catch {
          // Fallback to standard fetch without Range header
        }

        const fallbackRes = await fetch(WORSHIP_SHIMMER_PAD_C_URL);
        if (!fallbackRes.ok) {
          throw new Error(`Worship Pad HTTP ${fallbackRes.status}`);
        }
        return await this.readStreamSlice(fallbackRes, WORSHIP_PAD_SLICE_BYTES);
      } catch (err) {
        this.worshipPadRawBytesPromise = null;
        throw err;
      }
    })();

    return this.worshipPadRawBytesPromise;
  }

  private buildSeamlessWorshipPadPcm(decoded: AudioBuffer): CachedStereoPcm {
    const sr = decoded.sampleRate;
    const totalFrames = decoded.length;
    const totalDur = totalFrames / sr;

    // Extract a lush 50s steady-state stereo loop (18s..68s) with an 8s equal-power pre-roll crossfade (10s..18s)
    const xfadeSec = Math.min(8.0, Math.max(1.5, totalDur * 0.11));
    const anchorSec = Math.min(18.0, Math.max(xfadeSec + 1.5, totalDur * 0.24));
    const availAfterAnchor = Math.max(4.0, totalDur - anchorSec - 0.8);
    const loopSec = Math.min(50.0, availAfterAnchor);

    const loopFrames = Math.max(4096, Math.floor(loopSec * sr));
    const xfadeFrames = Math.min(Math.floor(xfadeSec * sr), Math.floor(loopFrames * 0.4));
    const anchorFrame = Math.min(
      Math.max(xfadeFrames, Math.floor(anchorSec * sr)),
      Math.max(xfadeFrames, totalFrames - loopFrames - 1)
    );
    const bodyFrames = loopFrames - xfadeFrames;

    const srcL = decoded.getChannelData(0);
    const srcR = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : srcL;

    const outL = new Float32Array(new ArrayBuffer(loopFrames * 4));
    const outR = new Float32Array(new ArrayBuffer(loopFrames * 4));

    for (let i = 0; i < bodyFrames; i++) {
      const idx = Math.min(totalFrames - 1, anchorFrame + i);
      outL[i] = srcL[idx];
      outR[i] = srcR[idx];
    }

    for (let k = 0; k < xfadeFrames; k++) {
      const alpha = (k + 1) / (xfadeFrames + 1);
      const gainOut = Math.cos(alpha * Math.PI * 0.5);
      const gainIn = Math.sin(alpha * Math.PI * 0.5);

      const tailIdx = Math.min(totalFrames - 1, anchorFrame + bodyFrames + k);
      const preIdx = Math.max(0, Math.min(totalFrames - 1, anchorFrame - xfadeFrames + k));

      outL[bodyFrames + k] = srcL[tailIdx] * gainOut + srcL[preIdx] * gainIn;
      outR[bodyFrames + k] = srcR[tailIdx] * gainOut + srcR[preIdx] * gainIn;
    }

    let peak = 0;
    for (let i = 0; i < loopFrames; i++) {
      const al = Math.abs(outL[i]);
      const ar = Math.abs(outR[i]);
      if (al > peak) peak = al;
      if (ar > peak) peak = ar;
    }

    const normGain = peak > 0.001 ? Math.min(3.2, Math.max(0.5, 0.78 / peak)) : 1.0;
    if (Math.abs(normGain - 1.0) > 0.01) {
      for (let i = 0; i < loopFrames; i++) {
        outL[i] *= normGain;
        outR[i] *= normGain;
      }
    }

    return { left: outL, right: outR, sampleRate: sr };
  }

  private getOrCreateWorshipPadBuffer(ctx: AudioContext): AudioBuffer | null {
    if (!this.cachedWorshipPadPcm) return null;
    if (this.worshipPadBuffer && this.worshipPadBufferCtx === ctx) {
      return this.worshipPadBuffer;
    }

    const { left, right, sampleRate } = this.cachedWorshipPadPcm;
    const buffer = ctx.createBuffer(2, left.length, sampleRate);
    buffer.copyToChannel(left, 0);
    buffer.copyToChannel(right, 1);
    this.worshipPadBuffer = buffer;
    this.worshipPadBufferCtx = ctx;
    return buffer;
  }

  private ensureWorshipPadLoaded(ctx: AudioContext): Promise<CachedStereoPcm | null> {
    if (this.cachedWorshipPadPcm) {
      this.getOrCreateWorshipPadBuffer(ctx);
      return Promise.resolve(this.cachedWorshipPadPcm);
    }
    if (this.worshipPadDecodePromise) {
      return this.worshipPadDecodePromise;
    }

    this.worshipPadDecodePromise = (async () => {
      try {
        const rawMp3 = await this.fetchWorshipPadSlice();
        const decodeCtx = this.ctx || ctx;
        const decoded = await decodeCtx.decodeAudioData(rawMp3.slice(0));
        this.cachedWorshipPadPcm = this.buildSeamlessWorshipPadPcm(decoded);
        if (this.ctx) {
          this.getOrCreateWorshipPadBuffer(this.ctx);
          if (this.params.padEnabled && !this.activePadDrone) {
            this.syncPadDrone();
          }
        }
        return this.cachedWorshipPadPcm;
      } catch {
        this.worshipPadDecodePromise = null;
        return null;
      }
    })();

    return this.worshipPadDecodePromise;
  }

  private syncPadDrone(): void {
    if (!this.ctx || !this.padBus) return;

    const targetNote = ((Math.round(this.params.padNote ?? 0) % 12) + 12) % 12;
    const targetOctave = Math.max(-2, Math.min(2, Math.round(this.params.padOctave ?? 0)));

    if (!this.params.padEnabled) {
      if (this.padRetuneTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(this.padRetuneTimer);
        this.padRetuneTimer = null;
      }
      if (this.activePadDrone) {
        this.fadeOutPadDrone(this.activePadDrone, false);
        this.activePadDrone = null;
      }
      return;
    }

    const padBuffer = this.getOrCreateWorshipPadBuffer(this.ctx);
    if (!padBuffer) {
      void this.ensureWorshipPadLoaded(this.ctx);
      return;
    }

    if (!this.activePadDrone) {
      this.activePadDrone = this.spawnPadDrone(targetNote, targetOctave, padBuffer, false);
      return;
    }

    if (
      this.activePadDrone.noteIndex !== targetNote ||
      this.activePadDrone.octaveShift !== targetOctave
    ) {
      if (typeof window !== 'undefined') {
        if (this.padRetuneTimer !== null) {
          window.clearTimeout(this.padRetuneTimer);
        }
        this.padRetuneTimer = window.setTimeout(() => {
          this.padRetuneTimer = null;
          if (!this.params.padEnabled || !this.ctx || !this.padBus) return;
          const readyBuf = this.getOrCreateWorshipPadBuffer(this.ctx);
          if (!readyBuf) return;

          const latestNote = ((Math.round(this.params.padNote ?? 0) % 12) + 12) % 12;
          const latestOct = Math.max(-2, Math.min(2, Math.round(this.params.padOctave ?? 0)));
          if (
            this.activePadDrone &&
            this.activePadDrone.noteIndex === latestNote &&
            this.activePadDrone.octaveShift === latestOct
          ) {
            return;
          }
          if (this.activePadDrone) {
            this.fadeOutPadDrone(this.activePadDrone, false);
          }
          this.activePadDrone = this.spawnPadDrone(latestNote, latestOct, readyBuf, true);
        }, 75);
      } else {
        this.fadeOutPadDrone(this.activePadDrone, false);
        this.activePadDrone = this.spawnPadDrone(targetNote, targetOctave, padBuffer, true);
      }
    }
  }

  private spawnPadDrone(
    noteIndex: number,
    octaveShift: number,
    padBuffer: AudioBuffer,
    isCrossfade: boolean
  ): ActivePadDrone {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const keyProfile = WORSHIP_PAD_KEY_PROFILES[noteIndex] || WORSHIP_PAD_KEY_PROFILES[0];
    const totalSemitones = octaveShift * 12 + keyProfile.semitonesFromC;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.setTargetAtTime(1.0, now, isCrossfade ? 0.36 : 0.45);

    // Sub-rumble protection tuned for deep octave shifts (-1 / -2)
    const cleanHp = ctx.createBiquadFilter();
    cleanHp.type = 'highpass';
    cleanHp.frequency.setValueAtTime(octaveShift <= -2 ? 46 : octaveShift === -1 ? 38 : 30, now);
    cleanHp.Q.value = 0.65;

    // Formant / spectral balance filters keep every transposed key faithful to the C Shimmer model
    const warmLowShelf = ctx.createBiquadFilter();
    warmLowShelf.type = 'lowshelf';
    warmLowShelf.frequency.setValueAtTime(135, now);
    const lowShelfGain =
      keyProfile.lowShelfDb + (octaveShift < 0 ? octaveShift * 1.1 : octaveShift * 0.45);
    warmLowShelf.gain.setValueAtTime(lowShelfGain, now);

    const shimmerTiltShelf = ctx.createBiquadFilter();
    shimmerTiltShelf.type = 'highshelf';
    shimmerTiltShelf.frequency.setValueAtTime(4800, now);
    const highShelfGain =
      keyProfile.highShelfDb + (octaveShift < 0 ? Math.abs(octaveShift) * 1.45 : -octaveShift * 1.35);
    shimmerTiltShelf.gain.setValueAtTime(highShelfGain, now);

    const silkAirLp = ctx.createBiquadFilter();
    silkAirLp.type = 'lowpass';
    const targetAirHz = Math.max(
      5800,
      Math.min(17500, keyProfile.airLpHz - Math.max(0, octaveShift) * 1650)
    );
    silkAirLp.frequency.setValueAtTime(targetAirHz, now);
    silkAirLp.Q.value = 0.56;

    cleanHp.connect(warmLowShelf);
    warmLowShelf.connect(shimmerTiltShelf);
    shimmerTiltShelf.connect(silkAirLp);
    silkAirLp.connect(env);

    if (this.padBus) {
      env.connect(this.padBus);
    }

    const dur = Math.max(1, padBuffer.duration);
    const primaryOffset = this.padPhaseCursorSec % dur;
    this.padPhaseCursorSec = (this.padPhaseCursorSec + 11.3) % dur;

    const effectiveSubBlend = octaveShift >= -1 ? keyProfile.subOctaveBlend : 0;
    const headroomScale = 1 / Math.sqrt(1 + effectiveSubBlend * effectiveSubBlend);

    const primarySrc = ctx.createBufferSource();
    primarySrc.buffer = padBuffer;
    primarySrc.loop = true;
    primarySrc.loopStart = 0;
    primarySrc.loopEnd = dur;
    primarySrc.playbackRate.setValueAtTime(Math.pow(2, totalSemitones / 12), now);

    const primaryGain = ctx.createGain();
    primaryGain.gain.setValueAtTime(headroomScale, now);
    primarySrc.connect(primaryGain);
    primaryGain.connect(cleanHp);
    primarySrc.start(now, primaryOffset);

    const sources: AudioBufferSourceNode[] = [primarySrc];

    // Sub-octave sample reinforcement from the exact same C pad model preserves deep root warmth on upper keys (D#..B)
    if (effectiveSubBlend > 0.01) {
      const subSrc = ctx.createBufferSource();
      subSrc.buffer = padBuffer;
      subSrc.loop = true;
      subSrc.loopStart = 0;
      subSrc.loopEnd = dur;
      subSrc.playbackRate.setValueAtTime(Math.pow(2, (totalSemitones - 12) / 12), now);

      const subWarmLp = ctx.createBiquadFilter();
      subWarmLp.type = 'lowpass';
      subWarmLp.frequency.setValueAtTime(255, now);
      subWarmLp.Q.value = 0.65;

      const subGain = ctx.createGain();
      subGain.gain.setValueAtTime(effectiveSubBlend * headroomScale, now);

      subSrc.connect(subWarmLp);
      subWarmLp.connect(subGain);
      subGain.connect(cleanHp);

      const subOffset = (primaryOffset + dur * 0.43) % dur;
      subSrc.start(now, subOffset);
      sources.push(subSrc);
    }

    return {
      noteIndex,
      octaveShift,
      env,
      sources,
    };
  }

  private fadeOutPadDrone(drone: ActivePadDrone, fast: boolean): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const tau = fast ? 0.022 : 0.52;
    const stopAfterSec = fast ? 0.14 : 2.8;

    try {
      drone.env.gain.cancelScheduledValues(now);
      drone.env.gain.setValueAtTime(Math.max(0.0001, drone.env.gain.value), now);
      drone.env.gain.setTargetAtTime(0.0001, now, tau);
    } catch {
      // Safe cleanup
    }

    for (const src of drone.sources) {
      try {
        src.stop(now + stopAfterSec);
      } catch {
        // Safe cleanup
      }
    }

    if (typeof window !== 'undefined') {
      drone.cleanupTimer = window.setTimeout(() => {
        try {
          drone.env.disconnect();
        } catch {
          // Safe disconnect
        }
      }, Math.ceil((stopAfterSec + 0.15) * 1000));
    }
  }


  private findMatchingZones(
    zones: DecodedSampleZone[],
    targetMidi: number,
    velocity127: number
  ): DecodedSampleZone[] {
    if (zones.length === 0) return [];
    const exactMatches = zones.filter(
      (z) =>
        targetMidi >= z.lowKey &&
        targetMidi <= z.highKey &&
        velocity127 >= z.lowVel &&
        velocity127 <= z.highVel
    );
    if (exactMatches.length > 0) {
      return exactMatches;
    }

    // Fallback: match key range first with closest velocity band, or closest rootMidi (preserving stereo L+R pairs)
    const keyMatches = zones.filter((z) => targetMidi >= z.lowKey && targetMidi <= z.highKey);
    const pool = keyMatches.length > 0 ? keyMatches : zones;

    let best = pool[0];
    let minScore =
      Math.abs(targetMidi - best.rootMidi) * 128 +
      (velocity127 < best.lowVel
        ? best.lowVel - velocity127
        : velocity127 > best.highVel
        ? velocity127 - best.highVel
        : 0);

    for (const z of pool) {
      const velDist =
        velocity127 < z.lowVel
          ? z.lowVel - velocity127
          : velocity127 > z.highVel
          ? velocity127 - z.highVel
          : 0;
      const score = Math.abs(targetMidi - z.rootMidi) * 128 + velDist;
      if (score < minScore) {
        minScore = score;
        best = z;
      }
    }

    return pool.filter(
      (z) =>
        z.lowKey === best.lowKey &&
        z.highKey === best.highKey &&
        z.lowVel === best.lowVel &&
        z.highVel === best.highVel &&
        Math.abs(z.rootMidi - best.rootMidi) <= 1
    );
  }

  public noteOn(
    inputMidi: number,
    rawVelocity: number,
    channels: MixerChannel[],
    patchMap: Map<string, SoundPatch>
  ): void {
    const ctx = this.ensureContext();
    if (this.channelBuses.length < 5) return;
    this.syncChannelFaders(channels);

    if (ctx.state !== 'running' && this.activeVoices.length > 0) {
      for (const stale of [...this.activeVoices]) {
        if (!stale.keyDown) {
          this.fadeOutAndRemoveVoice(stale, 0.005);
        }
      }
    }

    const now = ctx.currentTime;

    // Authentic Grand Piano Repeated-Note Mechanics:
    // 1. If a voice on the same MIDI key is still marked keyDown (overlapping trigger), crossfade it smoothly.
    // 2. If voices on the same MIDI key are ringing via Sustain/Sostenuto, let them continue ringing sympathetically
    //    (gently coupling -2.1 dB for hammer-string contact and capping same-key tail stack to 3 voices).
    const sameKeySustained: ActiveMultiVoice[] = [];
    for (const v of [...this.activeVoices]) {
      if (v.inputMidi !== inputMidi || v.releasing) continue;
      if (v.keyDown) {
        if (this.sustainLevel >= 0.22 || v.sostenuto) {
          v.keyDown = false;
          v.sustained = this.sustainLevel >= 0.22;
          sameKeySustained.push(v);
        } else {
          this.fadeOutAndRemoveVoice(v, 0.042);
        }
      } else if (v.sustained || v.sostenuto) {
        sameKeySustained.push(v);
      }
    }

    for (const sv of sameKeySustained) {
      for (const layer of sv.layers) {
        try {
          const curVal = Math.max(0.0001, layer.env.gain.value);
          layer.env.gain.cancelScheduledValues(now);
          layer.env.gain.setValueAtTime(curVal, now);
          layer.env.gain.setTargetAtTime(Math.max(0.0001, curVal * 0.78), now, 0.025);
        } catch {
          // Ignore
        }
      }
    }

    while (sameKeySustained.length >= 3) {
      const oldestSameKey = sameKeySustained.shift();
      if (oldestSameKey) {
        this.fadeOutAndRemoveVoice(oldestSameKey, 0.09);
      }
    }

    // Global 160-voice polyphony ceiling with intelligent musical voice stealing
    if (this.activeVoices.length >= 160) {
      const stealCandidate =
        this.activeVoices.find((v) => !v.keyDown && !v.releasing) || this.activeVoices[0];
      if (stealCandidate) {
        this.fadeOutAndRemoveVoice(stealCandidate, 0.025);
      }
    }

    const vel127 = computeMappedMidiVelocity(
      rawVelocity,
      this.params.velocityCurveAmount,
      this.params.velocityMin,
      this.params.velocityMax
    );
    const normVel = vel127 / 127;
    const isFixedVelocity =
      this.params.velocityCurve === 'fixed' ||
      (this.params.velocityMin === 127 && this.params.velocityMax === 127);
    const softPedalScale = this.softPedal ? 0.78 : 1.0;

    const layers: VoiceLayerNode[] = [];
    const voiceId = ++this.voiceSeq;

    channels.forEach((ch, idx) => {
      if (ch.muted) return;
      const patch = patchMap.get(ch.patchId);
      if (!patch) return;

      if (ch.volume <= 0 && !patch.loopEnabled) return;

      const targetMidi = Math.max(
        0,
        Math.min(127, inputMidi + this.params.transpose + ch.octaveShift * 12)
      );

      const hasCustomZones = Boolean(patch.customZones && patch.customZones.length > 0);
      const isNordHdPatch = !hasCustomZones && patch.format === 'npno';
      const useUnmuffledStudioPath = hasCustomZones || isNordHdPatch;

      const zones = hasCustomZones
        ? patch.customZones!
        : isNordHdPatch
        ? getOrBuildNordHdZones(
            patch.npnoMeta?.modelId || patch.profile,
            patch.npnoMeta?.sizeClass || 'XL',
            ctx
          )
        : this.preCachedBanks.get(patch.profile) ||
          this.preCachedBanks.get('royal-grand') ||
          [];

      const matchedZones = this.findMatchingZones(zones, targetMidi, vel127);
      if (matchedZones.length === 0) return;

      for (const zone of matchedZones) {
        const src = ctx.createBufferSource();
        src.buffer = zone.buffer;

        const scaleCents = zone.scaleTuningCents ?? 100;
        const semitoneDiff = targetMidi - zone.rootMidi;
        const baseCents = semitoneDiff * scaleCents + zone.pitchCorrectionCents;
        const totalCents = baseCents + this.pitchBendSemis * 100;

        // Use exact playbackRate instead of detune so wide 88-key transpositions (> ±1200/3600 cents)
        // NEVER get clamped by browser AudioParam limits, while 0 cents stays exact 1.000000x unity!
        const rate = totalCents === 0 ? 1.0 : Math.pow(2, totalCents / 1200);
        src.playbackRate.setValueAtTime(rate, now);

        if (zone.loopEnabled && zone.loopEndSec > zone.loopStartSec + 0.005) {
          src.loop = true;
          src.loopStart = zone.loopStartSec;
          src.loopEnd = zone.loopEndSec;
        }

        const env = ctx.createGain();
        let lastNode: AudioNode = src;
        let auxSources: AudioScheduledSourceNode[] | undefined;

        if (useUnmuffledStudioPath) {
          // 100% UNALTERED STUDIO PATH (Raw Samples + 32-bit Float Nord HD Engine):
          // ZERO lowpass/highpass filters, ZERO waveshapers, ZERO muffled transient shaving!
          if (zone.pan !== undefined && Math.abs(zone.pan) > 0.005 && 'createStereoPanner' in ctx) {
            const panner = ctx.createStereoPanner();
            panner.pan.setValueAtTime(Math.max(-1, Math.min(1, zone.pan)), now);
            lastNode.connect(panner);
            lastNode = panner;
          }

          const zoneGain = zone.gainLinear ?? 1.0;
          let velAmp = 1.0;

          if (!isFixedVelocity) {
            if (zone.preScaledVelocityDynamic) {
              // Multi-velocity sample files already bake dynamic level per layer; interpolate gently inside layer
              const span = Math.max(1, zone.highVel - zone.lowVel);
              const tLayer = Math.max(0, Math.min(1, (vel127 - zone.lowVel) / span));
              velAmp = 0.78 + 0.22 * tLayer;
            } else {
              // Natural concert-grand dynamic response (hits exact 1.000 unity at vel 127, pure scalar gain)
              velAmp = Math.max(0.018, Math.pow(normVel, 1.55));
            }
          }

          const targetAmp = velAmp * zoneGain * softPedalScale;
          const attackSec = zone.attackSec ?? patch.defaultAttack ?? 0;

          if (attackSec <= 0.001) {
            // Instant sample-0 start: preserves 100% of original hammer/attack transient without fade-in shaving
            env.gain.setValueAtTime(targetAmp, now);
          } else {
            env.gain.setValueAtTime(0.0001, now);
            env.gain.linearRampToValueAtTime(targetAmp, now + attackSec);
          }

          // For looped SF2 zones with authored hold/decay/sustain, honor natural piano string decay
          if (zone.loopEnabled && zone.decaySec !== undefined) {
            const holdEnd = now + Math.max(0, attackSec) + (zone.holdSec ?? 0);
            const sustainAmp = Math.max(
              0.0001,
              targetAmp * (zone.sustainGainRatio ?? 0.0001)
            );
            env.gain.setValueAtTime(targetAmp, holdEnd);
            env.gain.exponentialRampToValueAtTime(sustainAmp, holdEnd + zone.decaySec);
          }
        } else {
          // Legacy built-in synth profiles
          const vcf = ctx.createBiquadFilter();
          vcf.type = 'lowpass';
          const minCutoff = patch.profile === 'velvet-upright' ? 750 : 1200;
          const maxCutoff = patch.profile === 'velvet-upright' ? 5200 : 14500;
          vcf.frequency.setValueAtTime(
            minCutoff + Math.pow(normVel, 1.35) * (maxCutoff - minCutoff),
            now
          );
          vcf.Q.value = 0.6;
          lastNode.connect(vcf);
          lastNode = vcf;

          const targetAmp = Math.max(0.03, Math.pow(normVel, 1.35) * 0.76 * softPedalScale);
          const attackSec = Math.max(0.002, patch.defaultAttack);
          env.gain.setValueAtTime(0.0001, now);
          env.gain.linearRampToValueAtTime(targetAmp, now + attackSec);
        }

        // Optional Nord Gen 2 Sympathetic String Resonance (engaged ONLY when user activates STR RES)
        if (
          this.params.nordStringResonance &&
          (this.sustainPedal || this.activeVoices.length >= 1) &&
          targetMidi >= 24 &&
          targetMidi <= 96
        ) {
          const f0 = midiToFreq(targetMidi);
          const symp2 = f0 * 2.0012;
          const symp3 = f0 * 3.0028;
          if (symp2 < ctx.sampleRate * 0.44) {
            const resGain = ctx.createGain();
            const peakRes = Math.min(0.032, 0.012 + normVel * 0.02);
            resGain.gain.setValueAtTime(0.0001, now);
            resGain.gain.linearRampToValueAtTime(peakRes, now + 0.085);
            resGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);

            const osc2 = ctx.createOscillator();
            osc2.type = 'sine';
            osc2.frequency.setValueAtTime(symp2, now);
            osc2.connect(resGain);
            osc2.start(now);
            osc2.stop(now + 2.45);
            auxSources = [osc2];

            if (symp3 < ctx.sampleRate * 0.44) {
              const osc3 = ctx.createOscillator();
              const g3 = ctx.createGain();
              g3.gain.value = 0.45;
              osc3.type = 'sine';
              osc3.frequency.setValueAtTime(symp3, now);
              osc3.connect(g3);
              g3.connect(resGain);
              osc3.start(now);
              osc3.stop(now + 2.45);
              auxSources.push(osc3);
            }

            resGain.connect(env);
          }
        }

        lastNode.connect(env);
        env.connect(this.channelBuses[idx]);

        const offsetSec = zone.sampleOffsetSec && zone.sampleOffsetSec > 0 ? zone.sampleOffsetSec : 0;
        src.start(now, offsetSec);

        const baseRel = zone.releaseSec ?? patch.defaultRelease;
        const softRelScale = this.params.nordSoftRelease ? 1.55 : 1.0;
        layers.push({
          src,
          env,
          baseCents,
          releaseSec: Math.max(0.04, baseRel * (this.params.release / 0.85) * softRelScale),
          auxSources,
        });
      }
    });

    if (layers.length > 0) {
      const voiceRecord: ActiveMultiVoice = {
        id: voiceId,
        inputMidi,
        layers,
        keyDown: true,
        sustained: false,
        sostenuto: false,
        halfDamped: false,
        releasing: false,
        startedAt: now,
      };

      // Auto-prune unlooped voices when all sample buffers finish decaying naturally
      let endedLayers = 0;
      const totalLayers = layers.length;
      layers.forEach((l) => {
        l.src.onended = () => {
          endedLayers += 1;
          try {
            l.env.disconnect();
          } catch {
            // Safe disconnect
          }
          if (endedLayers >= totalLayers) {
            const idxInPool = this.activeVoices.indexOf(voiceRecord);
            if (idxInPool >= 0) {
              this.activeVoices.splice(idxInPool, 1);
            }
          }
        };
      });

      this.activeVoices.push(voiceRecord);
    }
  }

  public noteOff(inputMidi: number, releaseVelocity = 64): void {
    const heldVoices = this.activeVoices.filter(
      (v) => v.inputMidi === inputMidi && v.keyDown && !v.releasing
    );
    if (heldVoices.length === 0) return;

    // Note-Off Release Velocity: slow key lift (1..35) -> gentle damper contact (~1.38x),
    // fast release (100..127) -> crisp damper return (~0.78x)
    const clampedRelVel = Math.max(1, Math.min(127, releaseVelocity));
    const relVelScale = 1.38 - (clampedRelVel / 127) * 0.6;

    for (const voice of heldVoices) {
      voice.keyDown = false;

      if (voice.sostenuto || this.sustainLevel >= 0.72) {
        voice.sustained = !voice.sostenuto;
        continue;
      }

      if (this.sustainLevel >= 0.22) {
        // Continuous Half-Damper zone (CC64 28..91): partial felt contact lets string sing longer
        voice.sustained = true;
        voice.halfDamped = true;
        const halfFactor = (this.sustainLevel - 0.22) / 0.5; // 0..1
        const halfDecaySec = 1.15 + halfFactor * 3.4;
        this.applyPartialHalfDamper(voice, halfDecaySec);
        continue;
      }

      this.releaseVoice(voice, relVelScale);
    }
  }

  public setSustain(down: boolean): void {
    this.setSustainLevel(down ? 1.0 : 0.0);
  }

  private triggerNordPedalNoise(isDown: boolean, delta: number): void {
    if (!this.ctx || !this.pianoInputBus) return;
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowPerf - this.lastPedalNoiseAtMs < 65) return;
    this.lastPedalNoiseAtMs = nowPerf;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'sine';
    const startHz = isDown ? 92 : 76;
    const endHz = isDown ? 54 : 48;
    osc.frequency.setValueAtTime(startHz, now);
    osc.frequency.exponentialRampToValueAtTime(endHz, now + 0.048);

    const amp = Math.min(0.042, 0.014 + delta * 0.028);
    env.gain.setValueAtTime(amp, now);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    osc.connect(env);
    env.connect(this.pianoInputBus);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public setSustainLevel(normZeroToOne: number): void {
    const clamped = Math.max(0, Math.min(1, normZeroToOne));
    const prevLevel = this.sustainLevel;
    this.sustainLevel = clamped;
    this.sustainPedal = clamped >= 0.22;

    if (this.params.nordPedalNoise && Math.abs(clamped - prevLevel) >= 0.34) {
      this.triggerNordPedalNoise(clamped > prevLevel, Math.abs(clamped - prevLevel));
    }

    if (clamped < 0.22) {
      for (const voice of [...this.activeVoices]) {
        if (voice.sustained && !voice.keyDown && !voice.sostenuto && !voice.releasing) {
          voice.sustained = false;
          voice.halfDamped = false;
          this.releaseVoice(voice, 1.0);
        }
      }
    } else if (clamped < 0.72) {
      const halfFactor = (clamped - 0.22) / 0.5;
      const halfDecaySec = 1.15 + halfFactor * 3.4;
      for (const voice of this.activeVoices) {
        if (voice.sustained && !voice.keyDown && !voice.sostenuto && !voice.releasing) {
          voice.halfDamped = true;
          this.applyPartialHalfDamper(voice, halfDecaySec);
        }
      }
    }
  }

  public setSostenuto(down: boolean): void {
    if (down && !this.sostenutoPedal) {
      this.sostenutoPedal = true;
      for (const voice of this.activeVoices) {
        if (voice.keyDown && !voice.releasing) {
          voice.sostenuto = true;
        }
      }
    } else if (!down && this.sostenutoPedal) {
      this.sostenutoPedal = false;
      for (const voice of [...this.activeVoices]) {
        if (voice.sostenuto) {
          voice.sostenuto = false;
          if (!voice.keyDown && !voice.releasing) {
            if (this.sustainLevel >= 0.22) {
              voice.sustained = true;
            } else {
              this.releaseVoice(voice, 1.0);
            }
          }
        }
      }
    }
  }

  public setSoftPedal(down: boolean): void {
    this.softPedal = down;
  }

  public setExpression(normZeroToOne: number): void {
    this.expressionLevel = Math.max(0, Math.min(1, normZeroToOne));
    if (!this.ctx || !this.expressionGain) return;
    const now = this.ctx.currentTime;
    this.expressionGain.gain.setTargetAtTime(Math.pow(this.expressionLevel, 1.5), now, 0.015);
  }

  public setPitchBend(normalizedMinusOneToOne: number): void {
    this.pitchBendSemis = Math.max(-1, Math.min(1, normalizedMinusOneToOne)) * 2;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const voice of this.activeVoices) {
      if (voice.releasing) continue;
      for (const layer of voice.layers) {
        const nextCents = layer.baseCents + this.pitchBendSemis * 100;
        const nextRate = nextCents === 0 ? 1.0 : Math.pow(2, nextCents / 1200);
        layer.src.playbackRate.setTargetAtTime(nextRate, now, 0.012);
      }
    }
  }

  public getSustainedMidiNotes(): number[] {
    const out = new Set<number>();
    for (const v of this.activeVoices) {
      if (!v.keyDown && (v.sustained || v.sostenuto) && !v.releasing) {
        out.add(v.inputMidi);
      }
    }
    return Array.from(out);
  }

  private applyPartialHalfDamper(voice: ActiveMultiVoice, halfDecaySec: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const { env } of voice.layers) {
      try {
        const cur = Math.max(0.0001, env.gain.value);
        env.gain.cancelScheduledValues(now);
        env.gain.setValueAtTime(cur, now);
        env.gain.setTargetAtTime(0.0001, now, Math.max(0.18, halfDecaySec * 0.35));
      } catch {
        // Safe cleanup
      }
    }
  }

  private releaseVoice(voice: ActiveMultiVoice, relScale = 1.0): void {
    if (voice.releasing) return;
    voice.releasing = true;
    const idx = this.activeVoices.indexOf(voice);
    if (idx >= 0) {
      this.activeVoices.splice(idx, 1);
    }
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    voice.layers.forEach(({ src, env, releaseSec, auxSources }) => {
      const scaledRel = Math.max(0.035, releaseSec * relScale);
      try {
        env.gain.cancelScheduledValues(now);
        env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
        env.gain.exponentialRampToValueAtTime(0.0001, now + scaledRel);
        src.stop(now + scaledRel + 0.04);
      } catch {
        // Safe cleanup
      }
      if (auxSources) {
        for (const aux of auxSources) {
          try {
            aux.stop(now + scaledRel + 0.04);
          } catch {
            // Safe cleanup
          }
        }
      }
    });
  }

  private fadeOutAndRemoveVoice(voice: ActiveMultiVoice, fadeSec: number): void {
    if (voice.releasing) return;
    voice.releasing = true;
    const idx = this.activeVoices.indexOf(voice);
    if (idx >= 0) {
      this.activeVoices.splice(idx, 1);
    }
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    voice.layers.forEach(({ src, env, auxSources }) => {
      try {
        env.gain.cancelScheduledValues(now);
        env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
        env.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
        src.stop(now + fadeSec + 0.01);
      } catch {
        // Safe cleanup
      }
      if (auxSources) {
        for (const aux of auxSources) {
          try {
            aux.stop(now + fadeSec + 0.01);
          } catch {
            // Safe cleanup
          }
        }
      }
    });
  }

  public panic(): void {
    this.sustainPedal = false;
    this.sustainLevel = 0;
    this.sostenutoPedal = false;
    this.softPedal = false;
    this.expressionLevel = 1.0;
    this.pitchBendSemis = 0;
    if (this.expressionGain && this.ctx) {
      this.expressionGain.gain.setValueAtTime(1.0, this.ctx.currentTime);
    }
    if (this.padRetuneTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.padRetuneTimer);
      this.padRetuneTimer = null;
    }
    if (this.activePadDrone) {
      this.fadeOutPadDrone(this.activePadDrone, true);
      this.activePadDrone = null;
    }
    this.params.padEnabled = false;
    for (const v of [...this.activeVoices]) {
      this.fadeOutAndRemoveVoice(v, 0.008);
    }
    this.activeVoices = [];
  }

  public getLatencyMs(): number {
    const bufferLatencyMs = (this.params.bufferSize / this.params.sampleRate) * 1000;
    if (!this.ctx) {
      return Number(bufferLatencyMs.toFixed(1));
    }
    const hwBase = (this.ctx.baseLatency || 0) * 1000;
    const hwOut = (this.ctx.outputLatency || 0) * 1000;
    const total = Math.max(bufferLatencyMs, hwBase + (hwOut > 0 ? hwOut * 0.35 : 1.2));
    return Number(total.toFixed(1));
  }

  public getMasterPeak(): number {
    if (!this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.meterBuffer);
    let peak = 0;
    for (let i = 0; i < this.meterBuffer.length; i++) {
      const a = Math.abs(this.meterBuffer[i]);
      if (a > peak) peak = a;
    }
    return Math.min(100, Math.round(Math.pow(peak, 0.65) * 115));
  }

  public getCompressorReductionDb(): number {
    if (!this.stageComp || !this.params.compressorEnabled || this.params.compressor <= 0) {
      return 0;
    }
    return Number(Math.abs(this.stageComp.reduction || 0).toFixed(1));
  }
}

export const stageSoundEngine = new StageSoundEngine();
