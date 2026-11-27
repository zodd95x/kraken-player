<template>
  <div class="full-player-mobile">
    <!-- Barre du haut : fermer (gauche) + paroles (droite, comme sur PC) -->
    <div class="top-bar">
      <div class="btn" @click.stop="statusStore.showFullPlayer = false">
        <SvgIcon name="Down" :size="26" />
      </div>
      <div
        v-if="hasLyric"
        :class="['btn', { open: statusStore.pureLyricMode }]"
        :title="statusStore.pureLyricMode ? 'Masquer les paroles' : 'Afficher les paroles'"
        @click.stop="statusStore.pureLyricMode = !statusStore.pureLyricMode"
      >
        <SvgIcon name="TextPlay" :size="24" />
      </div>
    </div>

    <!-- Vue lecteur : pochette + infos + progression + contrôles (fixe, non défilable) -->
    <div v-show="!pureMode" class="view player-view">
      <!-- 封面 (swipe gauche/droite = morceau suivant/précédent, façon Spotify) -->
      <div
        class="cover-wrap"
        @pointerdown="onSwipeStart"
        @pointermove="onSwipeMove"
        @pointerup="onSwipeEnd"
        @pointercancel="onSwipeEnd"
      >
        <div
          class="cover-slide"
          :class="{ animating: swipeAnimating }"
          :style="{ transform: `translateX(${swipeOffset}px)` }"
        >
          <PlayerCover :no-lyric="true" />
        </div>
      </div>

      <div class="info-group">
        <!-- 歌曲信息与操作 : titre seul sur sa ligne, icônes en dessous -->
        <div class="song-info-bar">
          <PlayerData :center="false" :light="false" class="mobile-data">
            <template #after-name>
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
            </template>
          </PlayerData>
        </div>

        <!-- 进度(waveform / visualiseur) -->
        <div class="progress-section">
          <span class="time" @click="toggleTimeFormat">{{ timeDisplay[0] }}</span>
          <WaveformProgress class="wave" />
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
    </div>

    <!-- Vue paroles (plein écran, comme le mode « paroles » du PC) -->
    <div v-if="pureMode" class="view lyric-view">
      <div class="lyric-head">
        <PlayerData :center="true" :light="false" class="mobile-data" />
      </div>
      <div class="lyric-body">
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

/** Mode « paroles » (même drapeau que le bouton du PC), actif seulement si la piste a des paroles */
const pureMode = computed(() => hasLyric.value && statusStore.pureLyricMode);

// ---- Swipe horizontal sur la pochette : précédent / suivant (façon Spotify) ----
const swipeOffset = ref(0);
const swipeAnimating = ref(false);
let swipeStartX = 0;
let swipeStartY = 0;
let swipeActive = false;
let swipeHorizontal = false;

const onSwipeStart = (e: PointerEvent) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  swipeStartX = e.clientX;
  swipeStartY = e.clientY;
  swipeActive = true;
  swipeHorizontal = false;
  swipeAnimating.value = false;
  swipeOffset.value = 0;
  try {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  } catch {
    // capture non supportée
  }
};

const onSwipeMove = (e: PointerEvent) => {
  if (!swipeActive) return;
  const dx = e.clientX - swipeStartX;
  const dy = e.clientY - swipeStartY;
  if (!swipeHorizontal) {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    if (Math.abs(dx) <= Math.abs(dy)) {
      // geste vertical : on laisse passer (pas de changement de piste)
      swipeActive = false;
      swipeOffset.value = 0;
      return;
    }
    swipeHorizontal = true;
  }
  swipeOffset.value = dx;
};

const snapSwipeBack = () => {
  swipeAnimating.value = true;
  swipeOffset.value = 0;
  window.setTimeout(() => {
    swipeAnimating.value = false;
  }, 300);
};

const onSwipeEnd = () => {
  if (!swipeActive) return;
  swipeActive = false;
  if (!swipeHorizontal) {
    swipeOffset.value = 0;
    return;
  }
  const dx = swipeOffset.value;
  const threshold = Math.min(110, Math.max(55, window.innerWidth * 0.22));
  if (Math.abs(dx) <= threshold) {
    snapSwipeBack();
    return;
  }
  // gauche -> suivant, droite -> précédent
  const dir = dx < 0 ? "next" : "prev";
  player.nextOrPrev(dir);
  // la nouvelle pochette arrive du côté opposé puis se replace au centre
  swipeAnimating.value = false;
  swipeOffset.value = dir === "next" ? window.innerWidth : -window.innerWidth;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      swipeAnimating.value = true;
      swipeOffset.value = 0;
      window.setTimeout(() => {
        swipeAnimating.value = false;
      }, 340);
    });
  });
};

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
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;

  // Zone du haut (fait partie de la zone sûre du lecteur plein écran)
  .top-bar {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: 56px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 12px;
    z-index: 20;
    .btn {
      width: 44px;
      height: 44px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition:
        background-color 0.2s,
        opacity 0.2s;
      .n-icon {
        color: rgb(var(--main-cover-color));
        opacity: 0.75;
      }
      &.open .n-icon {
        opacity: 1;
      }
      &:active {
        background-color: rgba(255, 255, 255, 0.1);
      }
    }
  }

  // Les deux vues occupent toute la surface (pas de scroll -> le curseur reste glissable)
  .view {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  // ---------- Vue lecteur ----------
  .player-view {
    // padding bas un peu plus grand : remonte le bloc infos vers la pochette
    padding: 56px 22px 26px;
    gap: 8px;

    .cover-wrap {
      flex: 1 1 auto;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      touch-action: pan-y;
      user-select: none;
      -webkit-user-select: none;

      .cover-slide {
        display: flex;
        align-items: center;
        justify-content: center;
        will-change: transform;
        &.animating {
          transition: transform 0.3s cubic-bezier(0.34, 1.1, 0.64, 1);
        }
      }

      :deep(.player-cover) {
        width: min(84vw, 50vh);
        max-width: min(84vw, 50vh);
        height: auto;
      }
      :deep(.player-cover.record) {
        max-width: min(74vw, 44vh);
        margin-bottom: 0;
      }
    }

    .info-group {
      width: 100%;
      flex: 0 0 auto;
      display: flex;
      flex-direction: column;

      .song-info-bar {
        width: 100%;
        margin-bottom: 12px;

        :deep(.mobile-data) {
          width: 100%;
          max-width: 100%;
          margin-top: 0;
          .name {
            margin-left: 0;
            .name-text {
              // Titre sur 2 lignes max -> évite le « ... » trop tôt
              -webkit-line-clamp: 2;
              line-clamp: 2;
            }
            // Icône « cloud / autre source » : masquée sur mobile
            .extra-info {
              display: none !important;
            }
          }
          // Album sur 2 lignes max -> plus de « ... »
          .album .name-text {
            -webkit-line-clamp: 2;
            line-clamp: 2;
          }
        }

        // 3 actions sur leur propre ligne, sous le titre
        .info-actions {
          display: flex;
          align-items: center;
          gap: 18px;
          margin: 8px 0 2px;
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
        margin: 0 2px 14px;
        .time {
          font-size: 12px;
          opacity: 0.6;
          width: 40px;
          text-align: center;
          color: rgb(var(--main-cover-color));
          font-variant-numeric: tabular-nums;
        }
        .wave {
          flex: 1;
          min-width: 0;
          overflow: hidden;
          margin: 0 16px;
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
  }

  // ---------- Vue paroles ----------
  .lyric-view {
    padding: 64px 8px 12px;

    .lyric-head {
      flex: 0 0 auto;
      width: 100%;
      padding: 0 16px 8px;
      :deep(.mobile-data) {
        width: 100%;
        max-width: 100%;
      }
    }
    .lyric-body {
      flex: 1 1 auto;
      min-height: 0;
      width: 100%;

      :deep(.player-lyric) {
        width: 100%;
        height: 100%;
      }

      // Le mode « pure » met 80px de marge de chaque côté + centre le texte +
      // réduit l'échelle. Sur téléphone, une phrase courte passait sur 4 lignes.
      // On repasse en pleine largeur, aligné à gauche, taille normale.
      :deep(.lyric) {
        .lyric-scroll-container {
          padding-left: 14px !important;
          padding-right: 14px !important;
        }
        .lrc-line {
          transform-origin: left center !important;
          .content,
          .tran,
          .roma {
            text-align: left !important;
            justify-content: flex-start !important;
          }
        }
        &.pure .lrc-line,
        &.pure .lrc-line.on {
          transform: scale(1) !important;
          margin-bottom: 4px !important;
        }
      }
    }
  }
}
</style>
