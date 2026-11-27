import { EMBEDDED_API_ORIGIN } from "./embeddedApi";
import { isCapacitorNative } from "./env";
import type { SongType } from "@/types/main";

/**
 * Téléchargements natifs (iOS / Android)
 *
 * Les fichiers sont enregistrés dans le dossier Documents de l'app
 * (visible dans l'app Fichiers sur iOS grâce à Info.plist).
 * Le téléchargement passe par l'API locale `/api/download` : c'est Node qui
 * récupère le fichier distant, ce qui évite les blocages CORS de la WebView
 * et ATS pour les URLs http://.
 */

const DOWNLOAD_DIR = "KrakenPlayer";
const MANIFEST_KEY = "kraken-native-downloads-v1";

/** Événement émis quand la liste des téléchargements change */
export const DOWNLOADS_CHANGED_EVENT = "kraken-downloads-changed";

export type NativeDownloadEntry = {
  id: number;
  name: string;
  artist: string;
  album?: string;
  /** Chemin relatif dans Directory.Documents */
  path: string;
  /** Taille en octets si connue */
  size?: number;
  quality?: string;
  cover?: string;
  /** Durée en millisecondes (comme SongType.duration) */
  duration?: number;
  downloadedAt: number;
};

type CapacitorGlobal = {
  Plugins?: Record<string, unknown>;
  convertFileSrc?: (path: string) => string;
};

const getCapacitor = () =>
  (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;

/**
 * Vérifie que le plugin Filesystem est réellement disponible.
 * En aperçu navigateur (faux Capacitor injecté), `Plugins` est absent.
 */
export const canUseNativeDownloads = (): boolean => {
  if (!isCapacitorNative) return false;
  return !!getCapacitor()?.Plugins;
};

let manifest: Record<string, NativeDownloadEntry> = {};
const downloadedIds = new Set<number>();
let initialized = false;

const saveManifest = () => {
  try {
    localStorage.setItem(MANIFEST_KEY, JSON.stringify(manifest));
  } catch (error) {
    console.warn("[native-downloads] impossible d'enregistrer le manifeste", error);
  }
  try {
    window.dispatchEvent(new CustomEvent(DOWNLOADS_CHANGED_EVENT));
  } catch {
    // ignore
  }
};

const loadManifest = () => {
  manifest = {};
  downloadedIds.clear();
  try {
    const raw = localStorage.getItem(MANIFEST_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, NativeDownloadEntry>;
    for (const [id, entry] of Object.entries(parsed)) {
      if (!entry?.path || !entry?.name) continue;
      manifest[id] = entry;
      downloadedIds.add(Number(id));
    }
  } catch (error) {
    console.warn("[native-downloads] manifeste illisible", error);
  }
};

/**
 * Relit le manifeste persiste et le fusionne avec la memoire.
 * Utile quand la page Telechargements est mise en cache (keep-alive) :
 * un morceau telecharge depuis une autre page doit y apparaitre.
 */
export const reloadNativeDownloadManifest = () => {
  if (!canUseNativeDownloads()) return;
  try {
    const raw = localStorage.getItem(MANIFEST_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, NativeDownloadEntry>;
    for (const [id, entry] of Object.entries(parsed)) {
      if (!entry?.path || !entry?.name) continue;
      if (!manifest[id]) {
        manifest[id] = entry;
        downloadedIds.add(Number(id));
      }
    }
  } catch (error) {
    console.warn("[native-downloads] relecture du manifeste impossible", error);
  }
};

/** À appeler une fois au démarrage de l'app mobile */
export const initNativeDownloads = async () => {
  if (initialized) return;
  if (!canUseNativeDownloads()) return;
  loadManifest();
  initialized = true;

  // Vérifie que les fichiers existent encore (l'utilisateur peut les supprimer
  // depuis l'app Fichiers).
  try {
    const { Filesystem, Directory } = await import("@capacitor/filesystem");
    const result = await Filesystem.readdir({
      path: DOWNLOAD_DIR,
      directory: Directory.Documents,
    });
    const existing = new Set(result.files.map((file) => file.name));
    let changed = false;
    for (const [id, entry] of Object.entries(manifest)) {
      const fileName = entry.path.split("/").pop() || "";
      if (!existing.has(fileName)) {
        delete manifest[id];
        downloadedIds.delete(Number(id));
        changed = true;
      }
    }
    if (changed) saveManifest();
  } catch {
    // Dossier absent : rien de téléchargé pour l'instant.
  }
};

export const isSongDownloaded = (id: number): boolean => downloadedIds.has(id);

export const getDownloadEntry = (id: number): NativeDownloadEntry | undefined =>
  manifest[String(id)];

export const getNativeDownloadedSongs = (): NativeDownloadEntry[] =>
  Object.values(manifest).sort((a, b) => b.downloadedAt - a.downloadedAt);

/** Récupère l'URL lisible par la WebView pour un fichier téléchargé */
export const getDownloadedSongUrl = async (id: number): Promise<string | null> => {
  if (!canUseNativeDownloads()) return null;
  const entry = manifest[String(id)];
  if (!entry) return null;
  try {
    const { Filesystem, Directory } = await import("@capacitor/filesystem");
    const { uri } = await Filesystem.getUri({
      path: entry.path,
      directory: Directory.Documents,
    });
    const convert = getCapacitor()?.convertFileSrc;
    return convert ? convert(uri) : uri;
  } catch (error) {
    console.warn(`[native-downloads] fichier introuvable pour ${id}`, error);
    delete manifest[String(id)];
    downloadedIds.delete(id);
    saveManifest();
    return null;
  }
};

const getArtistName = (song: SongType): string => {
  if (Array.isArray(song.artists)) {
    return song.artists.map((artist) => artist.name).join(" & ");
  }
  return song.artists || "";
};

const getAlbumName = (song: SongType): string => {
  if (typeof song.album === "string") return song.album;
  return song.album?.name || "";
};

const guessExtension = (url: string): string => {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    const match = pathname.match(/\.(mp3|flac|m4a|aac|ogg|opus|wav)$/);
    if (match) return `.${match[1]}`;
  } catch {
    // ignore
  }
  return ".mp3";
};

const sanitizeFileName = (value: string): string => {
  const cleaned = value
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.slice(0, 180) || "track";
};

/**
 * Télécharge un morceau dans le dossier de l'app.
 * @param song métadonnées du morceau
 * @param url URL distante (officielle ou dégrisée)
 * @param quality libellé de qualité éventuel
 */
export const downloadSongToDevice = async (
  song: SongType,
  url: string,
  quality?: string,
  onProgress?: (loaded: number, total: number) => void,
): Promise<NativeDownloadEntry> => {
  if (!canUseNativeDownloads()) {
    throw new Error("Téléchargement natif indisponible sur cette plateforme");
  }
  const { Filesystem, Directory } = await import("@capacitor/filesystem");

  await Filesystem.mkdir({
    path: DOWNLOAD_DIR,
    directory: Directory.Documents,
    recursive: true,
  }).catch(() => {
    // Le dossier existe déjà.
  });

  const artist = getArtistName(song);
  const extension = guessExtension(url);
  const fileName = sanitizeFileName(`${song.id}__${song.name} - ${artist}${extension}`);
  const relativePath = `${DOWNLOAD_DIR}/${fileName}`;
  const proxyUrl = `${EMBEDDED_API_ORIGIN}/api/download?url=${encodeURIComponent(url)}`;

  let progressListener: { remove: () => Promise<void> } | undefined;
  if (onProgress) {
    progressListener = await Filesystem.addListener("progress", (progress) => {
      const loaded = Number(progress.bytes ?? 0);
      const total = Number(progress.contentLength ?? 0);
      onProgress(loaded, total > 0 ? total : 0);
    });
  }

  try {
    await Filesystem.downloadFile({
      url: proxyUrl,
      path: relativePath,
      directory: Directory.Documents,
      progress: !!onProgress,
      // crée les dossiers parents si besoin
      recursive: true,
    });
  } finally {
    await progressListener?.remove().catch(() => {});
  }

  let size: number | undefined;
  try {
    const stat = await Filesystem.stat({
      path: relativePath,
      directory: Directory.Documents,
    });
    size = stat.size;
  } catch (error) {
    console.warn("[native-downloads] fichier introuvable après téléchargement", error);
  }

  // Un fichier minuscule = page d'erreur renvoyée par le proxy, pas de l'audio.
  if (!size || size < 20 * 1024) {
    await Filesystem.deleteFile({
      path: relativePath,
      directory: Directory.Documents,
    }).catch(() => {});
    throw new Error("Le serveur n'a pas renvoyé un fichier audio valide");
  }

  const entry: NativeDownloadEntry = {
    id: song.id,
    name: song.name,
    artist,
    album: getAlbumName(song),
    path: relativePath,
    size,
    quality,
    cover: song.cover,
    duration: song.duration,
    downloadedAt: Date.now(),
  };

  manifest[String(song.id)] = entry;
  downloadedIds.add(song.id);
  saveManifest();
  return entry;
};

/** Supprime un téléchargement (fichier + entrée du manifeste) */
export const removeSongDownload = async (id: number): Promise<boolean> => {
  if (!canUseNativeDownloads()) return false;
  const entry = manifest[String(id)];
  if (!entry) return false;
  try {
    const { Filesystem, Directory } = await import("@capacitor/filesystem");
    await Filesystem.deleteFile({
      path: entry.path,
      directory: Directory.Documents,
    }).catch(() => {});
  } finally {
    delete manifest[String(id)];
    downloadedIds.delete(id);
    saveManifest();
  }
  return true;
};