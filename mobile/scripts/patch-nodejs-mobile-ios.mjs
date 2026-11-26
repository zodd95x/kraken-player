/**
 * Prépare le plugin `nodejs-mobile-cordova` pour un build iOS via Capacitor (SPM).
 *
 * À exécuter AVANT `cap sync ios` :
 *  1. extrait `NodeMobile.xcframework` (livré zippé) ;
 *  2. retire du plugin.xml l'entrée `header-file` qui pointe vers un dossier
 *     (Capacitor échoue avec EISDIR dessus) ;
 *  3. réécrit les chemins de CDVNodeJS.mm : Capacitor sert les fichiers web
 *     depuis `public/`, et non depuis `www/`.
 *
 * Usage : node scripts/patch-nodejs-mobile-ios.mjs
 */
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentFile = fileURLToPath(import.meta.url);
const mobileDir = path.resolve(path.dirname(currentFile), "..");
const require = createRequire(path.join(mobileDir, "package.json"));

const pluginRoot = realpathSync(
  path.dirname(require.resolve("nodejs-mobile-cordova/package.json")),
);
console.log(`[ios-patch] plugin: ${pluginRoot}`);

/** 1. Extraire le xcframework (fichier .tar.zip = gzip + tar) */
const nodemobileDir = path.join(pluginRoot, "libs", "ios", "nodemobile");
const frameworkDir = path.join(nodemobileDir, "NodeMobile.xcframework");
const frameworkArchive = path.join(nodemobileDir, "NodeMobile.xcframework.tar.zip");

if (!existsSync(frameworkDir)) {
  if (!existsSync(frameworkArchive)) {
    throw new Error(`NodeMobile.xcframework introuvable (ni dossier ni archive) dans ${nodemobileDir}`);
  }
  console.log("[ios-patch] extraction de NodeMobile.xcframework…");
  execFileSync("tar", ["-xzf", frameworkArchive], { cwd: nodemobileDir, stdio: "inherit" });
  if (!existsSync(frameworkDir)) {
    throw new Error("L'extraction de NodeMobile.xcframework a échoué");
  }
} else {
  console.log("[ios-patch] NodeMobile.xcframework déjà extrait");
}

/** 2. Nettoyer plugin.xml */
const pluginXmlPath = path.join(pluginRoot, "plugin.xml");
const pluginXml = readFileSync(pluginXmlPath, "utf8");
const cleanedPluginXml = pluginXml
  .split(/\r?\n/)
  .filter((line) => !line.includes('<header-file src="libs/ios/nodemobile/include"'))
  .join("\n");
if (cleanedPluginXml !== pluginXml) {
  writeFileSync(pluginXmlPath, cleanedPluginXml, "utf8");
  console.log("[ios-patch] plugin.xml: entrée header-file (dossier) retirée");
} else {
  console.log("[ios-patch] plugin.xml: rien à changer");
}

/** 3. Réécrire les chemins www/ -> public/ dans les sources iOS */
const patchFile = (relativePath, replacements) => {
  const filePath = path.join(pluginRoot, relativePath);
  if (!existsSync(filePath)) {
    console.warn(`[ios-patch] fichier absent, ignoré: ${relativePath}`);
    return;
  }
  let source = readFileSync(filePath, "utf8");
  let changed = false;
  for (const [from, to] of replacements) {
    if (source.includes(from)) {
      source = source.split(from).join(to);
      changed = true;
    }
  }
  if (changed) {
    writeFileSync(filePath, source, "utf8");
    console.log(`[ios-patch] chemins mis à jour: ${relativePath}`);
  } else {
    console.log(`[ios-patch] déjà à jour: ${relativePath}`);
  }
};

patchFile("src/ios/CDVNodeJS.mm", [
  ['@"/www/nodejs-project/"', '@"/public/nodejs-project/"'],
  [
    '@"/www/nodejs-mobile-cordova-assets/builtin_modules"',
    '@"/public/nodejs-mobile-cordova-assets/builtin_modules"',
  ],
]);

console.log("[ios-patch] terminé");
