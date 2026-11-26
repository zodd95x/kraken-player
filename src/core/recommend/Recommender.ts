import { useDataStore } from "@/stores";
import { searchResult, SearchTypes } from "@/api/search";
import { personalized, similarSongs } from "@/api/rec";
import { formatSongsList } from "@/utils/format";
import type { SongType } from "@/types/main";

/**
 * Moteur de recommandation.
 *
 * On s'appuie sur l'API non officielle de NetEase, qui expose l'algo maison :
 *  - `/simi/song`  : morceaux similaires (cross-artiste) — source principale
 *  - `/personalized/newsong` : nouveautés recommandées (anonyme)
 *  - `/cloudsearch` : pour retrouver l'id NetEase d'un titre local
 * et, en complément, sur un profil d'écoute local (historique + likes).
 *
 * Le résultat prolonge la file en fin de lecture, au lieu de la boucler.
 */

const STATE_KEY = "kraken-recommender-v1";
const RECENT_WINDOW = 6;
const SIMI_LIMIT = 30;
// Bonus par source (pour faire remonter les similarités NetEase, même artiste inconnu)
const SIMI_BONUS = 3;
const NEW_BONUS = 0.45;
// Diversité : pénalité de répétition d'artiste/album dans la sélection
const ARTIST_REPEAT_PENALTY = 1.6;
const ALBUM_REPEAT_PENALTY = 0.8;
// Exploration : proportion de fois où l'on prend un bon candidat alternatif
const EXPLORE_RATE = 0.25;
const EXPLORE_TOP = 6;

type Origin = "local" | "similar" | "new";

interface Candidate {
  song: SongType;
  bonus: number;
  origin: Origin;
}

interface Profile {
  artists: Record<string, number>;
  albums: Record<string, number>;
  likes: Set<number>;
}

interface PersistedState {
  dislikes: number[];
  skips: Record<string, number>;
}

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
      // etat illisible : on repart de zero
    }
  }

  private save() {
    try {
      localStorage.setItem(
        STATE_KEY,
        JSON.stringify({ dislikes: [...this.dislikes], skips: this.skips }),
      );
    } catch {
      // quota depasse : non bloquant
    }
  }

  public recordDislike(id: number) {
    if (!id) return;
    this.dislikes.add(id);
    this.save();
  }

  public recordSkip(id: number) {
    if (!id) return;
    this.skips[String(id)] = (this.skips[String(id)] || 0) + 1;
    this.save();
  }

  private buildProfile(): Profile {
    const dataStore = useDataStore();
    const artists: Record<string, number> = {};
    const albums: Record<string, number> = {};
    const likes = new Set<number>();

    (dataStore.historyList || []).forEach((song, index) => {
      const weight = Math.exp(-index / 25);
      for (const name of artistNames(song)) artists[name] = (artists[name] || 0) + weight;
      const album = albumName(song);
      if (album) albums[album] = (albums[album] || 0) + weight * 0.6;
    });

    for (const song of dataStore.likeSongsList?.data || []) {
      if (song?.id) likes.add(song.id);
      for (const name of artistNames(song)) artists[name] = (artists[name] || 0) + 0.4;
    }

    return { artists, albums, likes };
  }

  /** Score de contenu (profil), sans le bonus de source */
  private profileScore(song: SongType, profile: Profile, recent: Set<number>): number {
    if (!song?.id) return Number.NEGATIVE_INFINITY;
    if (song.type === "radio") return Number.NEGATIVE_INFINITY;
    if (this.dislikes.has(song.id)) return Number.NEGATIVE_INFINITY;
    if (recent.has(song.id)) return Number.NEGATIVE_INFINITY;
    const skipCount = this.skips[String(song.id)] || 0;
    if (skipCount >= 3) return Number.NEGATIVE_INFINITY;

    let score = 0;
    for (const name of artistNames(song)) score += profile.artists[name] || 0;
    const album = albumName(song);
    if (album) score += (profile.albums[album] || 0) * 0.5;
    if (profile.likes.has(song.id)) score += 1.5;
    score -= skipCount * 0.8;
    return score;
  }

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

  private reason(
    song: SongType,
    profile: Profile,
    seed: SongType | undefined,
    origin: Origin,
  ): string {
    if (origin === "similar" && seed) return `Proche de « ${seed.name} »`;
    if (origin === "new") return "Nouveauté pour toi";
    const names = artistNames(song);
    if (profile.likes.has(song.id)) return "Déjà dans tes favoris";
    const topArtist = [...names]
      .filter((name) => (profile.artists[name] || 0) > 0)
      .sort((a, b) => (profile.artists[b] || 0) - (profile.artists[a] || 0))[0];
    if (topArtist) return `Tu écoutes ${topArtist}`;
    return "Dans ton style";
  }

  /** Pool local : historique + likes + file actuelle */
  private localPool(): SongType[] {
    const dataStore = useDataStore();
    const pool = new Map<string, SongType>();
    const add = (song: SongType | undefined) => {
      if (!song?.id) return;
      const key = identity(song);
      if (!pool.has(key)) pool.set(key, song);
    };
    (dataStore.historyList || []).forEach(add);
    (dataStore.likeSongsList?.data || []).forEach(add);
    (dataStore.playList || []).forEach(add);
    return [...pool.values()];
  }

  /** Id NetEase d'un morceau (les morceaux locaux n'en ont pas) */
  private neteaseId(song: SongType | undefined): number | undefined {
    if (!song) return undefined;
    if (song.path) return undefined;
    return typeof song.id === "number" && song.id > 0 ? song.id : undefined;
  }

  /** Morceaux similaires via l'algo NetEase */
  private async fetchSimilar(id: number): Promise<SongType[]> {
    try {
      const res = (await similarSongs(id)) as {
        songs?: unknown[];
        result?: { songs?: unknown[] };
      };
      const raw = (res?.songs || res?.result?.songs || []) as unknown[];
      return formatSongsList(raw);
    } catch {
      return [];
    }
  }

  /** Retrouve l'id NetEase d'un titre (pour les morceaux locaux) via la recherche */
  private async resolveIdBySearch(seed: SongType): Promise<number | undefined> {
    const names = artistNames(seed);
    const query = [seed.name, names[0]].filter(Boolean).join(" ");
    if (!query) return undefined;
    try {
      const res = (await searchResult(query, 5, 0, SearchTypes.Single)) as {
        result?: { songs?: Array<{ id?: number }> };
      };
      const first = res?.result?.songs?.[0];
      return typeof first?.id === "number" ? first.id : undefined;
    } catch {
      return undefined;
    }
  }

  /** Nouveautés recommandées (anonyme) */
  private async fetchNewSongs(): Promise<SongType[]> {
    try {
      const res = (await personalized("newsong", 40)) as { result?: unknown[] };
      const raw = (res?.result || []) as Array<{ song?: unknown }>;
      const songs = raw.map((item) => item?.song || item) as unknown[];
      return formatSongsList(songs);
    } catch {
      return [];
    }
  }

  /** Rassemble les candidats de toutes les sources, avec leur bonus */
  private async gatherCandidates(seed: SongType | undefined): Promise<Candidate[]> {
    const dataStore = useDataStore();
    const currentIds = new Set((dataStore.playList || []).map((song) => song.id));
    const map = new Map<string, Candidate>();

    const add = (song: SongType, bonus: number, origin: Origin) => {
      if (!song?.id || currentIds.has(song.id)) return;
      const key = identity(song);
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { song, bonus, origin });
      } else if (bonus > existing.bonus) {
        existing.bonus = bonus;
        existing.origin = origin;
      }
    };

    // 1) Pool local (profil)
    this.localPool().forEach((song, i) => add(song, 0, "local"));

    // 2) Similarités NetEase (cross-artiste)
    let seedId = this.neteaseId(seed);
    if (!seedId && seed) seedId = await this.resolveIdBySearch(seed);
    if (seedId) {
      const similar = await this.fetchSimilar(seedId);
      similar.forEach((song) => add(song, SIMI_BONUS, "similar"));
    }

    // 3) Nouveautés recommandées (filler varié)
    if (map.size < 12) {
      const news = await this.fetchNewSongs();
      news.forEach((song) => add(song, NEW_BONUS, "new"));
    }

    return [...map.values()];
  }

  /**
   * Recommande une suite de titres proches du morceau courant (cross-artiste).
   */
  public async recommendDetailed(seed: SongType | undefined, count = 8): Promise<Recommendation[]> {
    const dataStore = useDataStore();
    const history = dataStore.historyList || [];
    const recent = new Set(history.slice(0, RECENT_WINDOW).map((song) => song.id));
    if (seed?.id) recent.add(seed.id);

    const profile = this.buildProfile();

    const artistCount: Record<string, number> = {};
    history.slice(0, RECENT_WINDOW).forEach((song) => {
      for (const name of artistNames(song)) artistCount[name] = (artistCount[name] || 0) + 1;
    });
    const albumCount: Record<string, number> = {};

    const candidates = await this.gatherCandidates(seed);

    const pool = candidates
      .map((candidate) => {
        const contentScore = this.profileScore(candidate.song, profile, recent);
        if (!Number.isFinite(contentScore)) return null;
        return {
          song: candidate.song,
          origin: candidate.origin,
          base: contentScore + candidate.bonus,
        };
      })
      .filter((entry): entry is { song: SongType; origin: Origin; base: number } => !!entry)
      .filter((entry) => entry.base > 0);

    const picked: Recommendation[] = [];
    while (picked.length < count && pool.length) {
      const scored = pool
        .map((entry, index) => ({
          index,
          adjusted: this.adjust(entry.song, entry.base, artistCount, albumCount),
        }))
        .sort((a, b) => b.adjusted - a.adjusted);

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
        reason: this.reason(chosen.song, profile, seed, chosen.origin),
      });
    }

    return picked;
  }

  /** Version simplifiée : renvoie uniquement les morceaux */
  public async recommend(seed: SongType | undefined, count = 8): Promise<SongType[]> {
    const detailed = await this.recommendDetailed(seed, count);
    return detailed.map((entry) => entry.song);
  }

  /**
   * Ajoute des recommandations à la fin de la file d'attente.
   * @returns le nombre de titres ajoutés
   */
  public async appendRecommendations(count = 8): Promise<number> {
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
