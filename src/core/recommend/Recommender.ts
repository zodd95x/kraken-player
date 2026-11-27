import { useDataStore } from "@/stores";
import { searchResult, SearchTypes } from "@/api/search";
import { personalized, similarArtists, similarSongs } from "@/api/rec";
import { artistHotSongs } from "@/api/artist";
import { formatSongsList } from "@/utils/format";
import { EMBEDDED_API_ORIGIN } from "@/utils/embeddedApi";
import { isCapacitorNative } from "@/utils/env";
import type { SongType } from "@/types/main";

/**
 * Moteur de recommandation (sans compte NetEase).
 *
 * Ancienne approche `/simi/song` : renvoyait massivement du contenu chinois
 * meme pour un morceau occidental -> mauvaise experience.
 *
 * Nouvelle approche, beaucoup plus fiable et cross-artiste :
 *  1. on part des artistes du morceau courant (+ de tes artistes les plus ecoutes) ;
 *  2. `/simi/artist` donne les artistes similaires (ex. Bruno Mars -> The Weeknd,
 *     Ed Sheeran, Maroon 5...) ;
 *  3. `/artists?id=` donne leurs meilleurs titres (ids NetEase directement jouables) ;
 *  4. un filtre anti-CJK retire le contenu chinois quand ton profil est occidental ;
 *  5. le scoring local (profil, diversite, exploration, skips) choisit la suite.
 *
 * Le resultat prolonge la file en fin de lecture et alimente la page « Pour toi ».
 */

const STATE_KEY = "kraken-recommender-v1";
const RECENT_WINDOW = 6;
// Bonus par source (pour faire remonter les similarites)
const SIMI_BONUS = 3;
const NEW_BONUS = 0.45;
// Diversite : penalite de repetition d'artiste/album dans la selection
const ARTIST_REPEAT_PENALTY = 1.6;
const ALBUM_REPEAT_PENALTY = 0.8;
// Exploration : proportion de fois ou l'on prend un bon candidat alternatif
const EXPLORE_RATE = 0.25;
const EXPLORE_TOP = 6;
// Graphe d'artistes
const SIMILAR_ARTIST_LIMIT = 8;
const SONGS_PER_ARTIST = 6;
const SIMILAR_TTL = 1000 * 60 * 60 * 6; // cache 6 h
// Detection du chinois (CJK) pour filtrer le contenu non desire
const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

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

const hasCJK = (value: string | undefined): boolean => !!value && CJK_RE.test(value);

/** Un morceau « occidental » = ni le titre ni les artistes ne sont en chinois */
const isWesternSong = (song: SongType | undefined): boolean => {
  if (!song) return false;
  return !hasCJK(song.name) && !artistNames(song).some(hasCJK);
};

class Recommender {
  private dislikes = new Set<number>();
  private skips: Record<string, number> = {};
  /** Cache des artistes similaires (evite de spammer l'API) */
  private similarArtistCache = new Map<number, { at: number; value: Array<{ id: number; name: string }> }>();
  /** Cache des meilleurs titres d'un artiste */
  private artistSongsCache = new Map<number, { at: number; value: SongType[] }>();
  /** Cache de mapping Deezer -> morceau NetEase (par titre + artiste) */
  private searchCache = new Map<string, { at: number; value: SongType | null }>();
  /** Raisons des dernieres recommandations (transparence) */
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
    if (origin === "similar") {
      const seedArtist = artistNames(seed)[0];
      return seedArtist ? `Dans le style de ${seedArtist}` : "Artiste similaire";
    }
    if (origin === "new") return "Nouveaute pour toi";
    const names = artistNames(song);
    if (profile.likes.has(song.id)) return "Deja dans tes favoris";
    const topArtist = [...names]
      .filter((name) => (profile.artists[name] || 0) > 0)
      .sort((a, b) => (profile.artists[b] || 0) - (profile.artists[a] || 0))[0];
    if (topArtist) return `Tu ecoutes ${topArtist}`;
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

  /** Ids NetEase des artistes d'un morceau */
  private artistIds(song: SongType | undefined): number[] {
    if (!song) return [];
    const value = song.artists;
    if (Array.isArray(value)) {
      return value
        .map((artist) => artist?.id)
        .filter((id): id is number => typeof id === "number" && id > 0);
    }
    return [];
  }

  /** Pour un morceau local (sans id d'artiste), retrouve l'artiste via la recherche */
  private async resolveSeedArtistIds(seed: SongType): Promise<number[]> {
    const existing = this.artistIds(seed);
    if (existing.length) return existing;
    const names = artistNames(seed);
    const query = [seed.name, names[0]].filter(Boolean).join(" ");
    if (!query) return [];
    try {
      const res = (await searchResult(query, 5, 0, SearchTypes.Single)) as {
        result?: { songs?: Array<{ ar?: Array<{ id?: number }>; artists?: Array<{ id?: number }> }> };
      };
      const songs = res?.result?.songs || [];
      const ids: number[] = [];
      for (const song of songs) {
        const artists = song?.ar || song?.artists || [];
        for (const artist of artists) {
          if (typeof artist?.id === "number" && artist.id > 0 && !ids.includes(artist.id)) {
            ids.push(artist.id);
          }
        }
        if (ids.length) break;
      }
      return ids;
    } catch {
      return [];
    }
  }

  /** Artistes « ancres » : morceau courant + ton artiste le plus ecoute */
  private async anchorArtists(seed: SongType | undefined): Promise<number[]> {
    const dataStore = useDataStore();
    const ids: number[] = [];
    const push = (list: number[]) => {
      for (const id of list) if (id && !ids.includes(id)) ids.push(id);
    };
    if (seed) push(await this.resolveSeedArtistIds(seed));
    if (ids.length < 2) {
      const profile = this.buildProfile();
      const topName = Object.entries(profile.artists).sort((a, b) => b[1] - a[1])[0]?.[0];
      if (topName) {
        const pool = [...(dataStore.historyList || []), ...(dataStore.likeSongsList?.data || [])];
        const match = pool.find((song) => artistNames(song).includes(topName));
        if (match) push(await this.resolveSeedArtistIds(match));
      }
    }
    return ids.slice(0, 2);
  }

  /** Artistes similaires (graphe NetEase, cache 6 h) */
  private async fetchSimilarArtists(id: number): Promise<Array<{ id: number; name: string }>> {
    const cached = this.similarArtistCache.get(id);
    if (cached && Date.now() - cached.at < SIMILAR_TTL) return cached.value;
    try {
      const res = (await similarArtists(id)) as {
        artists?: Array<{ id?: number; name?: string }>;
      };
      const list = (res?.artists || [])
        .filter((artist) => typeof artist?.id === "number" && !!artist?.name)
        .map((artist) => ({ id: artist.id as number, name: artist.name as string }));
      this.similarArtistCache.set(id, { at: Date.now(), value: list });
      return list;
    } catch {
      return [];
    }
  }

  /** Meilleurs titres d'un artiste (cache 6 h) */
  private async fetchArtistSongs(id: number): Promise<SongType[]> {
    const cached = this.artistSongsCache.get(id);
    if (cached && Date.now() - cached.at < SIMILAR_TTL) return cached.value;
    try {
      const res = (await artistHotSongs(id)) as { hotSongs?: unknown[] };
      const songs = formatSongsList(res?.hotSongs || []);
      this.artistSongsCache.set(id, { at: Date.now(), value: songs });
      return songs;
    } catch {
      return [];
    }
  }

  /** Id NetEase d'un morceau (les morceaux locaux n'en ont pas) */
  private neteaseId(song: SongType | undefined): number | undefined {
    if (!song) return undefined;
    if (song.path) return undefined;
    return typeof song.id === "number" && song.id > 0 ? song.id : undefined;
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

  /** Similarite PAR MORCEAU via NetEase /simi/song (gratuit, sans cle) */
  private async fetchSimilarSongs(id: number): Promise<SongType[]> {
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

  /** Base de l'API embarquee (absolue sur natif, relative en dev) */
  private recommendBase(): string {
    return isCapacitorNative ? EMBEDDED_API_ORIGIN : "";
  }

  /** Artistes similaires Deezer -> meilleurs titres (gratuit, sans cle) */
  private async fetchDeezerSimilar(artist: string): Promise<SongType[]> {
    if (!artist) return [];
    try {
      const url =
        `${this.recommendBase()}/api/recommend/deezer` +
        `?artist=${encodeURIComponent(artist)}&related=8&perArtist=4`;
      const res = await fetch(url);
      if (!res.ok) return [];
      const data = (await res.json()) as { tracks?: Array<{ name: string; artist: string }> };
      const tracks = (data?.tracks || []).filter((entry) => entry?.name && entry?.artist);
      return await this.mapTracks(tracks);
    } catch {
      return [];
    }
  }

  /** Trouve le morceau NetEase jouable correspondant a un titre Deezer */
  private async mapToNetease(name: string, artist: string): Promise<SongType | null> {
    const key = `${name}|${artist}`.toLowerCase();
    const cached = this.searchCache.get(key);
    if (cached && Date.now() - cached.at < SIMILAR_TTL) return cached.value;
    try {
      const res = (await searchResult(`${name} ${artist}`, 3, 0, SearchTypes.Single)) as {
        result?: { songs?: unknown[] };
      };
      const songs = formatSongsList(res?.result?.songs || []);
      const target = name.toLowerCase().trim();
      let best: SongType | null = null;
      for (const song of songs) {
        if (!song?.id) continue;
        const songName = (song.name || "").toLowerCase().trim();
        if (songName === target || songName.includes(target) || target.includes(songName)) {
          best = song;
          break;
        }
      }
      best = best || songs[0] || null;
      this.searchCache.set(key, { at: Date.now(), value: best });
      return best;
    } catch {
      this.searchCache.set(key, { at: Date.now(), value: null });
      return null;
    }
  }

  /** Mappe une liste Deezer vers NetEase (concurrence limitee) */
  private async mapTracks(tracks: Array<{ name: string; artist: string }>): Promise<SongType[]> {
    const queue = tracks.slice(0, 20);
    const results: (SongType | null)[] = new Array(queue.length).fill(null);
    let cursor = 0;
    const workers = Array.from({ length: 4 }, async () => {
      while (cursor < queue.length) {
        const index = cursor++;
        results[index] = await this.mapToNetease(queue[index].name, queue[index].artist);
      }
    });
    await Promise.all(workers);
    return results.filter((song): song is SongType => !!song);
  }

  /** Profil occidental ? (sinon on laisse le contenu chinois si tu en ecoutes) */
  private prefersWestern(seed: SongType | undefined): boolean {
    if (seed) return isWesternSong(seed);
    const dataStore = useDataStore();
    const recent = (dataStore.historyList || []).slice(0, 5);
    if (recent.length) return recent.filter(isWesternSong).length >= recent.length / 2;
    return true;
  }

  /** Nouveautes recommandees (anonyme) */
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

    const western = this.prefersWestern(seed);

    // 1) Pool local (profil)
    this.localPool().forEach((song) => add(song, 0, "local"));

    // 2) Similarite PAR MORCEAU via NetEase /simi/song (gratuit, sans cle, sans expiration)
    let trackBased = 0;
    if (seed) {
      let seedId = this.neteaseId(seed);
      if (!seedId) seedId = await this.resolveIdBySearch(seed);
      if (seedId) {
        const similar = await this.fetchSimilarSongs(seedId);
        similar.forEach((song) => {
          if (western && !isWesternSong(song)) return;
          add(song, SIMI_BONUS + 1, "similar");
          trackBased += 1;
        });
      }
    }

    // 2b) Deezer : artistes similaires -> meilleurs titres (gratuit, occidental)
    if (seed) {
      const seedArtist = artistNames(seed)[0];
      if (seedArtist) {
        const dz = await this.fetchDeezerSimilar(seedArtist);
        dz.forEach((song) => {
          if (western && !isWesternSong(song)) return;
          add(song, SIMI_BONUS, "similar");
        });
      }
    }

    // 3) Complement : graphe d'artistes (diversite cross-artiste)
    if (trackBased < 12) {
      const anchors = await this.anchorArtists(seed);
      if (anchors.length) {
        const similarLists = await Promise.all(anchors.map((id) => this.fetchSimilarArtists(id)));
        const targets = new Map<number, string>();
        similarLists.flat().forEach((artist) => {
          if (!artist?.id || anchors.includes(artist.id)) return;
          if (!targets.has(artist.id)) targets.set(artist.id, artist.name);
        });
        const pickedArtists = [...targets.keys()].slice(0, SIMILAR_ARTIST_LIMIT);
        const songsPerArtist = await Promise.all(
          pickedArtists.map((id) => this.fetchArtistSongs(id)),
        );
        songsPerArtist.forEach((songs) => {
          songs.slice(0, SONGS_PER_ARTIST).forEach((song) => {
            if (western && !isWesternSong(song)) return;
            add(song, SIMI_BONUS, "similar");
          });
        });
      }
    }

    // 4) Nouveautes recommandees (filler varie, filtre si profil occidental)
    if (map.size < 12) {
      const news = await this.fetchNewSongs();
      news.forEach((song) => {
        if (western && !isWesternSong(song)) return;
        add(song, NEW_BONUS, "new");
      });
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

  /** Version simplifiee : renvoie uniquement les morceaux */
  public async recommend(seed: SongType | undefined, count = 8): Promise<SongType[]> {
    const detailed = await this.recommendDetailed(seed, count);
    return detailed.map((entry) => entry.song);
  }

  /**
   * Ajoute des recommandations a la fin de la file d'attente.
   * @returns le nombre de titres ajoutes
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
      window.logger?.info?.(`[recommender] suite ajoutee:\n${this.lastReasons.join("\n")}`);
    } catch {
      // journalisation optionnelle
    }
    return picks.length;
  }
}

export const recommender = new Recommender();
export const useRecommender = () => recommender;