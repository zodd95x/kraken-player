<!-- 每日推荐 -->
<template>
  <div class="daily-songs">
    <div class="title">
      <n-text class="name">{{ trSetting("每日推荐") }}</n-text>
      <div class="tip">
        <Transition name="fade" mode="out-in">
          <n-text :key="updatedTime" depth="3">
            {{ trSetting("根据你的音乐口味 · ") }}
            {{ updatedTime ? trSetting("更新于 ") + updatedTime : trSetting("每天6:00更新") }}
          </n-text>
        </Transition>
      </div>
      <n-flex class="menu">
        <n-button
          :focusable="false"
          type="primary"
          size="large"
          strong
          secondary
          round
          v-debounce="() => player.updatePlayList(musicStore.dailySongsData.list)"
        >
          <template #icon>
            <SvgIcon name="Play" />
          </template>
          {{ trSetting("播放全部") }}
        </n-button>
        <!-- 更多 -->
        <n-dropdown :options="moreOptions" trigger="click" placement="bottom-start">
          <n-button :focusable="false" size="large" class="more" circle strong secondary>
            <template #icon>
              <SvgIcon name="List" />
            </template>
          </n-button>
        </n-dropdown>
      </n-flex>
    </div>
    <!-- 列表 -->
    <SongList
      :data="musicStore.dailySongsData.list"
      :loading="true"
      height="auto"
      isDailyRecommend
      disabledSort
    />
  </div>
</template>

<script setup lang="ts">
import type { DropdownOption } from "naive-ui";
import { useMusicStore } from "@/stores";
import { updateDailySongsData } from "@/utils/auth";
import { formatTimestamp } from "@/utils/time";
import { renderIcon } from "@/utils/helper";
import { openBatchList } from "@/utils/modal";
import { usePlayerController } from "@/core/player/PlayerController";
import { trSetting } from "@/utils/i18nSettings";

const player = usePlayerController();
const musicStore = useMusicStore();

// 更新日期
const updatedTime = computed(() =>
  formatTimestamp(musicStore.dailySongsData.timestamp || 0, "MM-DD HH:mm"),
);

// 更多操作
const moreOptions = computed<DropdownOption[]>(() => [
  {
    label: trSetting("刷新每日推荐"),
    key: "refresh",
    props: {
      onClick: async () => {
        await updateDailySongsData(true);
      },
    },
    icon: renderIcon("Refresh"),
  },
  {
    label: trSetting("批量操作"),
    key: "batch",
    props: {
      onClick: () => openBatchList(musicStore.dailySongsData.list, false),
    },
    icon: renderIcon("Batch"),
  },
]);

onActivated(updateDailySongsData);
onMounted(updateDailySongsData);
</script>

<style lang="scss" scoped>
.daily-songs {
  width: 100%;
  max-width: 100%;

  .title {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    height: 300px;
    margin-bottom: 20px;
    .name {
      font-size: 55px;
      font-weight: bold;
      animation: fade-spacing 1s cubic-bezier(0.4, 0, 0.2, 1) forwards;
    }
    .tip {
      font-size: 16px;
      margin-top: 6px;
      opacity: 0;
      animation: fade-down 0.5s cubic-bezier(0.4, 0, 0.2, 1) forwards;
      animation-delay: 0.5s;
    }
    .menu {
      margin-top: 30px;
    }
  }
  .song-list {
    height: auto;
  }

  // Mobile : le titre 55px débordait (page trop large -> coupée à droite)
  @media (max-width: 768px) {
    .title {
      height: auto;
      padding: 28px 10px 18px;
      .name {
        font-size: 28px;
        text-align: center;
        word-break: break-word;
      }
      .tip {
        font-size: 13px;
        text-align: center;
        padding: 0 6px;
      }
      .menu {
        margin-top: 18px;
      }
    }
  }
}
</style>
