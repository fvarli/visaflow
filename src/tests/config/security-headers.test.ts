import { describe, it, expect } from 'vitest'
import page from '../../../index.html?raw'

const headers = Object.values(
  import.meta.glob<string>('../../../public/_header*', {
    query: '?raw',
    import: 'default',
    eager: true,
  })
)[0]!
const csp = /Content-Security-Policy: (.*)/.exec(headers)?.[1] ?? ''

describe('the headers the site is published with', () => {
  it('allow the one inline script there is, by its exact hash', async () => {
    // Editing the script in index.html without updating `_headers` would ship a
    // site that flashes the wrong theme for everyone and fails nowhere else.
    const inline = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    expect(inline).toHaveLength(1)
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(inline[0]![1])
    )
    const hash = btoa(String.fromCharCode(...new Uint8Array(digest)))
    expect(csp).toContain(`script-src 'self' 'sha256-${hash}'`)
  })

  it('leave the page no way to send anything anywhere', () => {
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("connect-src 'none'")
    expect(csp).toContain("form-action 'none'")
    expect(csp).not.toMatch(/https?:|\*|unsafe-eval/)
  })

  it('cache only hashed files, never the page that names them', () => {
    // Matching rules are joined, not overridden, so a Cache-Control under `/*`
    // would corrupt the one under `/assets/*`.
    const [everything, assets] = headers.split(/\n(?=\/)/)
    expect(everything).not.toContain('Cache-Control')
    expect(assets).toContain('immutable')
  })
})
