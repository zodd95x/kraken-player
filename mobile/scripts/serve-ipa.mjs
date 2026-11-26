/**
 * Petit serveur HTTP pour transférer l'IPA vers l'iPhone (même Wi-Fi).
 *
 * Usage :
 *   node mobile/scripts/serve-ipa.mjs "C:\Users\...\Downloads\KrakenPlayer-ios"
 *   # puis ouvrir http://<IP-du-PC>:8088/KrakenPlayer-unsigned.ipa sur l'iPhone
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";

const rootDir = path.resolve(process.argv[2] || process.cwd());
const port = Number(process.env.PORT || 8088);

const server = createServer((req, res) => {
  const rawPath = decodeURIComponent((req.url || "/").split("?")[0]);
  const relativePath = rawPath.replace(/^\/+/, "");
  const filePath = path.resolve(rootDir, relativePath);

  if (!filePath.startsWith(rootDir) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Fichier introuvable");
    return;
  }

  const stat = statSync(filePath);
  res.writeHead(200, {
    "Content-Type": "application/octet-stream",
    "Content-Length": stat.size,
    "Content-Disposition": `attachment; filename="${path.basename(filePath)}"`,
  });
  createReadStream(filePath).pipe(res);
});

server.listen(port, "0.0.0.0", () => {
  console.log(`[ipa-server] ${rootDir}`);
  console.log(`[ipa-server] http://0.0.0.0:${port}/${path.basename(rootDir)}/`);
});