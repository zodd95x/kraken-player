import axios from "axios";
import getKuwoSongUrl from "./kuwo";
import getBodianSongUrl from "./bodian";
import type { SongMatchInfo, SongUrlResult } from "./types";

/**
 * 直接获取网易云云盘链接
 * 与桌面端 electron/server/unblock 保持同一逻辑
 */
const getNeteaseSongUrl = async (
  id?: string,
  br: string | number = "320",
): Promise<SongUrlResult> => {
  try {
    if (!id) return { code: 404, url: null };
    const result = await axios.get("https://music-api.gdstudio.xyz/api.php", {
      params: { types: "url", id, br },
    });
    const songUrl = result.data?.url;
    console.log("🔗 NeteaseSongUrl URL:", songUrl);
    return { code: 200, url: songUrl ?? null };
  } catch (error) {
    console.error("❌ Get NeteaseSongUrl Error:", error);
    return { code: 404, url: null };
  }
};

/** 构造匹配信息（fallback 用 lastIndexOf 兼容歌名含连字符的情况） */
const buildMatchInfo = (query: Record<string, string>): SongMatchInfo => {
  let songName = query.songName || "";
  let artist = query.artist || "";
  if (!songName && query.keyword) {
    const lastIdx = query.keyword.lastIndexOf("-");
    if (lastIdx > 0) {
      songName = query.keyword.slice(0, lastIdx).trim();
      artist = artist || query.keyword.slice(lastIdx + 1).trim();
    } else {
      songName = query.keyword.trim();
    }
  }
  return { keyword: query.keyword || "", songName, artist };
};

/** 统一入口：server 为 netease / kuwo / bodian */
export const getUnblockUrl = async (
  server: string,
  query: Record<string, string>,
): Promise<SongUrlResult> => {
  if (server === "netease") return getNeteaseSongUrl(query.id, query.br || "320");
  if (server === "kuwo") return getKuwoSongUrl(buildMatchInfo(query));
  if (server === "bodian") return getBodianSongUrl(buildMatchInfo(query));
  return { code: 404, url: null };
};
