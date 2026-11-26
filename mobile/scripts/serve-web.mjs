/**
 * Serveur de développement pour l'UI mobile.
 *
 * Sert `mobile/dist/web` et relaie `/api/*` vers l'API embarquée
 * (127.0.0.1:1145). Utile pour tester l'interface dans un navigateur
 * avant de passer par Capacitor/Xcode.
 *
 * Usage : pnpm --filter kraken-player-mobile dev:web
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentFile = fileURLToPath(import.meta.url);
const rootDir = path.resolve(path.dirname(currentFile), "..");
const webDir = path.join(rootDir, "dist", "web");
const port = Number(process.env["WEB_PORT"] || 4173);
const apiHost = process.env["SP_API_HOST"] || "127.0.0.1";
const apiPort = Number(process.env["SP_API_PORT"] || 1145);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".ttml": "application/xml",
};

const server = createServer((req, res) => {
  if (!req.url) {
    res.writeHead(400);
    res.end("Bad Request");
    return;
  }

  // Proxy API vers le serveur Node embarqué
  if (req.url.startsWith("/api")) {
    const proxyReq = httpRequest(
      {
        host: apiHost,
        port: apiPort,
        path: req.url,
        method: req.method,
        headers: { ...req.headers, host: `${apiHost}:${apiPort}` },
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on("error", (error) => {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: String(error) }));
    });
    req.pipe(proxyReq);
    return;
  }

  // Fichiers statiques
  const url = new URL(req.url, `http://localhost:${port}`);
  const decodedPath = decodeURIComponent(url.pathname);
  let filePath = path.join(webDir, decodedPath === "/" ? "index.html" : decodedPath);

  // Empêche les remontées de répertoire
  if (!filePath.startsWith(webDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
    filePath = path.join(webDir, "index.html");
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  });
  createReadStream(filePath).pipe(res);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`[mobile-web] http://127.0.0.1:${port}`);
  console.log(`[mobile-web] API proxy -> http://${apiHost}:${apiPort}`);
});
