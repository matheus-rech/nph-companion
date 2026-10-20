import type { CapacitorConfig } from '@capacitor/cli'

// NPH Companion native shell. The web bundle (dist/) is packaged inside the app; the FastAPI
// analysis server is remote and configured at build time with VITE_API_BASE (see deploy/IOS.md)
// or at runtime in Patients -> Analysis server.
const config: CapacitorConfig = {
  appId: 'org.nphcompanion.app',
  appName: 'NPH Companion',
  webDir: 'dist',
  ios: {
    contentInset: 'automatic',          // respect the notch / home indicator (CSS already uses env(safe-area-inset-*))
    preferredContentMode: 'mobile',
    backgroundColor: '#0f172a',
    allowsLinkPreview: false,
    scrollEnabled: true,
  },
  server: {
    // Keep https scheme so IndexedDB / crypto / motion permission behave as on the web origin.
    iosScheme: 'https',
    androidScheme: 'https',
  },
  plugins: {
    StatusBar: { style: 'DARK', backgroundColor: '#0f172a' },
  },
}

export default config
