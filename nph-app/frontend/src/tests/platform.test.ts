import { describe, expect, it, vi, beforeEach } from 'vitest'

// Capacitor is mocked so the tests can toggle native vs web.
const cap = { native: false, platform: 'web' }
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => cap.native, getPlatform: () => cap.platform },
}))

describe('platform helpers', () => {
  beforeEach(() => { cap.native = false; cap.platform = 'web'; vi.resetModules() })

  it('web build keeps a relative API base even if VITE_API_BASE is set', async () => {
    vi.stubEnv('VITE_API_BASE', 'https://api.example.org/')
    const { defaultApiBase, isNative } = await import('../lib/platform')
    expect(isNative()).toBe(false)
    expect(defaultApiBase()).toBe('')
    vi.unstubAllEnvs()
  })

  it('native build uses VITE_API_BASE (trailing slash stripped)', async () => {
    cap.native = true; cap.platform = 'ios'
    vi.stubEnv('VITE_API_BASE', 'https://nph.example.org/')
    const { defaultApiBase, platformName } = await import('../lib/platform')
    expect(platformName()).toBe('ios')
    expect(defaultApiBase()).toBe('https://nph.example.org')
    vi.unstubAllEnvs()
  })

  it('native build without VITE_API_BASE yields empty base (user must configure the server)', async () => {
    cap.native = true; cap.platform = 'ios'
    vi.stubEnv('VITE_API_BASE', '')
    const { defaultApiBase } = await import('../lib/platform')
    expect(defaultApiBase()).toBe('')
    vi.unstubAllEnvs()
  })

  it('requestPersistentStorage is a safe no-op without navigator.storage', async () => {
    const { requestPersistentStorage } = await import('../lib/platform')
    expect(await requestPersistentStorage()).toBeNull()
  })
})
