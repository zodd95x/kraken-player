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
// Diversité : pénalité quand l'artiste/l'album est déjà présent dans la sélection (ou l'historique récent)
const ARTIST_REPEAT_PENALTY = 2.5;
const ALBUM_REPEAT_PENALTY = 1.2;
// Exploration : proportion de fois où l'on prend un bon candidat alternatif (anti « filtre bubble »)
const EXPLORE_RATE = 0.2;
const EXPLORE_TOP = 5;

/** Une recommandation avec sa raison (transparence) */
export interface Recommendation {
  song: SongType;
  score: number;
  reason: string;
}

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
  /** Raisons des dernières recommandations (transparence) */
  public lastReasons: string[] = [];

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

  /** Applique les pénalités de diversité à un candidat */
  private adjust(
    song: SongType,
    base: number,
    artistCount: Record<string, number>,
    albumCount: Record<string, number>,
  ): number {
    let adjusted = base;
    for (const name of artistNames(song)) {
      adjusted -= (artistCount[name] || 0) * ARTIST_REPEAT_PENALTY;
    }
    const album = albumName(song);
    if (album) adjusted -= (albumCount[album] || 0) * ALBUM_REPEAT_PENALTY;
    return adjusted;
  }

  /** Explique pourquoi un titre est recommandé (transparence) */
  private reason(song: SongType, profile: Profile, seed: SongType | undefined): string {
    const names = artistNames(song);
    if (profile.likes.has(song.id)) return "Déjà dans tes favoris";
    const topArtist = [...names]
      .filter((name) => (profile.artists[name] || 0) > 0)
      .sort((a, b) => (profile.artists[b] || 0) - (profile.artists[a] || 0))[0];
    if (topArtist) return `Tu écoutes ${topArtist}`;
    if (seed && names.some((name) => artistNames(seed).includes(name))) {
      return `Autre titre de ${names[0]}`;
    }
    return "Dans le style du titre en cours";
  }

  /**
   * Recommande une suite de titres proches du morceau courant, avec diversité
   * et explication.
   * @param seed morceau de référence (dernier joué)
   * @param count nombre de titres souhaités
   */
  public async recommendDetailed(
    seed: SongType | undefined,
    count = 6,
  ): Promise<Recommendation[]> {
    const dataStore = useDataStore();
    const current = dataStore.playList || [];
    const currentIds = new Set(current.map((song) => song.id));
    const history = dataStore.historyList || [];
    const recent = new Set(history.slice(0, RECENT_WINDOW).map((song) => song.id));
    if (seed?.id) recent.add(seed.id);

    const profile = this.buildProfile();

    // Diversité : on part avec les artistes déjà présents dans l'historique récent
    const artistCount: Record<string, number> = {};
    history.slice(0, RECENT_WINDOW).forEach((song) => {
      for (const name of artistNames(song)) artistCount[name] = (artistCount[name] || 0) + 1;
    });
    const albumCount: Record<string, number> = {};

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

    const pool = [...unique.values()]
      .map((song) => ({ song, base: this.score(song, profile, recent) }))
      .filter((entry) => Number.isFinite(entry.base) && entry.base > 0);

    const picked: Recommendation[] = [];
    while (picked.length < count && pool.length) {
      const scored = pool
        .map((entry, index) => ({
          index,
          adjusted: this.adjust(entry.song, entry.base, artistCount, albumCount),
        }))
        .sort((a, b) => b.adjusted - a.adjusted);

      // ε-greedy : de temps en temps on explore un autre bon candidat
      let choice = scored[0];
      if (scored.length > 1 && Math.random() < EXPLORE_RATE) {
        const top = scored.slice(0, Math.min(EXPLORE_TOP, scored.length));
        choice = top[Math.floor(Math.random() * top.length)];
      }
      if (choice.adjusted <= 0 && picked.length > 0) break;

      const chosen = pool.splice(choice.index, 1)[0];
      for (const name of artistNames(chosen.song)) {
        artistCount[name] = (artistCount[name] || 0) + 1;
      }
      const album = albumName(chosen.song);
      if (album) albumCount[album] = (albumCount[album] || 0) + 1;
      picked.push({
        song: chosen.song,
        score: chosen.base,
        reason: this.reason(chosen.song, profile, seed),
      });
    }

    return picked;
  }

  /** Version simplifiée : renvoie uniquement les morceaux */
  public async recommend(seed: SongType | undefined, count = 6): Promise<SongType[]> {
    const detailed = await this.recommendDetailed(seed, count);
    return detailed.map((entry) => entry.song);
  }

  /**
   * Ajoute des recommandations à la fin de la file d'attente.
   * @returns le nombre de titres ajoutés
   */
  public async appendRecommendations(count = 6): Promise<number> {
    const dataStore = useDataStore();
    const seed =
      dataStore.playList[dataStore.playList.length - 1] || dataStore.historyList[0] || undefined;
    const picks = await this.recommendDetailed(seed, count);
    if (!picks.length) return 0;
    dataStore.playList.push(...picks.map((pick) => pick.song));
    this.lastReasons = picks.map((pick) => `${pick.song.name} — ${pick.reason}`);
    try {
      window.logger?.info?.(`[recommender] suite ajoutée:\n${this.lastReasons.join("\n")}`);
    } catch {
      // journalisation optionnelle
    }
    return picks.length;
  }
}

export const recommender = new Recommender();
export const useRecommender = () => recommender;
