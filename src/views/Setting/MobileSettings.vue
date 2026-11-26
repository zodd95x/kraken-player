<template>
  <div class="mobile-settings-page">
    <div class="settings-topbar">
      <n-button quaternary circle :focusable="false" @click="goBack">
        <template #icon>
          <SvgIcon name="NavigateBefore" :size="24" />
        </template>
      </n-button>
      <span class="topbar-title">{{ t("settings.title") }}</span>
      <span class="topbar-spacer" />
    </div>
    <div class="settings-body">
      <MainSetting :type="settingType" :scroll-to="scrollTo" fullscreen />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import MainSetting from "@/components/Setting/MainSetting.vue";
import SvgIcon from "@/components/Global/SvgIcon.vue";
import type { SettingType } from "@/types/main";

const route = useRoute();
const router = useRouter();
const { t } = useI18n();

const settingType = computed(() => String(route.query.type || "general") as SettingType);
const scrollTo = computed(() =>
  route.query.scrollTo ? String(route.query.scrollTo) : undefined,
);

const goBack = () => {
  if (window.history.length > 1) {
    router.back();
  } else {
    void router.push({ name: "home" });
  }
};
</script>

<style lang="scss" scoped>
.mobile-settings-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;

  .settings-topbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 8px;
    flex-shrink: 0;

    .topbar-title {
      font-size: 16px;
      font-weight: 600;
    }

    .topbar-spacer {
      flex: 1;
    }
  }

  .settings-body {
    flex: 1;
    min-height: 0;
  }
}
</style>
