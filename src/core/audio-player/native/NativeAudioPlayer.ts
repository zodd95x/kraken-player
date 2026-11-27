import { AUDIO_EVENTS, BaseAudioPlayer } from "../BaseAudioPlayer";
import type { EngineCapabilities } from "../IPlaybackEngine";

/**
 * Lecteur natif (iOS / AVPlayer) — voir `mobile/ios/App/App/NativePlayerPlugin.swift`.
 *
 * Pourquoi ? Le `<audio>` d'une WKWebView est suspendu par iOS dès que l'écran
 * se verrouille. AVPlayer est le chemin officiel d'Apple pour la lecture en
 * arrière-plan et fournit aussi les commandes de l'écran verrouillé.
 *
 * On n'importe PAS `@capacitor/core` (pour ne pas alourdir le build bureau) :
 * Capacitor injecte `window.Capacitor` dans la WebView, on l'utilise direct.
 */

interface NativeListenerHandle {
  remove: () => Promise<void>;
}

interface NativePlayerStatus {
  currentTime: number;
  duration: number;
  paused: boolean;
  errorCode: number;
}

interface NativePlayerBridge {
  load(options: { url: string }): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(options: { time: number }): Promise<void>;
  setVolume(options: { volume: number }): Promise<void>;
  setRate(options: { rate: number }): Promise<void>;
  stop(): Promise<void>;
  getStatus(): Promise<NativePlayerStatus>;
  updateMetadata(options: Record<string, unknown>): Promise<void>;
  setProgress(options: Record<string, unknown>): Promise<void>;
  addListener(
    event: string,
    cb: (data: unknown) => void,
  ): Promise<NativeListenerHandle> & NativeListenerHandle;
}

interface CapacitorGlobal {
  isPluginAvailable?: (name: string) => boolean;
  Plugins?: Record<string, unknown>;
}

const getCapacitor = (): CapacitorGlobal | undefined =>
  (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;

/**
 * Le lecteur natif AVPlayer ne sait PAS lire les URL `capacitor://...`.
 * Les fichiers téléchargés sont exposés à la WebView via
 * `capacitor://localhost/_capacitor_file_/...` ; AVPlayer a besoin de
 * `file:///...`. On convertit donc ici.
 */
const normalizeNativeUrl = (url: string): string => {
  const marker = "/_capacitor_file_";
  if (url.startsWith("capacitor://") && url.includes(marker)) {
    const path = url.slice(url.indexOf(marker) + marker.length);
    return `file://${path}`;
  }
  return url;
};

/** Récupère le plugin audio natif s'il est disponible. */
export const getNativePlayer = (): NativePlayerBridge | null => {
  const capacitor = getCapacitor();
  const bridge = capacitor?.Plugins?.NativePlayer as NativePlayerBridge | undefined;
  return bridge ?? null;
};

/** Vrai si le lecteur natif (iOS) est disponible dans cette WebView. */
export const hasNativePlayer = (): boolean => {
  const capacitor = getCapacitor();
  if (!capacitor?.isPluginAvailable) return false;
  try {
    return capacitor.isPluginAvailable("NativePlayer") && !!capacitor.Plugins?.NativePlayer;
  } catch {
    return false;
  }
};

/**
 * Moteur de lecture natif (AVPlayer) exposant l'interface IPlaybackEngine.
 */
export class NativeAudioPlayer extends BaseAudioPlayer {
  /** Capacités : pas de Web Audio, donc pas d'EQ ni de spectre. */
  public override readonly capabilities: EngineCapabilities = {
    supportsRate: true,
    supportsSinkId: false,
    supportsEqualizer: false,
    supportsSpectrum: false,
  };

  private bridge: NativePlayerBridge | null = null;
  private handles: NativeListenerHandle[] = [];

  private _src = "";
  private _duration = 0;
  private _currentTime = 0;
  private _paused = true;
  private _errorCode = 0;
  private _rate = 1;

  private isSeeking = false;
  private targetSeekTime = 0;

  constructor() {
    super();
    this.bridge = getNativePlayer();
    this.bindBridgeEvents();
  }

  /** Aucun graphe Web Audio : la sortie est gérée nativement par AVPlayer. */
  protected onGraphInitialized(): void {
    // rien à faire
  }

  /** Le volume est appliqué directement à AVPlayer. */
  protected override applyDirectVolume(value: number): void {
    void this.bridge?.setVolume({ volume: Math.max(0, Math.min(1, value)) });
  }

  public async load(url: string): Promise<void> {
    const target = normalizeNativeUrl(url);
    this._src = target;
    this._currentTime = 0;
    this._duration = 0;
    this._errorCode = 0;
    this.isSeeking = false;
    this.dispatch(AUDIO_EVENTS.LOAD_START);
    await this.bridge?.load({ url: target });
  }

  protected async doPlay(): Promise<void> {
    await this.bridge?.play();
  }

  protected doPause(): void {
    void this.bridge?.pause();
  }

  protected doSeek(time: number): void {
    this.targetSeekTime = time;
    this._currentTime = time;
    this.isSeeking = true;
    void this.bridge?.seek({ time });
  }

  public setRate(value: number): void {
    this._rate = value;
    void this.bridge?.setRate({ rate: value });
  }

  public getRate(): number {
    return this._rate;
  }

  protected async doSetSinkId(_deviceId: string): Promise<void> {
    // Non supporté sur iOS.
  }

  public override destroy(): void {
    this.handles.forEach((handle) => {
      void handle.remove();
    });
    this.handles = [];
    void this.bridge?.stop();
    super.destroy();
  }

  public get src(): string {
    return this._src;
  }

  public get duration(): number {
    return this._duration;
  }

  public get currentTime(): number {
    return this.isSeeking ? this.targetSeekTime : this._currentTime;
  }

  public get paused(): boolean {
    return this._paused;
  }

  public getErrorCode(): number {
    return this._errorCode;
  }

  private bindBridgeEvents(): void {
    const bridge = this.bridge;
    if (!bridge) return;

    const on = (event: string, cb: (data: unknown) => void) => {
      const handle = bridge.addListener(event, cb);
      this.handles.push(handle);
    };

    on("canplay", (data) => {
      const value = Number((data as { duration?: number } | undefined)?.duration ?? 0);
      if (Number.isFinite(value) && value > 0) this._duration = value;
      this.dispatch(AUDIO_EVENTS.CAN_PLAY);
    });

    on("timeupdate", (data) => {
      if (this.isSeeking) return;
      const value = Number((data as { currentTime?: number } | undefined)?.currentTime ?? 0);
      if (Number.isFinite(value)) this._currentTime = value;
      this.dispatch(AUDIO_EVENTS.TIME_UPDATE);
    });

    on("playing", () => {
      this._paused = false;
      this._errorCode = 0;
      this.dispatch(AUDIO_EVENTS.PLAY);
      this.dispatch(AUDIO_EVENTS.PLAYING);
    });

    on("pause", () => {
      this._paused = true;
      this.dispatch(AUDIO_EVENTS.PAUSE);
    });

    on("waiting", () => {
      this.dispatch(AUDIO_EVENTS.WAITING);
    });

    on("seeked", () => {
      this.isSeeking = false;
      this.dispatch(AUDIO_EVENTS.SEEKED);
    });

    on("ended", () => {
      this._paused = true;
      this.dispatch(AUDIO_EVENTS.ENDED);
    });

    on("error", () => {
      this._errorCode = 2;
      this.dispatch(AUDIO_EVENTS.ERROR, {
        originalEvent: new Event("error"),
        errorCode: this._errorCode,
      });
    });
  }
}
