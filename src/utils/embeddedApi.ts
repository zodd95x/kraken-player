import { isCapacitorNative } from "./env";

/**
 * API embarquée (mobile iOS / Android)
 *
 * L'application embarque un serveur Node.js local (voir `mobile/API/mobile-server.ts`)
 * démarré par le plugin `nodejs-mobile-cordova`, qui écoute sur 127.0.0.1:1145.
 * Le front-end démarre ce moteur puis attend qu'il soit prêt.
 */
export const EMBEDDED_API_PORT = 1145;
export const EMBEDDED_API_ORIGIN = `http://127.0.0.1:${EMBEDDED_API_PORT}`;
export const EMBEDDED_API_BASE_URL = `${EMBEDDED_API_ORIGIN}/api/netease`;
export const EMBEDDED_UNBLOCK_BASE_URL = `${EMBEDDED_API_ORIGIN}/api/unblock`;

const EMBEDDED_API_READY_EVENT = "embedded-api-ready";
const DEVICE_READY_TIMEOUT_MS = 15000;
const EMBEDDED_API_READY_TIMEOUT_MS = 45000;
const HEALTH_CHECK_INTERVAL_MS = 30000;
const HEALTH_CHECK_MAX_FAILURES = 2;

let nodeRuntimeStartPromise: Promise<void> | null = null;
let embeddedApiReadyPromise: Promise<void> | null = null;
let nodeRuntimeStarted = false;
let embeddedApiErrorShown = false;
let healthCheckTimer: number | null = null;
let restartInProgress: Promise<void> | null = null;

const delay = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/** 等待 nodejs-mobile 在 WebView 中注入 `window.nodejs` */
const waitForNodeRuntimeBridge = async () => {
  if (!isCapacitorNative) return;
  if (window.nodejs) return;

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      window.clearTimeout(timer);
      document.removeEventListener("deviceready", onDeviceReady);
    };

    const onDeviceReady = () => {
      if (window.nodejs) {
        cleanup();
        resolve();
      }
    };

    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for nodejs-mobile bridge"));
    }, DEVICE_READY_TIMEOUT_MS);

    document.addEventListener("deviceready", onDeviceReady, { once: true });

    const poll = async () => {
      while (!window.nodejs) {
        await delay(100);
        if (window.nodejs) {
          cleanup();
          resolve();
          return;
        }
      }
    };

    void poll();
  });
};

/** 启动内嵌 Node.js 运行时 */
export const startEmbeddedApiRuntime = async () => {
  if (!isCapacitorNative) return;
  if (nodeRuntimeStarted) return;
  if (nodeRuntimeStartPromise) return nodeRuntimeStartPromise;

  nodeRuntimeStartPromise = (async () => {
    await waitForNodeRuntimeBridge();

    await new Promise<void>((resolve, reject) => {
      const nodeRuntime = window.nodejs;
      if (!nodeRuntime) {
        reject(new Error("nodejs-mobile runtime bridge is unavailable"));
        return;
      }

      nodeRuntime.start(
        "main.js",
        (error) => {
          if (error) {
            const message = String(error);
            if (message.toLowerCase().includes("already")) {
              nodeRuntimeStarted = true;
              resolve();
              return;
            }
            reject(new Error(message));
            return;
          }
          nodeRuntimeStarted = true;
          resolve();
        },
        { redirectOutputToLogcat: true },
      );
    });
  })();

  try {
    await nodeRuntimeStartPromise;
  } catch (error) {
    nodeRuntimeStartPromise = null;
    reportEmbeddedApiError(error);
    throw error;
  }
};

const reportEmbeddedApiError = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error("[embedded-api] startup failed:", error);
  if (embeddedApiErrorShown) return;
  embeddedApiErrorShown = true;
  window.$message?.error(`内置 API 启动失败: ${message}`, { duration: 6000 });
};

/** 事件通道：等待 `embedded-api-ready` */
const waitForEmbeddedApiReadyEvent = () =>
  new Promise<void>((resolve) => {
    const nodeRuntime = window.nodejs;
    if (!nodeRuntime) return;

    const timer = window.setTimeout(() => {
      nodeRuntime.channel.setListener(() => {});
      console.warn("[embedded-api] 就绪事件超时，改用轮询兜底");
    }, EMBEDDED_API_READY_TIMEOUT_MS);

    nodeRuntime.channel.setListener((message) => {
      console.info("[embedded-api]", message);
      if (message === EMBEDDED_API_READY_EVENT) {
        window.clearTimeout(timer);
        resolve();
      }
    });
  });

const isEmbeddedApiHealthy = async () => {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 2000);
  try {
    const response = await fetch(`${EMBEDDED_API_ORIGIN}/api`, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
};

const waitForEmbeddedApiPolling = async (shouldStop: () => boolean) => {
  const maxAttempts = Math.ceil(EMBEDDED_API_READY_TIMEOUT_MS / 500);
  for (let i = 0; i < maxAttempts; i++) {
    if (shouldStop()) return;
    if (await isEmbeddedApiHealthy()) return;
    await delay(500);
  }
  throw new Error("Embedded API did not become ready in time");
};

/**
 * 等待内嵌 API 就绪（会先启动 Node 运行时）。
 * 非 Capacitor 原生环境（桌面/网页）直接 resolve。
 */
export const waitForEmbeddedApiReady = async (): Promise<void> => {
  if (!isCapacitorNative) return;
  if (embeddedApiReadyPromise) return embeddedApiReadyPromise;

  embeddedApiReadyPromise = (async () => {
    // Cas particulier : bridge absent mais API déjà lancée (aperçu dev,
    // ou WebView rechargée après un premier démarrage de Node).
    if (!window.nodejs && (await isEmbeddedApiHealthy())) return;

    await waitForNodeRuntimeBridge();
    let ready = false;
    const readyEventPromise = nodeRuntimeStarted
      ? Promise.resolve()
      : waitForEmbeddedApiReadyEvent();
    await startEmbeddedApiRuntime();
    await Promise.race([
      readyEventPromise.then(() => {
        ready = true;
      }),
      waitForEmbeddedApiPolling(() => ready),
    ]);
  })();

  try {
    await embeddedApiReadyPromise;
  } catch (error) {
    embeddedApiReadyPromise = null;
    reportEmbeddedApiError(error);
    throw error;
  }
};

/** 尝试重启 Node 运行时并等待 API 恢复（多次调用会合并） */
export const restartEmbeddedApi = async (): Promise<boolean> => {
  if (!isCapacitorNative) return false;
  if (restartInProgress) {
    try {
      await restartInProgress;
      return true;
    } catch {
      return false;
    }
  }

  restartInProgress = (async () => {
    console.warn("[embedded-api] restarting Node.js runtime...");
    nodeRuntimeStartPromise = null;
    embeddedApiReadyPromise = null;
    nodeRuntimeStarted = false;
    embeddedApiErrorShown = false;
    await waitForEmbeddedApiReady();
  })();

  try {
    await restartInProgress;
    return true;
  } catch (error) {
    console.error("[embedded-api] restart failed:", error);
    return false;
  } finally {
    restartInProgress = null;
  }
};

/** 心跳检查：连续失败后自动恢复 */
export const startHealthCheck = () => {
  if (!isCapacitorNative) return;
  if (healthCheckTimer) return;

  let consecutiveFailures = 0;
  healthCheckTimer = window.setInterval(async () => {
    if (await isEmbeddedApiHealthy()) {
      consecutiveFailures = 0;
      return;
    }
    consecutiveFailures++;
    console.warn(
      `[embedded-api] health check failed (${consecutiveFailures}/${HEALTH_CHECK_MAX_FAILURES})`,
    );
    if (consecutiveFailures >= HEALTH_CHECK_MAX_FAILURES) {
      consecutiveFailures = 0;
      window.$message?.warning("内置 API 服务异常，正在自动恢复...", { duration: 3000 });
      await restartEmbeddedApi();
    }
  }, HEALTH_CHECK_INTERVAL_MS);
};

/** 重置就绪状态（一般不需要手动调用） */
export const resetEmbeddedApiReady = () => {
  embeddedApiReadyPromise = null;
};
