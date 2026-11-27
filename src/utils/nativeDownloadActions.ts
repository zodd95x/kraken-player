import type { SongType } from "@/types/main";
import { useSongManager } from "@/core/player/SongManager";
import {
  canUseNativeDownloads,
  downloadSongToDevice,
  initNativeDownloads,
  isSongDownloaded,
  removeSongDownload,
  type NativeDownloadEntry,
} from "./nativeDownloads";

/**
 * Actions de téléchargement « sur le téléphone » (iOS / Android).
 *
 * Point d'entrée unique utilisé par le menu des morceaux, le lecteur plein
 * écran et l'ancien flux de téléchargement (qui, hors Electron, ne faisait
 * rien). On résout une URL lisible puis on écrit le fichier dans Documents.
 */

/** Indique si le morceau est déjà téléchargé sur l'appareil */
export const isSongDownloadedOnDevice = (id: number): boolean => isSongDownloaded(id);

/**
 * Télécharge un morceau sur l'appareil.
 * @returns l'entrée créée, ou null en cas d'échec
 */
export const downloadSongOnDevice = async (
  song: SongType,
): Promise<NativeDownloadEntry | null> => {
  if (!song?.id) {
    window.$message.warning("Veuillez sélectionner un morceau valide");
    return null;
  }
  if (!canUseNativeDownloads()) {
    window.$message.warning("Téléchargement natif indisponible");
    return null;
  }

  await initNativeDownloads();
  const songManager = useSongManager();
  const loading = window.$message.loading(`Téléchargement de ${song.name}...`, { duration: 0 });

  try {
    const resolved = await songManager.getDownloadUrl(song);
    if (!resolved.url) {
      console.warn("[native-downloads] aucune URL pour", song.name, song.id);
      window.$message.error(
        `Aucune source audio pour « ${song.name} ». Active un serveur de déblocage dans les réglages.`,
      );
      return null;
    }
    console.info("[native-downloads] URL résolue", resolved.url);
    const entry = await downloadSongToDevice(song, resolved.url, resolved.quality);
    window.$message.success(`${song.name} téléchargé`);
    return entry;
  } catch (error) {
    console.error("[native-downloads] échec du téléchargement", error);
    const message = error instanceof Error ? error.message : String(error);
    window.$message.error(`Échec du téléchargement : ${message}`);
    return null;
  } finally {
    loading.destroy();
  }
};

/** Supprime un morceau téléchargé sur l'appareil */
export const removeSongOnDevice = async (song: SongType): Promise<boolean> => {
  if (!canUseNativeDownloads()) return false;
  await initNativeDownloads();
  const removed = await removeSongDownload(song.id);
  if (removed) {
    window.$message.success("Téléchargement supprimé");
  } else {
    window.$message.warning("Aucun téléchargement à supprimer");
  }
  return removed;
};

/** Demande confirmation puis supprime le téléchargement */
export const confirmRemoveSongOnDevice = (song: SongType): void => {
  window.$dialog.warning({
    title: "Supprimer le téléchargement",
    content: `Supprimer « ${song.name} » du téléphone ?`,
    positiveText: "Supprimer",
    negativeText: "Annuler",
    onPositiveClick: async () => {
      await removeSongOnDevice(song);
    },
  });
};
