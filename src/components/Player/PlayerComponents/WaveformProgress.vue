<template>
  <div
    ref="rootRef"
    class="waveform-progress"
    :class="{ dragging: isDragging }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @contextmenu.prevent
  >
    <div
      v-for="(h, i) in bars"
      :key="i"
      class="bar"
      :class="{ played: i <= activeIndex }"
      :style="{ height: `${Math.round(h * 100)}%` }"
    />
  </div>
</template>

<script setup lang="ts">
import { useMusicStore, useSettingStore, useStatusStore } from "@/stores";
import { usePlayerController } from "@/core/player/PlayerController";
import type { LyricLine } from "@applemusic-like-lyrics/lyric";

withDefaults(defineProps<{ bars?: number }>(), { bars: 56 });

const musicStore = useMusicStore();
const statusStore = useStatusStore();
const settingStore = useSettingStore();
const player = usePlayerController();

const rootRef = ref<HTMLElement | null>(null);
const isDragging = ref(false);
const dragTime = ref(0);

const barCount = 56;
const duration = computed(() => statusStore.duration || 0);
const currentTime = computed(() => (isDragging.value ? dragTime.value : statusStore.currentTime));
const progress = computed(() =>
  duration.value > 0 ? Math.min(1, Math.max(0, currentTime.value / duration.value)) : 0,
);
const activeIndex = computed(() => Math.round(progress.value * (barCount - 1)));

/** PRNG déterministe (mulberry32) pour un rendu stable par morceau */
const mulberry32 = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * « Waveform » purement visuelle (pas de décodage audio) : des hauteurs
 * déterministes par morceau, légèrement lissées pour un aspect réaliste.
 */
const bars = computed(() => {
  const seed = Number(musicStore.playSong?.id) || 1;
  const rand = mulberry32(seed);
  const raw: number[] = [];
  for (let i = 0; i < barCount; i++) raw.push(rand());
  return raw.map((value, i) => {
    const prev = raw[i - 1] ?? value;
    const next = raw[i + 1] ?? value;
    const smooth = (prev + value * 2 + next) / 4;
    return 0.16 + smooth * 0.84;
  });
});

const ratioFromEvent = (clientX: number): number => {
  const el = rootRef.value;
  if (!el) return 0;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
};

const onPointerDown = (e: PointerEvent) => {
  if (duration.value <= 0) return;
  isDragging.value = true;
  dragTime.value = ratioFromEvent(e.clientX) * duration.value;
  try {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  } catch {
    // capture non supportée : on garde le drag simple
  }
  e.preventDefault();
  e.stopPropagation();
};

const onPointerMove = (e: PointerEvent) => {
  if (!isDragging.value) return;
  dragTime.value = ratioFromEvent(e.clientX) * duration.value;
  e.preventDefault();
  e.stopPropagation();
};

const onPointerUp = (e: PointerEvent) => {
  if (!isDragging.value) return;
  isDragging.value = false;
  seekTo(dragTime.value);
  e.stopPropagation();
};

// --- Recherche d'index de parole (mêmes règles que PlayerSlider) ---
const getLyricIndex = (lyric: LyricLine[], value: number) => {
  let low = 0;
  let high = lyric.length - 1;
  let idx = -1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (lyric[mid].startTime <= value) {
      idx = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return idx;
};

/** Seek avec les mêmes règles d'aimantation aux paroles que la barre PC */
const seekTo = (value: number) => {
  if (settingStore.progressAdjustLyric) {
    const lyric = toRaw(musicStore.songLyric.lrcData);
    if (lyric?.length) {
      const currentLineIdx = getLyricIndex(lyric, value);
      const nextLineIdx = currentLineIdx + 1;
      if (nextLineIdx < lyric.length) {
        const nextLine = lyric[nextLineIdx];
        if (nextLine.startTime - value <= 2500) {
          player.setSeek(nextLine.startTime);
          return;
        }
      }
      if (currentLineIdx !== -1) {
        const currentLine = lyric[currentLineIdx];
        if (value - currentLine.startTime <= 10000) {
          player.setSeek(currentLine.startTime);
          return;
        }
      }
    }
  }
  player.setSeek(value);
};
</script>

<style scoped lang="scss">
.waveform-progress {
  display: flex;
  align-items: center;
  gap: 2px;
  width: 100%;
  height: 40px;
  padding: 0 2px;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;

  .bar {
    flex: 1 1 0;
    min-width: 1px;
    border-radius: 2px;
    background-color: rgba(var(--main-cover-color), 0.22);
    transition:
      background-color 0.15s ease,
      transform 0.15s ease;

    &.played {
      background-color: rgb(var(--main-cover-color));
    }
  }

  &:not(.dragging) .bar {
    transition:
      background-color 0.2s ease,
      height 0.25s ease;
  }

  &.dragging .bar.played {
    box-shadow: 0 0 6px rgba(var(--main-cover-color), 0.55);
  }
}
</style>
