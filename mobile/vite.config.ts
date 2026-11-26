import vue from "@vitejs/plugin-vue";
import { resolve } from "node:path";
import AutoImport from "unplugin-auto-import/vite";
import { NaiveUiResolver } from "unplugin-vue-components/resolvers";
import Components from "unplugin-vue-components/vite";
import { defineConfig } from "vite";
import wasm from "vite-plugin-wasm";

/**
 * Build de l'interface Kraken Player pour la coquille Capacitor (iOS/Android).
 *
 * - `root` reste la racine du dépôt : on réutilise `index.html` et `src/`.
 * - `base: "./"` : indispensable car la WebView sert les fichiers depuis
 *   `capacitor://localhost` (iOS) ou `https://localhost` (Android).
 * - sortie : `mobile/dist/web` (le `webDir` de capacitor.config.ts).
 */
const rootDir = resolve(__dirname, "..");
const mobileDir = __dirname;

export default defineConfig({
  root: rootDir,
  base: "./",
  publicDir: resolve(rootDir, "public"),
  plugins: [
    vue(),
    {
      // Mode dev uniquement : simule Capacitor (iPhone) dans le navigateur,
      // pour tester le chemin « API embarquée + dégrisage » sans Xcode.
      name: "kraken-mobile-dev-capacitor",
      apply: "serve",
      transformIndexHtml() {
        return [
          {
            tag: "script",
            injectTo: "head-prepend",
            children:
              'window.Capacitor = window.Capacitor || { isNativePlatform: function () { return true; }, getPlatform: function () { return "ios"; } };',
          },
        ];
      },
    },
    AutoImport({
      imports: [
        "vue",
        "vue-router",
        "@vueuse/core",
        {
          "naive-ui": ["useDialog", "useMessage", "useNotification", "useLoadingBar"],
        },
      ],
    }),
    Components({
      resolvers: [NaiveUiResolver()],
    }),
    wasm(),
  ],
  resolve: {
    alias: {
      "@": resolve(rootDir, "src"),
      "@shared": resolve(rootDir, "src/types/shared"),
      // Le WASM OpenCC n'est pas versionné ici : substitut neutre sur mobile.
      "@opencc": resolve(mobileDir, "stubs/opencc.ts"),
    },
  },
  css: {
    preprocessorOptions: {
      scss: {
        silenceDeprecations: ["legacy-js-api"],
      },
    },
  },
  server: {
    port: 4174,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:1145",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: resolve(mobileDir, "dist/web"),
    emptyOutDir: true,
    minify: "terser",
    sourcemap: false,
    rollupOptions: {
      input: {
        index: resolve(rootDir, "index.html"),
      },
    },
    terserOptions: {
      maxWorkers: 1,
      compress: {
        pure_funcs: ["console.log"],
      },
    },
  },
});
