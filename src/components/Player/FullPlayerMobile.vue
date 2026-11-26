<template>
  <div class="full-player-mobile">
    <!-- 顶部功能栏 -->
    <div class="top-bar">
      <div class="btn" @click.stop="statusStore.showFullPlayer = false">
        <SvgIcon name="Down" :size="26" />
      </div>
    </div>

    <!-- Une seule page verticale : pochette / infos / progression / contrôles / paroles -->
    <div class="mobile-page" :class="{ 'no-lyric': !hasLyric }" @click.stop>
      <!-- 封面 -->
      <div class="cover-section">
        <PlayerCover :no-lyric="true" />
      </div>

      <div class="info-group">
        <!-- 歌曲信息与操作 -->
        <div class="song-info-bar">
          <div class="info-section">
            <PlayerData :center="false" :light="false" class="mobile-data" />
          </div>
          <div class="info-actions">
            <!-- 喜欢 -->
            <div
              v-if="musicStore.playSong.type !== 'radio'"
              class="action-btn"
              @click="toLikeSong(musicStore.playSong, !dataStore.isLikeSong(musicStore.playSong.id))"
            >
              <SvgIcon
                :name="dataStore.isLikeSong(musicStore.playSong.id) ? 'Favorite' : 'FavoriteBorder'"
                :size="26"
                :class="{ liked: dataStore.isLikeSong(musicStore.playSong.id) }"
              />
            </div>
            <!-- 添加到歌单 -->
            <div
              class="action-btn"
              @click.stop="openPlaylistAdd([musicStore.playSong], !!musicStore.playSong.path)"
            >
              <SvgIcon name="AddList" :size="26" />
            </div>
            <!-- download -->
            <div v-if="canDownloadCurrent" class="action-btn" @click.stop="handleDownloadClick">
              <SvgIcon
                :name="isCurrentDownloaded ? 'DownloadDone' : 'Download'"
                :size="26"
                :class="{ liked: isCurrentDownloaded }"
              />
            </div>
          </div>
        </div>

        <!-- 进度条 -->
        <div class="progress-section">
          <span class="time" @click="toggleTimeFormat">{{ timeDisplay[0] }}</span>
          <PlayerSlider class="player" :show-tooltip="false" />
          <span class="time" @click="toggleTimeFormat">{{ timeDisplay[1] }}</span>
        </div>

        <!-- 主控制按钮 -->
        <div class="control-section">
          <!-- 随机模式 -->
          <template v-if="musicStore.playSong.type !== 'radio' && !statusStore.personalFmMode">
            <div class="mode-btn" @click.stop="player.toggleShuffle()">
              <SvgIcon
                :name="statusStore.shuffleIcon"
                :size="24"
                :depth="statusStore.shuffleMode === 'off' ? 3 : 1"
              />
            </div>
          </template>
          <div v-else class="placeholder"></div>

          <!-- 上一曲 -->
          <div class="ctrl-btn" @click.stop="player.nextOrPrev('prev')">
            <SvgIcon name="SkipPrev" :size="36" />
          </div>

          <!-- 播放/暂停 -->
          <n-button
            :loading="statusStore.playLoading"
            class="play-btn"
            type="primary"
            strong
            secondary
            circle
            @click.stop="player.playOrPause()"
          >
            <template #icon>
              <Transition name="fade" mode="out-in">
                <SvgIcon
                  :key="statusStore.playStatus ? 'Pause' : 'Play'"
                  :name="statusStore.playStatus ? 'Pause' : 'Play'"
                  :size="40"
                />
              </Transition>
            </template>
          </n-button>

          <!-- 下一曲 -->
          <div class="ctrl-btn" @click.stop="player.nextOrPrev('next')">
            <SvgIcon name="SkipNext" :size="36" />
          </div>

          <!-- 循环模式 -->
          <template v-if="musicStore.playSong.type !== 'radio' && !statusStore.personalFmMode">
            <div class="mode-btn" @click.stop="player.toggleRepeat()">
              <SvgIcon
                :name="statusStore.repeatIcon"
                :size="24"
                :depth="statusStore.repeatMode === 'off' ? 3 : 1"
              />
            </div>
          </template>
          <div v-else class="placeholder"></div>
        </div>
      </div>

      <!-- 歌词（在页面下方，独立滚动，直接可见） -->
      <div v-if="hasLyric" class="lyric-section">
        <PlayerLyric />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useMusicStore, useStatusStore, useDataStore } from "@/stores";
import { usePlayerController } from "@/core/player/PlayerController";
import { useTimeFormat } from "@/composables/useTimeFormat";
import { toLikeSong } from "@/utils/auth";
import { openPlaylistAdd } from "@/utils/modal";
import { canUseNativeDownloads, isSongDownloaded } from "@/utils/nativeDownloads";
import { downloadSongOnDevice, removeSongOnDevice } from "@/utils/nativeDownloadActions";

const musicStore = useMusicStore();
const statusStore = useStatusStore();
const dataStore = useDataStore();
const player = usePlayerController();
const { timeDisplay, toggleTimeFormat } = useTimeFormat();

const hasLyric = computed(() => musicStore.isHasLrc && musicStore.playSong.type !== "radio");

// État de téléchargement (natif uniquement)
const isCurrentDownloaded = ref(false);
const canDownloadCurrent = computed(
  () =>
    canUseNativeDownloads() && musicStore.playSong.type === "song" && !musicStore.playSong.path,
);
const refreshDownloaded = () => {
  isCurrentDownloaded.value = canDownloadCurrent.value && isSongDownloaded(musicStore.playSong.id);
};
watch(
  () => [musicStore.playSong.id, statusStore.showFullPlayer],
  () => refreshDownloaded(),
  { immediate: true },
);
const handleDownloadClick = async () => {
  if (!canDownloadCurrent.value) return;
  const song = musicStore.playSong;
  if (isCurrentDownloaded.value) {
    window.$dialog.warning({
      title: "Supprimer le téléchargement",
      content: `Supprimer « ${song.name} » du téléphone ?`,
      positiveText: "Supprimer",
      negativeText: "Annuler",
      onPositiveClick: async () => {
        await removeSongOnDevice(song);
        refreshDownloaded();
      },
    });
    return;
  }
  const entry = await downloadSongOnDevice(song);
  if (entry) refreshDownloaded();
};
</script>

<style lang="scss" scoped>
.full-player-mobile {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;

  .top-bar {
    position: absolute;
    top: 0;
    width: 100%;
    height: 60px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    padding: 0 24px;
    z-index: 10;
    pointer-events: none;
    .btn {
      pointer-events: auto;
      width: 40px;
      height: 40px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background-color 0.2s;
      flex-shrink: 0;
      &:active {
        background-color: rgba(255, 255, 255, 0.1);
      }
      .n-icon {
        color: rgb(var(--main-cover-color));
        opacity: 0.8;
      }
    }
  }

  // Page unique : la pochette/infos tiennent en haut, les paroles remplissent le bas
  .mobile-page {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 0 24px calc(12px + env(safe-area-inset-bottom, 0px));
    overflow: hidden;

    // Sans paroles : on centre le bloc
    &.no-lyric {
      justify-content: center;
    }
  }

  .cover-section {
    flex: 0 1 auto;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    margin-top: 56px;
    margin-bottom: 18px;
    :deep(.player-cover) {
      width: min(100%, 34vh);
      &.record {
        width: 34vh;
        .cover-img {
          width: 34vh;
          height: 34vh;
          min-width: 34vh;
        }
        .pointer {
          width: 9vh;
          top: -8.5vh;
        }
        @media (max-width: 512px) {
          width: 32vh;
          .cover-img {
            width: 32vh;
            height: 32vh;
            min-width: 32vh;
          }
        }
      }
    }
  }

  .info-group {
    width: 100%;
    display: flex;
    flex-direction: column;
    flex-shrink: 0;

    .song-info-bar {
      width: 100%;
      display: flex;
      justify-content: space-between;
      margin-bottom: 18px;
      .info-section {
        flex: 1;
        min-width: 0;
        margin-right: 16px;
        :deep(.mobile-data) {
          width: 100%;
          max-width: 100%;
          .name {
            margin-left: 0;
          }
        }
      }
      .info-actions {
        display: flex;
        padding-top: 20px;
        gap: 14px;
        flex-shrink: 0;
        .action-btn {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 40px;
          height: 40px;
          border-radius: 50%;
          cursor: pointer;
          transition: background-color 0.2s;
          &:active {
            background-color: rgba(255, 255, 255, 0.1);
          }
          .n-icon {
            color: rgb(var(--main-cover-color));
            opacity: 0.6;
            transition:
              opacity 0.2s,
              transform 0.2s;
            &.liked {
              fill: rgb(var(--main-cover-color));
              opacity: 1;
            }
          }
        }
      }
    }

    .progress-section {
      display: flex;
      align-items: center;
      margin: 0 4px 22px;
      .time {
        font-size: 12px;
        opacity: 0.6;
        width: 40px;
        text-align: center;
        color: rgb(var(--main-cover-color));
        font-variant-numeric: tabular-nums;
      }
      .n-slider {
        margin: 0 12px;
      }
    }

    .control-section {
      width: 100%;
      max-width: 400px;
      margin: 0 auto;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 10px;
      .placeholder {
        width: 24px;
      }
      .mode-btn {
        opacity: 0.8;
        cursor: pointer;
        width: 40px;
        height: 40px;
        display: flex;
        align-items: center;
        justify-content: center;
        .n-icon {
          color: rgb(var(--main-cover-color));
        }
      }
      .ctrl-btn {
        cursor: pointer;
        width: 50px;
        height: 50px;
        display: flex;
        align-items: center;
        justify-content: center;
        .n-icon {
          color: rgb(var(--main-cover-color));
        }
      }
      .play-btn {
        width: 60px;
        height: 60px;
        font-size: 26px;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: transform 0.2s;
        background-color: rgba(var(--main-cover-color), 0.2);
        color: rgb(var(--main-cover-color));
        &.n-button--primary-type {
          --n-color: rgba(var(--main-cover-color), 0.14);
          --n-color-hover: rgba(var(--main-cover-color), 0.2);
          --n-color-focus: rgba(var(--main-cover-color), 0.2);
          --n-color-pressed: rgba(var(--main-cover-color), 0.12);
        }
        &:active {
          transform: scale(0.95);
        }
      }
    }
  }

  // Paroles : remplissent l'espace restant, visibles directement, défilement interne
  .lyric-section {
    flex: 1 1 auto;
    min-height: 0;
    margin-top: 10px;
  }
}
</style>
