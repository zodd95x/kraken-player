import {
  AUDIO_EVENTS,
  AudioErrorCode,
  BaseAudioPlayer,
  type AudioEventType,
} from "./BaseAudioPlayer";
import type { EngineCapabilities } from "./IPlaybackEngine";
import { isCapacitorNative } from "@/utils/env";
import { useSettingStore } from "@/stores";

/**
 * 基于 HTMLAudioElement 的播放器实现
 *
 * 使用原生 HTML5 Audio 元素进行音频播放，支持大多数常见格式
 * 通过 MediaElementAudioSourceNode 连接到 Web Audio API 音频图谱
 */
export class AudioElementPlayer extends BaseAudioPlayer {
  /** 内部 Audio 元素 */
  private audioElement: HTMLAudioElement;
  /** MediaElementAudioSourceNode 用于连接 Web Audio API */
  private sourceNode: MediaElementAudioSourceNode | null = null;

  /** Seek 锁，用于在 seek 过程中返回稳定的 currentTime */
  private isInternalSeeking = false;
  /** 目标时间缓存，用于在 seek 过程中返回稳定的 currentTime */
  private targetSeekTime = 0;
  /** Seek 锁的加锁时间戳（毫秒）。若 `seeked` 事件丢失，锁超时后自动释放，避免进度永久冻结 */
  private seekLockTimestamp = 0;
  /** Seek 锁的最大持有时长（毫秒） */
  private static readonly SEEK_LOCK_TIMEOUT = 2000;

  /** 引擎能力描述 */
  public override readonly capabilities: EngineCapabilities = isCapacitorNative
    ? {
        // Sortie directe sur mobile : pas de graphe Web Audio (arrière-plan + batterie)
        supportsRate: true,
        supportsSinkId: true,
        supportsEqualizer: false,
        supportsSpectrum: false,
      }
    : {
        supportsRate: true,
        supportsSinkId: true,
        supportsEqualizer: true,
        supportsSpectrum: true,
      };

  constructor() {
    super();
    this.audioElement = new Audio();
    // Sur natif on n'utilise pas le Web Audio (sortie directe) : CORS inutile.
    this.audioElement.crossOrigin = isCapacitorNative ? null : "anonymous";
    this.audioElement.preload = "auto";
    // IMPORTANT (iOS) : un <audio> hors du DOM, ou en `display:none`, peut être
    // mis en pause / dé-priorisé par WebKit en arrière-plan (écran verrouillé).
    // On le garde donc rendu mais hors écran (1px, quasi transparent).
    try {
      if (typeof document !== "undefined" && document.body) {
        const el = this.audioElement;
        el.style.position = "fixed";
        el.style.left = "-9999px";
        el.style.top = "0";
        el.style.width = "1px";
        el.style.height = "1px";
        el.style.opacity = "0.01";
        el.style.pointerEvents = "none";
        el.setAttribute("aria-hidden", "true");
        document.body.appendChild(el);
      }
    } catch {
      // non bloquant
    }
    this.bindInternalEvents();

    this.audioElement.addEventListener("seeked", () => {
      this.isInternalSeeking = false;
    });
    // 若 seek 未能完成（seeked 丢失），以下事件同样释放锁，避免 currentTime 永久冻结
    const releaseSeekLock = () => {
      this.isInternalSeeking = false;
    };
    this.audioElement.addEventListener("error", releaseSeekLock);
    this.audioElement.addEventListener("abort", releaseSeekLock);
    this.audioElement.addEventListener("emptied", releaseSeekLock);
  }

  /**
   * 当音频图谱初始化完成时调用
   * 创建 MediaElementAudioSourceNode 并连接到输入节点
   */
  protected onGraphInitialized(): void {
    if (!this.audioCtx || !this.inputNode) return;

    try {
      if (!this.sourceNode) {
        this.sourceNode = this.audioCtx.createMediaElementSource(this.audioElement);
      } else {
        this.sourceNode.disconnect();
      }

      // 连接: Source -> Input
      this.sourceNode.connect(this.inputNode);
    } catch (error) {
      console.error("[AudioElementPlayer] SourceNode 创建失败", error);
    }
  }

  /** Mode natif : le volume est appliqué directement à l'élément audio */
  protected override applyDirectVolume(value: number): void {
    this.audioElement.volume = Math.max(0, Math.min(1, value));
  }

  /**
   * 加载音频资源
   * @param url 音频地址
   */
  public async load(url: string): Promise<void> {
    this.isInternalSeeking = false;
    this.audioElement.src = url;
    this.audioElement.load();
  }

  /**
   * 执行底层播放
   * @returns 播放 Promise
   */
  protected async doPlay(): Promise<void> {
    return this.audioElement.play();
  }

  /**
   * 执行底层暂停
   */
  protected doPause(): void {
    this.audioElement.pause();
  }

  /**
   * 跳转到指定时间
   * @param time 目标时间（秒）
   */
  public async seek(time: number): Promise<void> {
    this.isInternalSeeking = true;
    this.targetSeekTime = time;
    this.seekLockTimestamp = Date.now();

    this.cancelPendingPause();
    this.doSeek(time);
  }

  /**
   * 停止播放并清理当前音频源
   * 彻底移除 src，防止旧链接后续继续触发 canplay 等事件
   */
  public stop(): void {
    super.stop();
    this.isInternalSeeking = false;
    this.audioElement.removeAttribute("src");
    this.audioElement.load();
  }

  /**
   * 销毁引擎:停止播放并从 DOM 中移除 audio 元素(避免残留/内存泄漏)
   */
  public override destroy(): void {
    try {
      this.audioElement.pause();
      this.audioElement.removeAttribute("src");
      if (this.audioElement.parentNode) {
        this.audioElement.parentNode.removeChild(this.audioElement);
      }
    } catch {
      // 忽略清理异常
    }
    super.destroy();
  }

  /**
   * 执行底层 Seek
   * @param time 目标时间（秒）
   */
  protected doSeek(time: number): void {
    if (Number.isFinite(time)) {
      this.audioElement.currentTime = time;
    }
  }

  /**
   * 设置播放速率
   * @param value 速率值 (0.5 - 2.0)
   */
  public setRate(value: number): void {
    this.audioElement.playbackRate = value;
    this.audioElement.defaultPlaybackRate = value;
  }

  /**
   * 设置音高偏移
   * @param semitones 半音偏移量
   */
  public setPitchShift(semitones: number): void {
    // HTML5 Audio preservesPitch property
    // true (default) = time stretch (pitch constant, speed changes)
    // false = pitch shift (pitch changes with speed)

    // We want to change pitch without changing speed?
    // No, standard Web Audio doesn't support independent pitch shift natively without libraries like SoundTouch.
    // However, if we want to change pitch to match keys:
    // If we use playbackRate to change pitch, speed also changes.
    // If preservesPitch = false, playbackRate changes both pitch and speed (like a vinyl record).

    // If the request is to SHIFT pitch while keeping speed constant: NOT SUPPORTED by HTML5 Audio directly.
    // But if the request is "we have set playbackRate to sync BPM, now we want to correct Pitch":
    // That's complex.

    // For now, let's assume 'preservesPitch' control.
    // If semitones != 0, we might want to disable pitch preservation if we are using rate to shift pitch?
    // Actually, 'preservesPitch' only affects what happens when playbackRate != 1.

    // If we want independent pitch shifting, we can't do it with just AudioElement.
    // But we can implement the interface method to avoid crashes.

    if ("preservesPitch" in this.audioElement) {
      const el = this.audioElement as HTMLAudioElement & { preservesPitch: boolean };
      el.preservesPitch = semitones === 0;
    }
  }

  /**
   * 获取当前播放速率
   * @returns 当前速率值
   */
  public getRate(): number {
    return this.audioElement.playbackRate;
  }

  /**
   * 设置音频输出设备
   * @param deviceId 设备 ID
   */
  protected async doSetSinkId(deviceId: string): Promise<void> {
    if (typeof this.audioElement.setSinkId === "function") {
      await this.audioElement.setSinkId(deviceId);
    }
  }

  /** 获取当前音频源地址 */
  public get src(): string {
    return this.audioElement.src || "";
  }

  /** 获取音频总时长（秒） */
  public get duration(): number {
    return this.audioElement.duration || 0;
  }

  /**
   * 获取当前播放时间（秒）
   * 如果正在 Seek，返回目标时间以避免进度跳回
   */
  public get currentTime(): number {
    if (this.isInternalSeeking) {
      // 安全阀：若 seeked 迟迟不来，超时后释放锁并返回真实时间
      if (Date.now() - this.seekLockTimestamp > AudioElementPlayer.SEEK_LOCK_TIMEOUT) {
        this.isInternalSeeking = false;
      } else {
        return this.targetSeekTime;
      }
    }
    const settingStore = useSettingStore();

    const isPlayback = settingStore.audioLatencyHint === "playback";

    let autoLatency = 0;

    if (isPlayback && this.audioCtx) {
      autoLatency = (this.audioCtx.outputLatency || 0) + (this.audioCtx.baseLatency || 0);
    }
    const manualCompensation = isPlayback ? this.audioDelayCompensation / 1000 : 0;
    // 基础时间 - 自动延迟补偿 + 手动延迟补偿
    return (this.audioElement.currentTime || 0) - autoLatency + manualCompensation;
  }

  /** 获取是否暂停状态 */
  public get paused(): boolean {
    return this.audioElement.paused;
  }

  /**
   * 获取错误码
   * @returns 错误码 (0: 无错误, 1: ABORTED, 2: NETWORK, 3: DECODE, 4: SRC_NOT_SUPPORTED)
   */
  public getErrorCode(): number {
    if (!this.audioElement.error) return 0;
    switch (this.audioElement.error.code) {
      case MediaError.MEDIA_ERR_ABORTED:
        return AudioErrorCode.ABORTED;
      case MediaError.MEDIA_ERR_NETWORK:
        return AudioErrorCode.NETWORK;
      case MediaError.MEDIA_ERR_DECODE:
        return AudioErrorCode.DECODE;
      case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
        return AudioErrorCode.SRC_NOT_SUPPORTED;
      default:
        return 0;
    }
  }

  /**
   * 监听原生 DOM 事件并转发为标准事件
   * 将 HTMLAudioElement 的事件转换为 BaseAudioPlayer 的统一事件格式
   */
  private bindInternalEvents() {
    const events: AudioEventType[] = Object.values(AUDIO_EVENTS);

    events.forEach((eventType) => {
      this.audioElement.addEventListener(eventType, (e) => {
        if (eventType === AUDIO_EVENTS.ERROR) {
          this.dispatch(AUDIO_EVENTS.ERROR, {
            originalEvent: e,
            errorCode: this.getErrorCode(),
          });
        } else {
          this.dispatch(eventType);
        }
      });
    });
  }
}
