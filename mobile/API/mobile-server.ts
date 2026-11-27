import http, { IncomingMessage, ServerResponse } from "http";
import https from "https";
import { createRequire } from "module";
import path from "path";
import { getUnblockUrl } from "./unblock";

const DEFAULT_PORT = Number(process.env["SP_API_PORT"] || process.env["VITE_SERVER_PORT"] || 1145);
const DEFAULT_HOST = process.env["SP_API_HOST"] || "127.0.0.1";
const DEFAULT_AMLL_DB_SERVER =
  process.env["SP_AMLL_DB_SERVER"] || "https://amlldb.bikonoo.com/ncm-lyrics/%s.ttml";

/** Capacitor iOS 的 origin 是 capacitor://localhost，Android 是 https://localhost */
const ALLOWED_ORIGINS = [
  "capacitor://localhost",
  "https://localhost",
  "http://localhost",
  // 开发预览（mobile dev:web / vite dev）
  "http://localhost:4173",
  "http://localhost:4174",
  "http://127.0.0.1:4173",
  "http://127.0.0.1:4174",
];
const ALLOWED_HEADERS =
  "Content-Type, Authorization, X-Requested-With, Accept, Origin, X-Kraken-Cookie";
const EMBEDDED_API_READY_EVENT = "embedded-api-ready";

type ApiFunction = (params: Record<string, unknown>) => Promise<{ body?: unknown } | unknown>;

const EMBEDDED_API_VENDOR_ROOT = path.join(__dirname, "vendor", "netease-api");
const EMBEDDED_API_MAIN_ENTRY = path.join(EMBEDDED_API_VENDOR_ROOT, "main.js");
const nodeRequire = createRequire(EMBEDDED_API_MAIN_ENTRY);

let generateNeteaseApiConfig: (() => Promise<void>) | null = null;
let neteaseApiConfigPromise: Promise<void> | null = null;

/** 通知前端内嵌 API 已就绪（nodejs-mobile 注入的 cordova-bridge） */
const notifyEmbeddedApiReady = () => {
  try {
    const globalRequire =
      typeof (globalThis as { require?: NodeRequire }).require === "function"
        ? (globalThis as { require: NodeRequire }).require
        : typeof process.mainModule?.require === "function"
          ? process.mainModule.require.bind(process.mainModule)
          : null;
    if (!globalRequire) return;
    const cordova = globalRequire("cordova-bridge") as {
      channel?: { send?: (payload: unknown) => void };
    };
    cordova.channel?.send?.(EMBEDDED_API_READY_EVENT);
  } catch {
    // cordova-bridge 不可用时静默忽略，前端会通过轮询兜底
  }
};

/** 把 getSongUrl 这类 camelCase 接口同时映射到 kebab-case 路径 */
const toPathCase = (value: string) => {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "/")
    .replace(/-/g, "/")
    .toLowerCase();
};

const setCorsHeaders = (request: IncomingMessage, response: ServerResponse) => {
  const origin = request.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Vary", "Origin");
  }
  response.setHeader("Access-Control-Allow-Headers", ALLOWED_HEADERS);
  response.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
};

const getHeaderValue = (value: string | string[] | undefined) => {
  return Array.isArray(value) ? value[0] : value;
};

const getApiErrorStatus = (status?: number) => {
  return typeof status === "number" && status >= 400 && status < 600 ? status : 500;
};

const ensureNeteaseApiConfig = async () => {
  if (!neteaseApiConfigPromise) {
    generateNeteaseApiConfig ||= nodeRequire(
      path.join(EMBEDDED_API_VENDOR_ROOT, "generateConfig.js"),
    ) as () => Promise<void>;
    neteaseApiConfigPromise = Promise.resolve(generateNeteaseApiConfig()).catch(
      (error: unknown) => {
        neteaseApiConfigPromise = null;
        throw error;
      },
    );
  }
  await neteaseApiConfigPromise;
};

const createRouterMap = (neteaseApi: Record<string, unknown>) => {
  const routerMap = new Map<string, ApiFunction>();
  Object.keys(neteaseApi).forEach((key) => {
    const value = neteaseApi[key];
    if (typeof value !== "function") return;
    [key, toPathCase(key)].forEach((routePath) => {
      if (!routerMap.has(routePath)) routerMap.set(routePath, value as ApiFunction);
    });
  });
  return routerMap;
};

const sendJson = (
  request: IncomingMessage,
  response: ServerResponse,
  statusCode: number,
  payload: unknown,
) => {
  setCorsHeaders(request, response);
  response.statusCode = statusCode;
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.end(JSON.stringify(payload));
};

const sendText = (
  request: IncomingMessage,
  response: ServerResponse,
  statusCode: number,
  payload: string,
) => {
  setCorsHeaders(request, response);
  response.statusCode = statusCode;
  response.setHeader("Content-Type", "text/plain; charset=utf-8");
  response.end(payload);
};

const readRequestBody = async (request: IncomingMessage) => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
};

const parseBody = (rawBody: string, contentType: string | undefined) => {
  if (!rawBody) return {};
  const normalizedContentType = (contentType || "").toLowerCase();

  if (normalizedContentType.includes("application/json")) {
    try {
      return JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return {};
    }
  }

  if (normalizedContentType.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(rawBody).entries());
  }

  try {
    return JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return Object.fromEntries(new URLSearchParams(rawBody).entries());
  }
};

/**
 * 合并 cookie：优先使用同源请求头，其次 query/body 里的 cookie。
 * 桌面端把 cookie 放在 query，这里保持兼容。
 */
const mergeCookieInput = (
  query: Record<string, unknown>,
  body: Record<string, unknown>,
  origin: string | undefined,
  cookieHeader: string | undefined,
  customCookieHeader: string | undefined,
) => {
  const { cookie: queryCookie, ...safeQuery } = query;
  const { cookie: bodyCookie, ...safeBody } = body;
  const customCookie = origin && ALLOWED_ORIGINS.includes(origin) ? customCookieHeader : undefined;
  const cookie =
    customCookie ||
    cookieHeader ||
    (typeof queryCookie === "string" ? queryCookie : undefined) ||
    (typeof bodyCookie === "string" ? bodyCookie : undefined);

  return {
    ...safeQuery,
    ...safeBody,
    ...(cookie ? { cookie } : {}),
  };
};

let routerMap: Map<string, ApiFunction> | null = null;

const loadNeteaseApi = (requestPath: string): ApiFunction | null => {
  if (!routerMap) {
    routerMap = createRouterMap(nodeRequire(EMBEDDED_API_MAIN_ENTRY) as Record<string, unknown>);
  }
  return routerMap.get(requestPath) || null;
};

const fetchText = (url: string) =>
  new Promise<string | null>((resolve, reject) => {
    const client = url.startsWith("https://") ? https : http;
    const request = client.get(url, (response) => {
      if ((response.statusCode || 500) !== 200) {
        response.resume();
        resolve(null);
        return;
      }
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
      response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    request.on("error", reject);
  });

const handleNeteaseRoute = async (
  pathname: string,
  query: Record<string, unknown>,
  body: Record<string, unknown>,
  request: IncomingMessage,
  response: ServerResponse,
) => {
  if (pathname === "/api/netease") {
    sendJson(request, response, 200, {
      name: "@neteasecloudmusicapienhanced/api",
      description: "NeteaseCloudMusicApi Enhanced (embedded)",
      url: "https://github.com/NeteaseCloudMusicApiEnhanced/api-enhanced",
    });
    return;
  }

  // TTML 歌词走 AMLL DB，避免依赖桌面端接口
  if (pathname === "/api/netease/lyric/ttml") {
    const id = String(query.id || "");
    if (!id) {
      sendJson(request, response, 400, { error: "id is required" });
      return;
    }
    try {
      const text = await fetchText(DEFAULT_AMLL_DB_SERVER.replace("%s", id));
      if (text === null) {
        sendJson(request, response, 200, null);
        return;
      }
      sendText(request, response, 200, text);
    } catch (error) {
      console.error("[embedded-api] Fetch TTML lyric failed", error);
      sendJson(request, response, 200, null);
    }
    return;
  }

  const requestPath = pathname.replace(/^\/api\/netease\//, "");
  const neteaseApi = loadNeteaseApi(requestPath);
  if (!neteaseApi) {
    sendJson(request, response, 404, { error: "API not found" });
    return;
  }

  try {
    await ensureNeteaseApiConfig();
    const result = await neteaseApi(
      mergeCookieInput(
        query,
        body,
        request.headers.origin,
        request.headers.cookie,
        getHeaderValue(request.headers["x-kraken-cookie"]),
      ),
    );
    const payload =
      typeof result === "object" && result && "body" in result
        ? (result as { body?: unknown }).body
        : result;
    sendJson(request, response, 200, payload);
  } catch (error: unknown) {
    console.error("[embedded-api] Netease API request failed", requestPath, error);
    if (typeof error === "object" && error) {
      const apiError = error as { status?: number; body?: unknown; message?: string };
      sendJson(
        request,
        response,
        getApiErrorStatus(apiError.status),
        apiError.body || { error: apiError.message || "Internal Server Error" },
      );
      return;
    }
    sendJson(request, response, 500, { error: String(error) });
  }
};

const MAX_DOWNLOAD_REDIRECTS = 5;

const isForbiddenDownloadHost = (hostname: string) => {
  return (
    hostname === "localhost" ||
    hostname === "0.0.0.0" ||
    hostname === "::1" ||
    hostname.startsWith("127.") ||
    hostname.startsWith("10.") ||
    hostname.startsWith("192.168.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname)
  );
};

/**
 * Relaie un fichier distant vers l'app.
 * Node récupère l'URL (http ou https), ce qui évite CORS/ATS côté WebView
 * et permet de télécharger les liens http:// dégrisés.
 */
const streamRemoteFile = (
  target: string,
  request: IncomingMessage,
  response: ServerResponse,
  redirectsLeft = MAX_DOWNLOAD_REDIRECTS,
) => {
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    sendJson(request, response, 400, { error: "Invalid URL" });
    return;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    sendJson(request, response, 400, { error: "Only http/https URLs are allowed" });
    return;
  }
  if (isForbiddenDownloadHost(parsed.hostname)) {
    sendJson(request, response, 400, { error: "Forbidden download host" });
    return;
  }

  const client = parsed.protocol === "https:" ? https : http;
  const upstream = client.get(
    target,
    {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
        Accept: "*/*",
      },
    },
    (remote) => {
      const status = remote.statusCode || 502;

      // Redirections
      if (status >= 300 && status < 400 && remote.headers.location) {
        remote.resume();
        if (redirectsLeft <= 0) {
          sendJson(request, response, 502, { error: "Too many redirects" });
          return;
        }
        const nextUrl = new URL(remote.headers.location, target).toString();
        streamRemoteFile(nextUrl, request, response, redirectsLeft - 1);
        return;
      }

      if (status !== 200 && status !== 206) {
        remote.resume();
        sendJson(request, response, 502, { error: `Upstream responded ${status}` });
        return;
      }

      const upstreamType = String(remote.headers["content-type"] || "");
      const isMedia =
        /^(audio|video)\//i.test(upstreamType) ||
        /octet-stream|mpegurl|mp4|mpeg/i.test(upstreamType);
      if (!isMedia) {
        remote.resume();
        sendJson(request, response, 502, {
          error: `Upstream is not an audio file (${upstreamType || "unknown type"})`,
        });
        return;
      }

      setCorsHeaders(request, response);
      response.statusCode = 200;
      response.setHeader("Content-Type", upstreamType);
      if (remote.headers["content-length"]) {
        response.setHeader("Content-Length", remote.headers["content-length"]);
      }
      response.setHeader("Content-Disposition", "attachment");
      remote.pipe(response);
    },
  );

  upstream.on("error", (error) => {
    console.error("[embedded-api] download failed", target, error);
    if (!response.headersSent) {
      sendJson(request, response, 502, { error: "Download failed" });
    } else {
      response.destroy();
    }
  });

  response.on("close", () => {
    if (!response.writableEnded) upstream.destroy();
  });
};

const handleUnblockRoute = async (
  pathname: string,
  query: Record<string, unknown>,
  request: IncomingMessage,
  response: ServerResponse,
) => {
  const server = pathname.replace(/^\/api\/unblock\/?/, "");
  if (!server) {
    sendJson(request, response, 200, {
      name: "Kraken Unblock API",
      description: "Embedded unblock service for mobile",
      list: [
        { name: "Netease", url: "/api/unblock/netease" },
        { name: "Kuwo", url: "/api/unblock/kuwo" },
        { name: "Bodian", url: "/api/unblock/bodian" },
      ],
    });
    return;
  }
  try {
    const result = await getUnblockUrl(
      server,
      Object.fromEntries(
        Object.entries(query).map(([key, value]) => [key, String(value ?? "")]),
      ),
    );
    sendJson(request, response, 200, result);
  } catch (error) {
    console.error("[embedded-api] Unblock request failed", server, error);
    sendJson(request, response, 500, { code: 500, url: null });
  }
};

/**
 * Recommandation via Deezer (gratuit, sans cle, tres occidental).
 *
 * A partir de l'artiste du morceau courant, on recupere ses artistes
 * similaires puis leurs meilleurs titres. Le front-end mappe ensuite
 * chaque titre vers NetEase. Appel cote serveur pour eviter CORS/ATS.
 */

const fetchJsonHttps = (target: string): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const req = https.get(
      target,
      { headers: { "User-Agent": "KrakenPlayer/1.0 (+https://github.com/zodd95x)" } },
      (res) => {
        let data = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          data += chunk;
        });
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on("error", reject);
    req.setTimeout(15000, () => req.destroy(new Error("Deezer timeout")));
  });

const handleRecommendRoute = async (
  pathname: string,
  query: Record<string, unknown>,
  request: IncomingMessage,
  response: ServerResponse,
) => {
  if (pathname !== "/api/recommend/deezer") {
    sendJson(request, response, 404, { error: "API not found" });
    return;
  }
  const artist = String(query.artist ?? "").trim();
  const relatedLimit = Math.min(Math.max(Number(query.related) || 8, 1), 15);
  const perArtist = Math.min(Math.max(Number(query.perArtist) || 4, 1), 10);
  if (!artist) {
    sendJson(request, response, 400, { error: "artist is required", tracks: [] });
    return;
  }
  try {
    const search = (await fetchJsonHttps(
      `https://api.deezer.com/search/artist?q=${encodeURIComponent(artist)}&limit=1`,
    )) as { data?: Array<{ id?: number; name?: string }> };
    const seed = search?.data?.[0];
    if (!seed?.id) {
      sendJson(request, response, 200, { tracks: [] });
      return;
    }
    const related = (await fetchJsonHttps(
      `https://api.deezer.com/artist/${seed.id}/related?limit=${relatedLimit}`,
    )) as { data?: Array<{ id?: number; name?: string }> };
    const artists = (related?.data || []).filter((entry) => entry?.id);
    const lists = await Promise.all(
      artists.map((entry) =>
        fetchJsonHttps(
          `https://api.deezer.com/artist/${entry.id}/top?limit=${perArtist}`,
        ).catch(() => null),
      ),
    );
    const tracks: Array<{ name: string; artist: string }> = [];
    const seen = new Set<string>();
    for (const list of lists) {
      const data =
        (list as { data?: Array<{ title?: string; artist?: { name?: string } }> })?.data || [];
      for (const item of data) {
        const name = String(item?.title || "").trim();
        const artistName = String(item?.artist?.name || "").trim();
        if (!name || !artistName) continue;
        const key = `${name}|${artistName}`.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        tracks.push({ name, artist: artistName });
      }
    }
    sendJson(request, response, 200, { tracks });
  } catch (error) {
    console.error("[embedded-api] Deezer recommend failed", error);
    sendJson(request, response, 502, { tracks: [] });
  }
};

export const startEmbeddedApiServer = async () => {
  const server = http.createServer(async (request, response) => {
    setCorsHeaders(request, response);

    if (!request.url) {
      sendJson(request, response, 400, { error: "Missing request URL" });
      return;
    }

    if (request.method === "OPTIONS") {
      response.statusCode = 204;
      response.end();
      return;
    }

    const url = new URL(request.url, `http://${DEFAULT_HOST}:${DEFAULT_PORT}`);
    const pathname = url.pathname.replace(/\/+$/, "") || "/";
    const query = Object.fromEntries(url.searchParams.entries());
    const rawBody = request.method === "POST" ? await readRequestBody(request) : "";
    const body = parseBody(rawBody, request.headers["content-type"]);

    if (pathname === "/api") {
      sendJson(request, response, 200, {
        name: "Kraken Player API",
        description: "Embedded local API service for Kraken Player mobile",
        list: [
          { name: "NeteaseCloudMusicApi", url: "/api/netease" },
          { name: "UnblockAPI", url: "/api/unblock" },
          { name: "DownloadProxy", url: "/api/download?url=..." },
          { name: "RecommendDeezer", url: "/api/recommend/deezer?artist=..." },
        ],
      });
      return;
    }

    if (pathname === "/api/netease" || pathname.startsWith("/api/netease/")) {
      await handleNeteaseRoute(pathname, query, body, request, response);
      return;
    }

    if (pathname === "/api/unblock" || pathname.startsWith("/api/unblock/")) {
      await handleUnblockRoute(pathname, query, request, response);
      return;
    }

    if (pathname === "/api/recommend" || pathname.startsWith("/api/recommend/")) {
      await handleRecommendRoute(pathname, query, request, response);
      return;
    }

    if (pathname === "/api/download") {
      const target = typeof query.url === "string" ? query.url : "";
      if (!target) {
        sendJson(request, response, 400, { error: "url is required" });
        return;
      }
      streamRemoteFile(target, request, response);
      return;
    }

    sendJson(request, response, 404, { error: "API not found" });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(DEFAULT_PORT, DEFAULT_HOST, () => {
      server.off("error", reject);
      resolve();
    });
  });

  console.log(`[embedded-api] listening on http://${DEFAULT_HOST}:${DEFAULT_PORT}/api`);
  notifyEmbeddedApiReady();
  return server;
};

void startEmbeddedApiServer().catch((error) => {
  console.error("[embedded-api] startEmbeddedApiServer failed", error);
});
