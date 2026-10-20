import { describe, expect, it } from 'vitest'
import { authHeaders } from '../lib/api'

describe('API auth header for review/demo servers (native shell + PWA)', () => {
  it('is empty when no password is set (production behind Cloudflare Access)', () => {
    expect(authHeaders('reviewer', '')).toEqual({})
  })
  it('builds a standard HTTP Basic header', () => {
    expect(authHeaders('reviewer', 's3cret')).toEqual({ Authorization: 'Basic cmV2aWV3ZXI6czNjcmV0' })
  })
  it('round-trips non-ASCII passwords through base64', () => {
    const h = authHeaders('reviewer', 'senha-çã')
    const decoded = Buffer.from(h.Authorization.replace('Basic ', ''), 'base64').toString('utf8')
    expect(decoded).toBe('reviewer:senha-çã')
  })
})
