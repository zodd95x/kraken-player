<template>
  <div class="mobile-search">
    <div class="search-box">
      <n-input
        v-model:value="keyword"
        size="large"
        round
        clearable
        :placeholder="t('common.search')"
        @keyup.enter="submit"
      >
        <template #prefix>
          <SvgIcon name="Search" :size="18" />
        </template>
      </n-input>
      <n-button type="primary" round size="large" :disabled="!keyword.trim()" @click="submit">
        {{ t("common.search") }}
      </n-button>
    </div>

    <div v-if="history.length" class="history">
      <n-text depth="3" class="history-title">{{ historyTitle }}</n-text>
      <n-flex size="small" class="history-tags">
        <n-tag
          v-for="item in history"
          :key="item"
          round
          :bordered="false"
          class="history-tag"
          @click="search(item)"
        >
          {{ item }}
        </n-tag>
      </n-flex>
    </div>

    <n-empty v-else :description="emptyText" class="empty" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from "vue";
import { useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { useDataStore, useSettingStore } from "@/stores";
import SvgIcon from "@/components/Global/SvgIcon.vue";

const { t } = useI18n();
const router = useRouter();
const dataStore = useDataStore();
const settingStore = useSettingStore();

const keyword = ref("");
const history = computed(() => (dataStore.searchHistory || []).slice(0, 12));
const historyTitle = computed(() => {
  if (settingStore.language === "en") return "Recent searches";
  if (settingStore.language === "zh") return "搜索历史";
  return "Recherches récentes";
});
const emptyText = computed(() => {
  if (settingStore.language === "en") return "Search for a song, artist or album";
  if (settingStore.language === "zh") return "搜索歌曲、歌手或专辑";
  return "Recherche un titre, un artiste ou un album";
});

const search = (value: string) => {
  const normalized = value.trim();
  if (!normalized) return;
  void router.push({ name: "search-songs", query: { keyword: normalized } });
};

const submit = () => search(keyword.value);
</script>

<style lang="scss" scoped>
.mobile-search {
  padding: 8px 0 24px;

  .search-box {
    display: flex;
    flex-direction: column;
    gap: 10px;

    :deep(.n-input) {
      height: 46px;
    }
  }

  .history {
    margin-top: 24px;

    .history-title {
      display: block;
      margin-bottom: 10px;
      font-size: 13px;
    }

    .history-tags {
      flex-wrap: wrap;
    }

    .history-tag {
      cursor: pointer;
      max-width: 100%;
    }
  }

  .empty {
    margin-top: 56px;
  }
}
</style>