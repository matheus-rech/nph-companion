// Platform helpers: the same web bundle runs as a PWA (served by the API host) and inside the
// Capacitor iOS shell (assets bundled in the app, API on a remote server).
import { Capacitor } from '@capacitor/core'

/** True inside the Capacitor native shell (iOS/Android), false in a browser / PWA. */
export function isNative(): boolean {
  try { return Capacitor.isNativePlatform() } catch { return false }
}

/** 'ios' | 'android' | 'web' */
export function platformName(): string {
  try { return Capacitor.getPlatform() } catch { return 'web' }
}

/**
 * Default analysis-server URL. In the browser the API shares the page origin, so '' (relative) is
 * right. In the native shell there is no same-origin API, so a build-time default is required:
 * set VITE_API_BASE when building for iOS (see deploy/IOS.md).
 */
export function defaultApiBase(): string {
  const env = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') ?? ''
  return isNative() ? env : ''
}

/**
 * Ask the browser not to evict IndexedDB under storage pressure. Safari deletes site data after
 * 7 days without interaction unless the app is installed or persistence is granted; patient
 * records live only on the phone, so this matters. No-op where unsupported (and inside the
 * native shell, where WKWebView storage is tied to the app).
 */
export async function requestPersistentStorage(): Promise<boolean | null> {
  try {
    const st = navigator.storage
    if (!st?.persist) return null
    if (st.persisted && await st.persisted()) return true
    return await st.persist()
  } catch { return null }
}
