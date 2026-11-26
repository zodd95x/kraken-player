<template>
  <div class="setting" :class="{ 'is-fullscreen': fullscreen }">
    <!-- 移动端遮罩层 -->
    <Transition name="fade">
      <div v-if="showLeftMenu" class="mobile-overlay" @click="showLeftMenu = false" />
    </Transition>
    <Transition name="slideLeft">
      <div v-show="showLeftMenu" class="set-left">
        <n-flex class="title" :size="0" vertical>
          <n-h1>{{ t("settings.title") }}</n-h1>
          <n-text :depth="3">{{ t("settings.subtitle") }}</n-text>
        </n-flex>
        <!-- 搜索 -->
        <div class="search-wrapper">
          <SettingSearch
            :options="searchOptions"
            @select="handleSearch"
            @active-change="(val) => (isSearchActive = val)"
          />
        </div>
        <!-- 设置菜单 -->
        <Transition name="fade" mode="out-in">
          <div v-show="!isSearchActive" style="height: calc(100% - 210px)">
            <n-scrollbar>
              <n-menu
                v-model:value="activeKey"
                :options="menuOptions"
                :indent="10"
                @update:value="onMenuSelect"
              />
            </n-scrollbar>
          </div>
        </Transition>
        <!-- 信息 -->
        <div class="power">
          <n-a
            class="author"
            href="https://github.com/zodd95x"
            target="_blank"
            rel="noopener noreferrer"
          >
            <SvgIcon name="Github" :size="16" />
            <span>zodd95x</span>
          </n-a>
          <n-text class="name">Kraken Player</n-text>
          <n-tag v-if="isNightly" class="version" size="small" type="primary" round>
            Nightly · {{ displayVersion }}
          </n-tag>
          <n-tag
            v-else-if="statusStore.isDeveloperMode"
            class="version"
            size="small"
            type="warning"
            round
          >
            DEV · {{ displayVersion }}
          </n-tag>
          <n-text v-else class="version" depth="3">{{ displayVersion }}</n-text>
        </div>
      </div>
    </Transition>
    <div class="set-right">
      <n-flex class="mobile-title" size="small" align="end">
        <n-button quaternary circle @click="showLeftMenu = !showLeftMenu">
          <template #icon>
            <SvgIcon :depth="2" size="24" name="Menu" />
          </template>
        </n-button>
        <n-h1>{{ t("settings.title") }}</n-h1>
        <n-text :depth="3">{{ t("settings.subtitle") }}</n-text>
      </n-flex>
      <n-scrollbar
        ref="setScrollbar"
        class="set-content"
        :content-style="{ overflow: 'hidden', padding: '40px 10px 120px' }"
      >
        <Transition
          name="fade"
          mode="out-in"
          :duration="70"
          @after-leave="setScrollbar?.scrollTo({ top: 0 })"
        >
          <!-- 常规 -->
          <UniversalSetting
            v-if="activeKey === 'general'"
            :groups="generalConfig.groups"
            :highlight-key="highlightKey"
          />
          <!-- 外观 -->
          <UniversalSetting
            v-else-if="activeKey === 'appearance'"
            :groups="appearanceConfig.groups"
            :highlight-key="highlightKey"
          />
          <!-- 播放 -->
          <UniversalSetting
            v-else-if="activeKey === 'play'"
            :groups="playConfig.groups"
            :highlight-key="highlightKey"
          />
          <!-- 歌词 -->
          <UniversalSetting
            v-else-if="activeKey === 'lyrics'"
            :groups="lyricConfig.groups"
            :highlight-key="highlightKey"
          />
          <!-- 快捷键 -->
          <UniversalSetting
            v-else-if="activeKey === 'keyboard'"
            :groups="keyboardConfig.groups"
            :highlight-key="highlightKey"
          />
          <!-- 本地 -->
          <UniversalSetting
            v-else-if="activeKey === 'local'"
            :groups="localConfig.groups"
            :highlight-key="highlightKey"
          />
          <!-- 网络 -->
          <UniversalSetting
            v-else-if="activeKey === 'network'"
            :groups="networkConfig.groups"
            :highlight-key="highlightKey"
          />
          <!-- MCP -->
          <UniversalSetting
            v-else-if="activeKey === 'mcp'"
            :groups="mcpConfig.groups"
            :highlight-key="highlightKey"
          />
          <!-- 关于 -->
          <AboutSetting v-else-if="activeKey === 'about'" />
          <!-- 空白 -->
          <n-text v-else class="error">{{ t("settings.search_empty") }}</n-text>
        </Transition>
      </n-scrollbar>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { MenuOption, NScrollbar, SelectOption } from "naive-ui";
import { SettingItem, SettingGroup } from "@/types/settings";
import type { SettingType } from "@/types/main";
import { useMobile } from "@/composables/useMobile";
import { renderIcon } from "@/utils/helper";
import { isElectron } from "@/utils/env";
import { useStatusStore } from "@/stores";
import { getDisplayVersion, isNightly } from "@/utils/version";
import { useI18n } from "vue-i18n";
import { usePlaySettings } from "./config/play";
import { useGeneralSettings } from "./config/general";
import { useAppearanceSettings } from "./config/appearance";
import { useLyricSettings } from "./config/lyric";
import { useKeyboardSettings } from "./config/keyboard";
import { useLocalSettings } from "./config/local";
import { useNetworkSettings } from "./config/network";
import { useMcpSettings } from "./config/mcp";
import { trSetting } from "@/utils/i18nSettings";

const props = defineProps<{ type: SettingType; scrollTo?: string; fullscreen?: boolean }>();

const { t } = useI18n();
const playConfig = usePlaySettings();
const generalConfig = useGeneralSettings();
const appearanceConfig = useAppearanceSettings();
const lyricConfig = useLyricSettings();
const keyboardConfig = useKeyboardSettings();
const localConfig = useLocalSettings();
const networkConfig = useNetworkSettings();
const mcpConfig = useMcpSettings();

// 配置映射表
const configs: Record<string, any> = {
  play: playConfig,
  general: generalConfig,
  appearance: appearanceConfig,
  lyrics: lyricConfig,
  keyboard: keyboardConfig,
  local: localConfig,
  network: networkConfig,
  mcp: mcpConfig,
};

// 聚合所有设置
const allSettingGroups = computed(() => {
  return [
    { key: "general", groups: generalConfig.groups },
    { key: "appearance", groups: appearanceConfig.groups },
    { key: "play", groups: playConfig.groups },
    { key: "lyrics", groups: lyricConfig.groups },
    { key: "keyboard", groups: keyboardConfig.groups },
    { key: "local", groups: localConfig.groups },
    { key: "mcp", groups: mcpConfig.groups },
    { key: "network", groups: networkConfig.groups },
  ];
});

const statusStore = useStatusStore();
const displayVersion = getDisplayVersion();
const { isSmallScreen } = useMobile();

// 设置内容
const setScrollbar = ref<InstanceType<typeof NScrollbar> | null>(null);

// 移动端菜单显示状态
const showLeftMenu = ref(true);

// 监听屏幕大小变化，非小屏时自动显示侧边栏
watch(isSmallScreen, (small) => {
  if (!small) {
    showLeftMenu.value = true;
  }
});

// 菜单数据
const activeKey = ref<SettingType>(props.type);

// 仅桌面端(Electron)可用的分类:移动端直接回退到"常规",避免出现
// 与手机无关的内容(MCP 服务、本地路径、快捷键等)。
const DESKTOP_ONLY_TABS: SettingType[] = ["local", "keyboard", "mcp"];
const sanitizeTab = (key: SettingType): SettingType =>
  isSmallScreen.value && DESKTOP_ONLY_TABS.includes(key) ? "general" : key;

activeKey.value = sanitizeTab(props.type);

watch(
  () => props.type,
  (value) => {
    activeKey.value = sanitizeTab(value);
  },
);

// 菜单选择处理
const onMenuSelect = () => {
  if (isSmallScreen.value) {
    showLeftMenu.value = false;
  }
};

// 监听 ActiveKey 变化，触发懒加载事件
watch(
  activeKey,
  (newKey, oldKey) => {
    // 触发销毁
    if (oldKey && configs[oldKey]?.onDeactivate) {
      configs[oldKey].onDeactivate();
    }
    // 触发激活
    if (newKey && configs[newKey]?.onActivate) {
      configs[newKey].onActivate();
    }
  },
  { immediate: true },
);

const highlightKey = ref<string>();
const isSearchActive = ref(false);

// 搜索选项
const searchOptions = computed<SelectOption[]>(() => {
  const options: SelectOption[] = [];
  allSettingGroups.value.forEach(({ key, groups }) => {
    // 分类是否显示
    const menuOption = menuOptions.value.find((m) => m.key === key);
    if (menuOption?.show === false) return;
    // 检查分组可见性
    groups.forEach((group: SettingGroup) => {
      const groupShow =
        group.show === undefined
          ? true
          : typeof group.show === "function"
            ? group.show()
            : toValue(group.show);
      if (!groupShow) return;
      // 检查设置项可见性
      group.items.forEach((item: SettingItem) => {
        const itemShow =
          item.show === undefined
            ? true
            : typeof item.show === "function"
              ? item.show()
              : toValue(item.show);
        if (!itemShow) return;
        const rawLabel = toValue(item.label);
        const rawDesc = toValue(item.description);
        const label = trSetting(rawLabel);
        const desc = typeof rawDesc === "string" ? trSetting(rawDesc) : undefined;
        const groupLabel = trSetting(group.title);
        options.push({
          label: label,
          value: `${key}::${item.key}`,
          searchLabel: `${label} ${rawLabel} ${desc || ""} ${item.keywords?.join(" ") || ""}`,
          desc: desc,
          groupLabel: groupLabel,
        });
      });
    });
  });
  return options;
});

// 处理搜索选择
const handleSearch = (value: string | number) => {
  if (!value) return;
  const keyStr = String(value);
  const [targetTab, targetKey] = keyStr.split("::");
  // 标记正在跳转
  highlightKey.value = targetKey;
  // 切换到对应标签页
  if (activeKey.value !== targetTab) {
    activeKey.value = targetTab as SettingType;
  }
  // 移动端收起菜单
  if (isSmallScreen.value) {
    showLeftMenu.value = false;
  }
  nextTick(() => {
    setTimeout(() => {
      const element = document.getElementById(`setting-${targetKey}`);
      if (!element) {
        highlightKey.value = undefined;
        return;
      }
      // 滚动到元素位置
      element.scrollIntoView({ block: "center" });
      // 清理跳转标记
      setTimeout(() => {
        highlightKey.value = undefined;
      }, 2500);
    }, 300);
  });
};

// 菜单内容
const menuOptions = computed<MenuOption[]>(() => [
  {
    key: "general",
    label: () => t("settings.general"),
    icon: renderIcon("SettingsLine"),
  },
  {
    key: "appearance",
    label: () => t("settings.appearance"),
    icon: renderIcon("Palette"),
  },
  {
    key: "play",
    label: () => t("settings.playback"),
    icon: renderIcon("Music"),
  },
  {
    key: "lyrics",
    label: () => t("settings.lyric"),
    icon: renderIcon("Lyrics"),
  },
  {
    key: "local",
    label: () => t("settings.local"),
    show: isElectron,
    icon: renderIcon("Storage"),
  },
  {
    key: "keyboard",
    label: () => t("settings.keyboard"),
    show: isElectron,
    icon: renderIcon("Keyboard"),
  },
  {
    key: "mcp",
    label: () => t("settings.mcp_tab"),
    show: isElectron,
    icon: renderIcon("Extension"),
  },
  {
    key: "network",
    label: () => t("settings.network"),
    icon: renderIcon("Link"),
  },
  {
    key: "about",
    label: () => t("settings.about"),
    icon: renderIcon("Info"),
  },
]);

onMounted(() => {
  if (props.scrollTo) {
    handleSearch(`${props.type}::${props.scrollTo}`);
  }
});
</script>

<style lang="scss" scoped>
.setting {
  position: relative;
  display: flex;
  width: 100%;
  height: 75vh;
  min-height: 75vh;
  overflow: hidden;
  &.is-fullscreen {
    height: 100%;
    min-height: 100%;
  }
  .mobile-overlay {
    display: none;
  }
  .set-left {
    display: flex;
    flex-direction: column;
    width: 280px;
    height: 100%;
    padding: 20px;
    background-color: var(--surface-container-hex);
    .title {
      height: 60px;
      margin: 10px 0 20px 10px;
      .n-h1 {
        font-size: 26px;
        font-weight: bold;
        margin-top: 0;
        line-height: normal;
        margin-bottom: 6px;
      }
    }
    .n-menu {
      width: 100%;
      flex: 1;
    }
    .power {
      height: 50px;
      margin: auto 0 0 10px;
      .name {
        font-weight: bold;
        margin-right: 6px;
      }
      .version {
        pointer-events: none;
      }
      .author {
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: 6px;
        width: fit-content;
        margin-bottom: 4px;
      }
    }
  }
  .set-right {
    flex: 1;
    height: 100%;
    background-color: var(--background-hex);
    .mobile-title {
      display: none !important;
    }
  }
  @media (max-width: 768px) {
    .mobile-overlay {
      display: block;
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background-color: rgba(0, 0, 0, 0.5);
      z-index: 10;
    }
    .set-left {
      position: absolute;
      left: 0;
      top: 0;
      z-index: 11;
      box-shadow: 2px 0 8px rgba(0, 0, 0, 0.15);
    }
    .set-right {
      width: 100%;
      display: flex;
      flex-direction: column;
      .mobile-title {
        display: flex !important;
        padding: 20px 12px 16px;
        gap: 12px;
        .n-h1 {
          font-size: 24px;
          font-weight: bold;
          margin-bottom: 0;
          line-height: normal;
          margin: 0;
        }
      }
    }
  }
}
</style>

<style lang="scss">
.main-setting {
  position: relative;
  width: calc(100vw - 40px);
  max-width: 1024px !important;
  overflow: hidden;
  .n-card-header {
    position: absolute;
    top: 0;
    right: 0;
    padding: 20px;
    z-index: 1;
  }
  .n-card__content {
    padding: 0;
    .setting-type {
      transition: opacity 0.2s ease-in-out;
    }
    .set-content {
      padding: 0 30px;
    }
    .set-list {
      padding-top: 30px;
      &:first-child {
        padding-top: 0;
      }
    }
    .n-h {
      display: inline-flex;
      flex-direction: row;
      align-items: center;
      gap: 8px;
    }
    .n-collapse-transition {
      margin-bottom: 12px;
      &:last-child {
        margin-bottom: 0;
      }
    }
    .set-item {
      width: 100%;
      border-radius: 8px;
      margin-bottom: 12px;
      transition: margin 0.3s;
      &:last-child {
        margin-bottom: 0;
      }
      .n-card__content {
        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        padding: 16px;
      }
      .label {
        display: flex;
        flex-direction: column;
        padding-right: 20px;
        .name {
          font-size: 16px;
          display: inline-flex;
          align-items: center;
          gap: 6px;
        }
      }
      .n-flex {
        flex-flow: nowrap !important;
      }
      .set {
        justify-content: flex-end;
        min-width: 200px;
        width: 200px;
        &.n-switch {
          width: max-content;
        }
      }
    }
    @media (max-width: 768px) {
      .set-content {
        padding: 0 16px;
        .n-scrollbar-content {
          padding: 12px 0 !important;
        }
      }
      .set-item {
        .set {
          @media (max-width: 768px) {
            width: 140px;
            min-width: 140px;
          }
        }
      }
    }
  }
  .n-menu {
    padding-bottom: 0;
    .n-menu-item {
      &:first-child {
        margin-top: 0;
      }
    }
    .n-menu-item-content {
      &::before {
        left: 0px;
        right: 0;
        width: 100%;
        border-radius: 6px;
      }
    }
  }
}
</style>
