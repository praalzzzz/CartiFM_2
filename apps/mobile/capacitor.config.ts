import type { CapacitorConfig } from '@capacitor/cli';

/**
 * iOS wrapper configuration.
 *
 * The native project (`ios/`) hosts the built web app from `apps/web/dist`.
 * Build the web app with `VITE_API_BASE` pointing at the deployed API — the
 * iOS bundle has no same-origin backend, and authentication uses the bearer
 * token flow instead of a cross-site cookie.
 *
 *   VITE_API_BASE=https://cartifm.example.com npm run build -w @cartifm/web
 *   npm run sync -w @cartifm/mobile
 */
const config: CapacitorConfig = {
  appId: 'fm.carti.ios',
  appName: 'CartiFM',
  webDir: '../web/dist',
  ios: {
    contentInset: 'never',
    scrollEnabled: false,
    // Custom scheme keeps localStorage/cookies isolated per install.
    scheme: 'cartifm',
    backgroundColor: '#08080a',
  },
  android: { backgroundColor: '#08080a' },
  server: {
    // Native builds load the bundled assets, never a remote page.
    androidScheme: 'https',
    iosScheme: 'capacitor',
  },
  plugins: {
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#08080a',
      overlaysWebView: true,
    },
  },
};

export default config;
