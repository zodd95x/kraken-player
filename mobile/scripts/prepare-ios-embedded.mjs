/**
 * Prépare le projet Xcode iOS après `cap sync ios` :
 *  1. copie le bundle Node (`dist/nodejs-project`) dans `ios/App/App/public/`
 *     (dossier `public` déjà référencé par Xcode, donc embarqué tel quel) ;
 *  2. s'assure que les builtin modules du plugin sont bien présents ;
 *  3. copie les en-têtes Node dans le paquet SPM du plugin Cordova ;
 *  4. ajoute le chemin d'en-têtes au Package.swift généré par Capacitor
 *     (les compiler flags qui portaient ce chemin sont ignorés en SPM) ;
 *  5. revérifie les chemins `/public/` de CDVNodeJS.mm dans la copie SPM.
 *
 * À exécuter APRÈS `cap sync ios`.
 * Usage : node scripts/prepare-ios-embedded.mjs
 */
import { cp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentFile = fileURLToPath(import.meta.url);
const mobileDir = path.resolve(path.dirname(currentFile), "..");
const require = createRequire(path.join(mobileDir, "package.json"));

const pluginRoot = await realpath(path.dirname(require.resolve("nodejs-mobile-cordova/package.json")));
const embeddedBundle = path.join(mobileDir, "dist", "nodejs-project");
const iosPublic = path.join(mobileDir, "ios", "App", "App", "public");
const spmPluginDir = path.join(
  mobileDir,
  "ios",
  "capacitor-cordova-ios-plugins",
  "sources",
  "NodejsMobileCordova",
);

if (!existsSync(embeddedBundle)) {
  throw new Error(
    `Bundle Node introuvable: ${embeddedBundle}. Lancez d'abord « pnpm build:node ».`,
  );
}
if (!existsSync(iosPublic)) {
  throw new Error(`Dossier iOS public introuvable: ${iosPublic}. Lancez d'abord « cap sync ios ».`);
}

/** 1. Bundle Node -> public/nodejs-project */
const nodeProjectTarget = path.join(iosPublic, "nodejs-project");
await rm(nodeProjectTarget, { recursive: true, force: true });
await cp(embeddedBundle, nodeProjectTarget, { recursive: true });
console.log(`[ios-prepare] bundle Node copié -> ${nodeProjectTarget}`);

/** 2. Builtin modules du plugin (normalement déjà copiés par Capacitor) */
const assetsSource = path.join(pluginRoot, "install", "nodejs-mobile-cordova-assets");
const assetsTarget = path.join(iosPublic, "nodejs-mobile-cordova-assets");
if (!existsSync(path.join(assetsTarget, "builtin_modules"))) {
  await rm(assetsTarget, { recursive: true, force: true });
  await cp(assetsSource, assetsTarget, { recursive: true });
  console.log(`[ios-prepare] builtin modules copiés -> ${assetsTarget}`);
} else {
  console.log("[ios-prepare] builtin modules déjà présents");
}

/** 3. En-têtes Node -> paquet SPM du plugin */
const includeSource = path.join(pluginRoot, "libs", "ios", "nodemobile", "include");
const includeTarget = path.join(spmPluginDir, "include");
if (!existsSync(spmPluginDir)) {
  throw new Error(`Paquet SPM du plugin introuvable: ${spmPluginDir}`);
}
await rm(includeTarget, { recursive: true, force: true });
await cp(includeSource, includeTarget, { recursive: true });
console.log(`[ios-prepare] en-têtes Node copiés -> ${includeTarget}`);

/** 4. Ajouter le header search path au Package.swift généré */
const packageSwiftPath = path.join(spmPluginDir, "Package.swift");
const packageSwift = await readFile(packageSwiftPath, "utf8");

// SwiftPM impose l'ordre : path -> exclude -> publicHeadersPath -> cSettings.
// On retire d'abord toute ancienne version du patch, puis on réinsère au bon endroit.
const keptLines = packageSwift
  .split(/\r?\n/)
  .filter(
    (line) =>
      !line.includes('exclude: ["include"]') &&
      !line.includes('headerSearchPath("include/node")'),
  );
const patchedLines = [];
let hasExclude = false;
let hasCSettings = false;
for (const line of keptLines) {
  const isPath = /^\s*path:\s*"\."\s*,?\s*$/.test(line);
  const isPublicHeaders = /^\s*publicHeadersPath:\s*"\."\s*,?\s*$/.test(line);
  if (isPath || isPublicHeaders) {
    // Normalise la virgule finale avant d'ajouter l'argument suivant.
    const normalized = line.replace(/\s*$/, "").replace(/,?$/, ",");
    patchedLines.push(normalized);
    if (isPath) {
      patchedLines.push('            exclude: ["include"],');
      hasExclude = true;
    }
    if (isPublicHeaders) {
      patchedLines.push('            cSettings: [.headerSearchPath("include/node")],');
      hasCSettings = true;
    }
  } else {
    patchedLines.push(line);
  }
}
const patchedPackageSwift = patchedLines.join("\n");
if (patchedPackageSwift !== packageSwift) {
  await writeFile(packageSwiftPath, patchedPackageSwift, "utf8");
  console.log("[ios-prepare] Package.swift: exclude + headerSearchPath appliqués");
} else {
  console.log("[ios-prepare] Package.swift: déjà à jour");
}
if (!hasExclude || !hasCSettings) {
  console.warn(
    "[ios-prepare] Package.swift: emplacement inattendu, vérifiez le fichier manuellement",
  );
}

/** 5. Vérifier les chemins /public/ dans la copie SPM de CDVNodeJS.mm */
const copiedNodeJs = path.join(spmPluginDir, "CDVNodeJS.mm");
if (existsSync(copiedNodeJs)) {
  let source = await readFile(copiedNodeJs, "utf8");
  const before = source;
  source = source
    .split('@"/www/nodejs-project/"')
    .join('@"/public/nodejs-project/"')
    .split('@"/www/nodejs-mobile-cordova-assets/builtin_modules"')
    .join('@"/public/nodejs-mobile-cordova-assets/builtin_modules"');
  if (source !== before) {
    await writeFile(copiedNodeJs, source, "utf8");
    console.log("[ios-prepare] CDVNodeJS.mm (SPM): chemins /public/ appliqués");
  }
}

/**
 * 6. Ajouter les imports manquants aux sources du plugin.
 *
 * En Cordova, un prefix header fournissait Foundation.h et les en-têtes C.
 * En SPM il n'y en a pas : NodeJSRunner.hh n'importe rien et NodeJSRunner.mm
 * utilise strlen/calloc sans <string.h>/<stdlib.h>.
 */
const addMissingImports = async (relativePath, imports) => {
  const filePath = path.join(spmPluginDir, relativePath);
  if (!existsSync(filePath)) return;
  let source = await readFile(filePath, "utf8");
  const missing = imports.filter((entry) => !source.includes(entry));
  if (missing.length === 0) return;

  const block = `${missing.join("\n")}\n`;
  if (source.startsWith("/*")) {
    const endOfComment = source.indexOf("*/");
    source =
      endOfComment === -1
        ? `${block}${source}`
        : `${source.slice(0, endOfComment + 2)}\n\n${block}${source.slice(endOfComment + 2)}`;
  } else {
    source = `${block}${source}`;
  }

  await writeFile(filePath, source, "utf8");
  console.log(`[ios-prepare] imports ajoutés: ${relativePath}`);
};

await addMissingImports("NodeJSRunner.hh", ["#import <Foundation/Foundation.h>"]);
await addMissingImports("NodeJSRunner.mm", ["#include <string.h>", "#include <stdlib.h>"]);
await addMissingImports("CDVNodeJS.mm", ["#include <string.h>", "#include <stdlib.h>"]);

/**
 * 7. Enregistrer le plugin audio natif (AVPlayer) auprès de Capacitor.
 *
 * Capacitor ne découvre que les classes listées dans `packageClassList`
 * (généré par `cap sync`). On y ajoute notre classe locale, compilée dans
 * l'app (NativePlayerPlugin.swift), pour que la lecture continue en
 * arrière-plan (écran verrouillé).
 */
const iosCapacitorConfig = path.join(mobileDir, "ios", "App", "App", "capacitor.config.json");
if (existsSync(iosCapacitorConfig)) {
  const rawConfig = await readFile(iosCapacitorConfig, "utf8");
  let config = null;
  try {
    config = JSON.parse(rawConfig);
  } catch {
    config = null;
  }
  if (config && typeof config === "object") {
    const classList = Array.isArray(config.packageClassList) ? config.packageClassList : [];
    if (!classList.includes("NativePlayerPlugin")) {
      classList.push("NativePlayerPlugin");
      config.packageClassList = classList;
      await writeFile(iosCapacitorConfig, `${JSON.stringify(config, null, "\t")}\n`, "utf8");
      console.log("[ios-prepare] NativePlayerPlugin ajouté à packageClassList");
    } else {
      console.log("[ios-prepare] NativePlayerPlugin déjà enregistré");
    }
  }
} else {
  console.warn(`[ios-prepare] capacitor.config.json introuvable: ${iosCapacitorConfig}`);
}

console.log("[ios-prepare] terminé");
