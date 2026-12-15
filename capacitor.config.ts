import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Native iPad shell for SmartNote.
 *
 * Build:   npm run ios        (vite build + cap sync ios + open Xcode)
 * The web bundle in dist/ is copied into the app, so the app works fully
 * offline. AI features call Gemini directly using the key entered in
 * Settings (no server required).
 */
const config: CapacitorConfig = {
  appId: "com.smartnote.research",
  appName: "SmartNote",
  webDir: "dist",
  backgroundColor: "#F6F7F9",
  ios: {
    // The app manages its own safe areas with env(safe-area-inset-*).
    contentInset: "never",
    // Disable the outer WKWebView scroll view; every pane scrolls internally.
    // This removes rubber-banding of the whole app and the touch delay that
    // UIScrollView adds while deciding whether a touch is a scroll.
    scrollEnabled: false,
    allowsLinkPreview: false,
    limitsNavigationsToAppBoundDomains: false,
    backgroundColor: "#F6F7F9",
  },
};

export default config;
