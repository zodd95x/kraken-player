import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Kraken Player — coque mobile.
 * L'UI (Vue) sera construite dans `dist/web` par le build Vite dédié.
 */
const config: CapacitorConfig = {
  appId: "com.krakenplayer.app",
  appName: "Kraken Player",
  webDir: "dist/web",
  backgroundColor: "#000000",
  loggingBehavior: "debug",
  initialFocus: true,
  ios: {
    // La WebView occupe tout l'écran ; les zones sûres sont gérées en CSS
    // (env(safe-area-inset-*)) pour éviter le contenu décalé et le footer caché.
    contentInset: "never",
    scrollEnabled: false,
    backgroundColor: "#000000",
    preferredContentMode: "mobile",
    limitsNavigationsToAppBoundDomains: false,
  },
  android: {
    backgroundColor: "#000000",
    allowMixedContent: true,
    webContentsDebuggingEnabled: false,
    initialFocus: true,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: true,
      style: "DARK",
      backgroundColor: "#00000000",
    },
  },
};

export default config;
