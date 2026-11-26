import { useDataStore } from "@/stores";
import { searchResult, SearchTypes } from "@/api/search";
import { formatSongsList } from "@/utils/format";
import type { SongType } from "@/types/main";

/**
 * Moteur de recommandation local (aucun compte NetEase requis).
 *
 * Principe :
 *  1. On construit un « profil d'écoute » à partir de l'historique de lecture
 *     et des morceaux aimés (poids par artiste et par album, pondérés par la
 *     récence).
 *  2. On note des morceaux candidats issus de l'historique, des likes et de la
 *     file actuelle.
 *  3. Si le pool local ne suffit pas, on élargit via la recherche NetEase
 *     (anonyme) du titre courant : « plus comme ça ».
 *  4. On exclut les titres déjà en file, déjà joués récemment, et les indésirables.
 *
 * Le résultat sert à prolonger automatiquement la file à la fin d'un morceau,
 * au lieu de la boucler linéairement.
 */

const STATE_KEY = "kraken-recommender-v1";
const RECENT_WINDOW = 6; // ne pas reproposer les 6 derniers titres
const MAX_SEARCH_SEEDS = 2;

const artistNames = (song: SongType | undefined): string[] => {
  const value = song?.artists;
  if (Array.isArray(value)) {
    return value.map((item) => item?.name).filter(Boolean) as string[];
  }
  return typeof value === "string" && value ? [value] : [];
};

const albumName = (song: SongType | undefined): string => {
  const value = song?.album;
  if (typeof value === "string") return value;
  return value?.name || "";
};

const identity = (song: SongType | undefined): string =>
  String(song?.id ?? song?.path ?? song?.name ?? "");

interface Profile {
  artists: Record<string, number>;
  albums: Record<string, number>;
  likes: Set<number>;
}

interface PersistedState {
  dislikes: number[];
  skips: Record<string, number>;
}

class Recommender {
  private dislikes = new Set<number>();
  private skips: Record<string, number> = {};

  constructor() {
    this.load();
  }

  private load() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      this.dislikes = new Set(parsed.dislikes || []);
      this.skips = parsed.skips || {};
    } catch {
      // état illisible : on repart de zéro
    }
  }

  private save() {
    try {
      localStorage.setItem(
        STATE_KEY,
        JSON.stringify({ dislikes: [...this.dislikes], skips: this.skips }),
      );
    } catch {
      // quota dépassé : non bloquant
    }
  }

  /** Marque un titre comme « ne plus recommander » */
  public recordDislike(id: number) {
    if (!id) return;
    this.dislikes.add(id);
    this.save();
  }

  /** Enregistre un passage rapide (skip) pour baisser son attractivité */
  public recordSkip(id: number) {
    if (!id) return;
    this.skips[String(id)] = (this.skips[String(id)] || 0) + 1;
    this.save();
  }

  /** Profil dérivé de l'historique de lecture + des likes */
  private buildProfile(): Profile {
    const dataStore = useDataStore();
    const artists: Record<string, number> = {};
    const albums: Record<string, number> = {};
    const likes = new Set<number>();

    (dataStore.historyList || []).forEach((song, index) => {
      // Pondération par récence : le dernier titre compte le plus.
      const weight = Math.exp(-index / 25);
      for (const name of artistNames(song)) {
        artists[name] = (artists[name] || 0) + weight;
      }
      const album = albumName(song);
      if (album) albums[album] = (albums[album] || 0) + weight * 0.6;
    });

    for (const song of dataStore.likeSongsList?.data || []) {
      if (song?.id) likes.add(song.id);
      for (const name of artistNames(song)) {
        artists[name] = (artists[name] || 0) + 0.4;
      }
    }

    return { artists, albums, likes };
  }

  /** Note un candidat (‑Infinity = exclu) */
  private score(song: SongType, profile: Profile, recent: Set<number>): number {
    if (!song?.id) return Number.NEGATIVE_INFINITY;
    if (song.type === "radio") return Number.NEGATIVE_INFINITY;
    if (this.dislikes.has(song.id)) return Number.NEGATIVE_INFINITY;
    if (recent.has(song.id)) return Number.NEGATIVE_INFINITY;
    const skipCount = this.skips[String(song.id)] || 0;
    if (skipCount >= 3) return Number.NEGATIVE_INFINITY;

    let score = 0;
    for (const name of artistNames(song)) {
      score += profile.artists[name] || 0;
    }
    const album = albumName(song);
    if (album) score += (profile.albums[album] || 0) * 0.5;
    if (profile.likes.has(song.id)) score += 1.5;
    score -= skipCount * 0.8;
    return score;
  }

  /** Pool local : historique + likes + file actuelle */
  private candidatePool(current: SongType[]): SongType[] {
    const dataStore = useDataStore();
    const pool = new Map<string, SongType>();
    const add = (song: SongType | undefined) => {
      if (!song?.id) return;
      const key = identity(song);
      if (!pool.has(key)) pool.set(key, song);
    };
    (dataStore.historyList || []).forEach(add);
    (dataStore.likeSongsList?.data || []).forEach(add);
    current.forEach(add);
    return [...pool.values()];
  }

  /** Élargit via la recherche NetEase (anonyme) à partir du titre courant */
  private async expand(seed: SongType | undefined, count: number): Promise<SongType[]> {
    if (!seed) return [];
    const queries = [...artistNames(seed).slice(0, MAX_SEARCH_SEEDS), seed.name].filter(
      Boolean,
    ) as string[];
    const results: SongType[] = [];
    for (const query of queries) {
      try {
        const res = (await searchResult(query, 30, 0, SearchTypes.Single)) as {
          result?: { songs?: unknown[] };
        };
        results.push(...formatSongsList((res?.result?.songs as unknown[]) || []));
      } catch {
        // réseau indisponible : on continue avec le pool local
      }
      if (results.length >= count * 3) break;
    }
    return results;
  }

  /**
   * Recommande une suite de titres proches du morceau courant.
   * @param seed morceau de référence (dernier joué)
   * @param count nombre de titres souhaités
   */
  public async recommend(seed: SongType | undefined, count = 6): Promise<SongType[]> {
    const dataStore = useDataStore();
    const current = dataStore.playList || [];
    const currentIds = new Set(current.map((song) => song.id));
    const recent = new Set(
      (dataStore.historyList || []).slice(0, RECENT_WINDOW).map((song) => song.id),
    );
    if (seed?.id) recent.add(seed.id);

    const profile = this.buildProfile();
    const unique = new Map<string, SongType>();
    const pushCandidate = (song: SongType | undefined) => {
      if (!song?.id || currentIds.has(song.id)) return;
      const key = identity(song);
      if (!unique.has(key)) unique.set(key, song);
    };

    this.candidatePool(current).forEach(pushCandidate);
    if (unique.size < count) {
      const extra = await this.expand(seed, count - unique.size);
      extra.forEach(pushCandidate);
    }

    return [...unique.values()]
      .map((song) => ({ song, score: this.score(song, profile, recent) }))
      .filter((entry) => Number.isFinite(entry.score) && entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, count)
      .map((entry) => entry.song);
  }

  /**
   * Ajoute des recommandations à la fin de la file d'attente.
   * @returns le nombre de titres ajoutés
   */
  public async appendRecommendations(count = 6): Promise<number> {
    const dataStore = useDataStore();
    const seed =
      dataStore.playList[dataStore.playList.length - 1] || dataStore.historyList[0] || undefined;
    const songs = await this.recommend(seed, count);
    if (!songs.length) return 0;
    dataStore.playList.push(...songs);
    return songs.length;
  }
}

export const recommender = new Recommender();
export const useRecommender = () => recommender;
