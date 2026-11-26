<template>
  <nav v-if="!isDesktop && !statusStore.showFullPlayer" class="mobile-tab-bar">
    <button
      v-for="tab in tabs"
      :key="tab.name"
      type="button"
      class="tab"
      :class="{ active: isActive(tab.name) }"
      @click="go(tab.name)"
    >
      <SvgIcon :name="tab.icon" :size="22" />
      <span class="label">{{ t(tab.label) }}</span>
    </button>
  </nav>
</template>

<script setup lang="ts">
import { useRoute, useRouter } from "vue-router";
import { useI18n } from "vue-i18n";
import { useMobile } from "@/composables/useMobile";
import { useStatusStore } from "@/stores";
import SvgIcon from "@/components/Global/SvgIcon.vue";

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const statusStore = useStatusStore();
const { isDesktop } = useMobile();

const tabs = [
  { name: "home", icon: "Home", label: "nav.home" },
  { name: "discover", icon: "Earth", label: "nav.discover" },
  { name: "search-start", icon: "Search", label: "nav.search" },
  { name: "like", icon: "Favorite", label: "nav.library" },
  { name: "downloads", icon: "Download", label: "nav.downloads" },
] as const;

type TabName = (typeof tabs)[number]["name"];

const isActive = (name: string) => {
  const current = String(route.name || "");
  if (name === "home") return current === "home";
  if (name === "search-start") return current === "search-start" || current.startsWith("search");
  if (name === "discover") return current === "discover" || current.startsWith("discover-");
  if (name === "like") return current === "like" || current.startsWith("like-");
  return current === name;
};

const go = (name: TabName) => {
  if (String(route.name || "") === name) return;
  void router.push({ name });
};
</script>

<style lang="scss" scoped>
.mobile-tab-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  height: calc(56px + env(safe-area-inset-bottom, 0px));
  padding-bottom: env(safe-area-inset-bottom, 0px);
  display: flex;
  align-items: stretch;
  background-color: var(--surface-container-hex);
  border-top: 1px solid rgba(var(--primary), 0.08);
  z-index: 40;

  .tab {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    border: none;
    background: transparent;
    color: var(--n-text-color-3);
    cursor: pointer;
    padding: 4px 2px;
    transition: color 0.2s;

    .label {
      font-size: 10px;
      line-height: 1.1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
    }

    &.active {
      color: var(--primary-hex);
    }
  }
}
</style>