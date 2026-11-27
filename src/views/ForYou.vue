<template>
  <div class="for-you">
    <div class="head">
      <div class="head-text">
        <n-h2 class="title">Pour toi</n-h2>
        <n-text depth="3" class="summary">{{ summary }}</n-text>
      </div>
      <div class="head-actions">
        <n-button round size="small" :loading="loading" @click="load(true)">
          <template #icon>
            <SvgIcon name="Refresh" :size="16" />
          </template>
          Rafraîchir
        </n-button>
        <n-button v-if="items.length" type="primary" round size="small" @click="playAll">
          <template #icon>
            <SvgIcon name="Play" :size="16" />
          </template>
          Tout lire
        </n-button>
      </div>
    </div>

    <div v-if="loading && !items.length" class="list">
      <div v-for="i in 8" :key="i" class="row skeleton">
        <n-skeleton height="52px" width="52px" :sharp="false" />
        <div class="info">
          <n-skeleton text width="60%" />
          <n-skeleton text width="40%" />
        </div>
      </div>
    </div>

    <n-empty
      v-else-if="!items.length"
      description="Écoute quelques morceaux pour personnaliser tes recommandations."
      class="empty"
    >
      <template #extra>
        <n-button round type="primary" @click="goDiscover">Découvrir de la musique</n-button>
      </template>
    </n-empty>

    <div v-else class="list">
      <div
        v-for="(item, index) in items"
        :key="item.song.id"
        class="row"
        @click="play(index)"
      >
        <n-image
          :src="item.song.cover"
          fallback-src="/images/song.jpg?asset"
          class="cover"
          preview-disabled
          object-fit="cover"
        />
        <div class="info">
          <div class="name">{{ item.song.name }}</div>
          <div class="meta">{{ artistName(item.song) }}</div>
          <div class="reason">{{ item.reason }}</div>
        </div>
        <div class="actions" @click.stop>
          <n-button circle quaternary size="small" @click="play(index)">
            <template #icon>
              <SvgIcon name="Play" :size="18" />
            </template>
          </n-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { useDataStore, useMusicStore } from "@/stores";
import { usePlayerController } from "@/core/player/PlayerController";
import { recommender, type Recommendation } from "@/core/recommend/Recommender";
import type { SongType } from "@/types/main";
import SvgIcon from "@/components/Global/SvgIcon.vue";

const router = useRouter();
const dataStore = useDataStore();
const musicStore = useMusicStore();
const player = usePlayerController();

const items = ref<Recommendation[]>([]);
const loading = ref(false);

const summary = computed(() => {
  if (!items.value.length) return "Des morceaux choisis d'après tes écoutes.";
  const artists = new Set<string>();
  for (const item of items.value) {
    const value = item.song?.artists;
    if (Array.isArray(value)) value.forEach((artist) => artist?.name && artists.add(artist.name));
    else if (typeof value === "string" && value) artists.add(value);
  }
  return `${items.value.length} morceaux · ${artists.size} artistes`;
});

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

const load = async (refresh = false) => {
  if (loading.value) return;
  if (!refresh && items.value.length) return;
  loading.value = true;
  try {
    items.value = await recommender.recommendDetailed(pickSeed(), 24);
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

const playAll = () => {
  if (items.value.length) play(0);
};

const goDiscover = () => {
  void router.push({ name: "discover" });
};

onMounted(() => {
  void load();
});

// KeepAlive : rafraîchit si la liste est vide au retour
onActivated(() => {
  void load();
});
</script>

<style lang="scss" scoped>
.for-you {
  width: 100%;
  max-width: 100%;
  overflow-x: hidden;
  padding: 8px 0 24px;

  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 16px;
    min-width: 0;

    .head-text {
      min-width: 0;
    }

    .title {
      margin: 0;
      font-size: 24px;
      font-weight: 700;
    }

    .summary {
      display: block;
      margin-top: 4px;
      font-size: 12px;
    }

    .head-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }
  }

  .empty {
    margin-top: 56px;
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    max-width: 100%;
    box-sizing: border-box;
    padding: 8px;
    border-radius: 12px;
    cursor: pointer;
    transition: background-color 0.2s;

    &:active {
      background-color: rgba(var(--primary), 0.1);
    }

    &.skeleton {
      cursor: default;
    }

    .cover {
      width: 52px;
      height: 52px;
      min-width: 52px;
      border-radius: 8px;
      overflow: hidden;

      :deep(img) {
        width: 52px;
        height: 52px;
        object-fit: cover;
      }
    }

    .info {
      flex: 1;
      min-width: 0;

      .name {
        font-size: 14px;
        font-weight: 600;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .meta {
        margin-top: 2px;
        font-size: 12px;
        opacity: 0.7;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .reason {
        margin-top: 3px;
        font-size: 11px;
        opacity: 0.55;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    }

    .actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }
  }
}
</style>