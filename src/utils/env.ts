/** 是否为开发环境 */
export const isDev = import.meta.env.MODE === "development" || import.meta.env.DEV;

/** 系统判断 */
export const userAgent = window.navigator.userAgent;

/** 是否为 Windows 系统 */
export const isWin = userAgent.includes("Windows");
/** 是否为 macOS 系统 */
export const isMac = userAgent.includes("Macintosh");
/** 是否为 Linux 系统 */
export const isLinux = userAgent.includes("Linux");
/**
 * 是否为 Electron 环境
 *
 * 只认真正的 preload 桥接，不能只看 UA：某些内嵌 Chromium 的浏览器
 * （例如 OpenCode 自带浏览器）UA 里也带 "Electron"，但并没有 ipcRenderer。
 */
export const isElectron =
  typeof window !== "undefined" &&
  typeof (window as unknown as { electron?: { ipcRenderer?: unknown } }).electron?.ipcRenderer !==
    "undefined";

/**
 * 是否为 Capacitor 原生环境（iOS / Android 应用）
 *
 * 不直接 import `@capacitor/core`，避免桌面端打包时引入移动端依赖。
 * Capacitor 会在 WebView 中注入 `window.Capacitor`。
 */
const capacitor = (
  window as unknown as {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      getPlatform?: () => string;
    };
  }
)?.Capacitor;

export const isCapacitorNative = !!capacitor?.isNativePlatform?.();
export const capacitorPlatform = capacitor?.getPlatform?.() ?? "web";
export const isCapacitorIOS = isCapacitorNative && capacitorPlatform === "ios";
export const isCapacitorAndroid = isCapacitorNative && capacitorPlatform === "android";

/** 是否为移动端 */
export const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
  userAgent,
);

/** 是否为 DEV 构建 */
export const isDevBuild = import.meta.env.VITE_BUILD_TYPE === "dev";

/**
 * 检查环境是否隔离
 *
 * 必须同时满足：
 * * 安全上下文 (HTTPS/Localhost)
 * * 跨域隔离 (COOP/COEP)
 * * 有 SharedArrayBuffer
 *
 * 一个典型的使用场景是判断 ffmpeg 解码器是否可用
 */
export const checkIsolationSupport = (): boolean => {
  const scope =
    typeof globalThis !== "undefined"
      ? globalThis
      : typeof self !== "undefined"
        ? self
        : typeof window !== "undefined"
          ? window
          : undefined;

  if (!scope) {
    return false;
  }

  const isSecure = !!scope.isSecureContext;
  const isIsolated = !!scope.crossOriginIsolated;
  const hasSharedArrayBuffer = typeof SharedArrayBuffer !== "undefined";

  return isSecure && isIsolated && hasSharedArrayBuffer;
};
