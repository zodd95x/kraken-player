<template>
  <div v-if="loading || items.length" class="for-you-rail">
    <div class="head">
      <n-h3 prefix="bar" class="title">Pour toi</n-h3>
      <n-button text size="small" class="more" @click="goFull">Voir tout</n-button>
    </div>

    <div class="rail">
      <template v-if="loading && !items.length">
        <div v-for="i in 4" :key="i" class="card skeleton">
          <n-skeleton height="124px" width="124px" :sharp="false" />
          <n-skeleton text width="90%" />
          <n-skeleton text width="60%" />
        </div>
      </template>

      <div
        v-for="(item, index) in items"
        :key="item.song.id"
        class="card"
        @click="play(index)"
      >
        <n-image
          :src="item.song.cover"
          fallback-src="/images/song.jpg?asset"
          class="cover"
          preview-disabled
          object-fit="cover"
        />
        <div class="name">{{ item.song.name }}</div>
        <div class="artist">{{ artistName(item.song) }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onActivated, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { useDataStore, useMusicStore } from "@/stores";
import { usePlayerController } from "@/core/player/PlayerController";
import { recommender, type Recommendation } from "@/core/recommend/Recommender";
import type { SongType } from "@/types/main";

const router = useRouter();
const dataStore = useDataStore();
const musicStore = useMusicStore();
const player = usePlayerController();

const items = ref<Recommendation[]>([]);
const loading = ref(false);
let lastLoad = 0;
const STALE_MS = 10 * 60 * 1000;

const artistName = (song: SongType | undefined): string => {
  const value = song?.artists;
  if (Array.isArray(value)) {
    return value.map((artist) => artist?.name).filter(Boolean).join(", ") || "Artiste inconnu";
  }
  return typeof value === "string" && value ? value : "Artiste inconnu";
};

const pickSeed = (): SongType | undefined => {
  const playing = musicStore.playSong;
  if (playing?.id) return playing;
  return dataStore.historyList?.[0];
};

const load = async (force = false) => {
  if (loading.value) return;
  if (!force && items.value.length && Date.now() - lastLoad < STALE_MS) return;
  loading.value = true;
  try {
    items.value = await recommender.recommendDetailed(pickSeed(), 10);
    lastLoad = Date.now();
  } finally {
    loading.value = false;
  }
};

const play = (index: number) => {
  const songs = items.value.map((item) => item.song);
  const target = songs[index];
  if (!target) return;
  void player.updatePlayList(songs, target, 0, { showTip: true, play: true });
};

const goFull = () => {
  void router.push({ name: "for-you" });
};

onMounted(() => {
  void load();
});

onActivated(() => {
  void load();
});
</script>

<style lang="scss" scoped>
.for-you-rail {
  width: 100%;
  max-width: 100%;
  margin-bottom: 28px;

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;

    .title {
      margin: 0;
    }

    .more {
      flex-shrink: 0;
    }
  }

  .rail {
    display: flex;
    gap: 12px;
    overflow-x: auto;
    overflow-y: hidden;
    padding-bottom: 6px;
    scroll-snap-type: x proximity;
    -webkit-overflow-scrolling: touch;

    &::-webkit-scrollbar {
      display: none;
    }
  }

  .card {
    flex: 0 0 auto;
    width: 124px;
    scroll-snap-align: start;
    cursor: pointer;

    &.skeleton {
      cursor: default;
    }

    .cover {
      display: block;
      width: 124px;
      height: 124px;
      border-radius: 10px;
      overflow: hidden;

      :deep(img) {
        width: 124px;
        height: 124px;
        object-fit: cover;
      }
    }

    .name {
      margin-top: 6px;
      font-size: 12px;
      font-weight: 600;
      line-height: 1.25;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }

    .artist {
      margin-top: 2px;
      font-size: 11px;
      opacity: 0.6;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }
}
</style>