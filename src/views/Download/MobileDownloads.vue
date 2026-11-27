<template>
  <div class="mobile-downloads">
    <div class="head">
      <div class="head-text">
        <n-h2 class="title">{{ t("nav.downloads") }}</n-h2>
        <n-text depth="3" class="summary">{{ summary }}</n-text>
      </div>
      <n-button v-if="entries.length" type="primary" round size="small" @click="playAll">
        <template #icon>
          <SvgIcon name="Play" :size="16" />
        </template>
        Tout lire
      </n-button>
    </div>

    <n-empty
      v-if="!isNative"
      description="Les téléchargements sont disponibles dans l'app iPhone."
      class="empty"
    />

    <n-empty v-else-if="entries.length === 0" description="Aucun morceau téléchargé." class="empty">
      <template #extra>
        <n-button round type="primary" @click="goDiscover">Découvrir de la musique</n-button>
      </template>
    </n-empty>

    <div v-else class="list">
      <div
        v-for="entry in entries"
        :key="entry.id"
        class="row"
        :class="{ playing: isCurrent(entry) }"
        @click="playEntry(entry)"
      >
        <n-image
          :src="entry.cover || '/images/song.jpg?asset'"
          fallback-src="/images/song.jpg?asset"
          class="cover"
          preview-disabled
          object-fit="cover"
        />
        <div class="info">
          <div class="name">{{ entry.name }}</div>
          <div class="meta">
            {{ entry.artist }}<span v-if="entry.album"> · {{ entry.album }}</span>
          </div>
          <div class="sub">
            <n-tag size="tiny" round :bordered="false" type="primary">
              {{ entry.quality || "HQ" }}
            </n-tag>
            <span>{{ formatBytes(entry.size) }}</span>
            <span v-if="entry.duration"> · {{ formatDuration(entry.duration) }}</span>
          </div>
        </div>
        <div class="actions" @click.stop>
          <n-button circle quaternary size="small" @click="playEntry(entry)">
            <template #icon>
              <SvgIcon
                :name="isCurrent(entry) && statusStore.playStatus ? 'Pause' : 'Play'"
                :size="18"
              />
            </template>
          </n-button>
          <n-button circle quaternary size="small" @click="removeEntry(entry)">
            <template #icon>
              <SvgIcon name="Delete" :size="16" />
            </template>
          </n-button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, onMounted, onUnmounted, ref } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { usePlayerController } from "@/core/player/PlayerController";
import { useMusicStore, useStatusStore } from "@/stores";
import { QualityType, type SongType } from "@/types/main";
import {
  canUseNativeDownloads,
  DOWNLOADS_CHANGED_EVENT,
  getNativeDownloadedSongs,
  initNativeDownloads,
  reloadNativeDownloadManifest,
  removeSongDownload,
  type NativeDownloadEntry,
} from "@/utils/nativeDownloads";
import SvgIcon from "@/components/Global/SvgIcon.vue";

const { t } = useI18n();
const router = useRouter();
const player = usePlayerController();
const musicStore = useMusicStore();
const statusStore = useStatusStore();

const isNative = canUseNativeDownloads();
const entries = ref<NativeDownloadEntry[]>([]);

const totalSize = computed(() => entries.value.reduce((sum, entry) => sum + (entry.size || 0), 0));
const summary = computed(() => {
  if (!entries.value.length) return "Les morceaux téléchargés se lisent sans réseau.";
  return `${entries.value.length} morceau${entries.value.length > 1 ? "x" : ""} · ${formatBytes(totalSize.value)}`;
});

const load = () => {
  // KeepAlive : la page reste en cache, on relit donc le manifeste persiste
  // pour refleter un morceau telecharge depuis une autre page.
  reloadNativeDownloadManifest();
  entries.value = getNativeDownloadedSongs();
};

const formatBytes = (bytes?: number) => {
  if (!bytes || bytes <= 0) return "—";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} Mo`;
  const kb = bytes / 1024;
  return `${Math.max(1, Math.round(kb))} Ko`;
};

const formatDuration = (durationMs?: number) => {
  if (!durationMs || durationMs <= 0) return "";
  const totalSeconds = Math.round(durationMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
};

const toSong = (entry: NativeDownloadEntry): SongType => {
  const quality = Object.values(QualityType).includes(entry.quality as QualityType)
    ? (entry.quality as QualityType)
    : QualityType.HQ;
  return {
    id: entry.id,
    name: entry.name,
    artists: entry.artist,
    album: entry.album || "",
    cover: entry.cover || "/images/song.jpg?asset",
    duration: entry.duration || 0,
    free: 0,
    mv: null,
    type: "song",
    quality,
  };
};

const isCurrent = (entry: NativeDownloadEntry) => musicStore.playSong?.id === entry.id;

const playEntry = (entry: NativeDownloadEntry) => {
  if (isCurrent(entry)) {
    player.playOrPause();
    return;
  }
  const songs = entries.value.map(toSong);
  const target = songs.find((song) => song.id === entry.id);
  if (!target) return;
  void player.updatePlayList(songs, target, 0, { showTip: true, play: true });
};

const playAll = () => {
  if (!entries.value.length) return;
  const songs = entries.value.map(toSong);
  void player.updatePlayList(songs, songs[0], 0, { showTip: true, play: true });
};

const removeEntry = (entry: NativeDownloadEntry) => {
  window.$dialog.warning({
    title: "Supprimer le téléchargement",
    content: `Supprimer « ${entry.name} » du téléphone ?`,
    positiveText: "Supprimer",
    negativeText: "Annuler",
    onPositiveClick: async () => {
      await removeSongDownload(entry.id);
      load();
      if (isCurrent(entry)) {
        player.pause();
      }
    },
  });
};

const goDiscover = () => {
  void router.push({ name: "discover" });
};

onMounted(async () => {
  await initNativeDownloads();
  load();
  window.addEventListener(DOWNLOADS_CHANGED_EVENT, load);
});

// KeepAlive : recharger a chaque retour sur la page
onActivated(() => {
  void initNativeDownloads().then(load);
});

onUnmounted(() => {
  window.removeEventListener(DOWNLOADS_CHANGED_EVENT, load);
});
</script>

<style lang="scss" scoped>
.mobile-downloads {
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
      word-break: break-word;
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

    &:active,
    &.playing {
      background-color: rgba(var(--primary), 0.1);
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

      .sub {
        margin-top: 4px;
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        opacity: 0.7;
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