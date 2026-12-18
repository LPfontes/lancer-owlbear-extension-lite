import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { createApiApp } from './app.ts'
import { NodeSqliteLcpRepository } from './db/sqliteAdapter.ts'
import { validateExternalImageUrl } from './routes/proxySecurity.ts'

describe('LCP On-Demand API', () => {
  let repo: NodeSqliteLcpRepository

  beforeEach(async () => {
    repo = new NodeSqliteLcpRepository(':memory:')

    await repo.upsertPack(
      {
        id: 'lancer_core',
        version: '1.0.0',
        name: 'LANCER Core',
        author: 'Massif Press',
        sha256: 'official-sha-1',
        isOfficial: true,
        storagePath: 'official/core',
        itemCount: 3,
        createdAt: new Date().toISOString(),
      },
      [
        {
          packId: 'lancer_core',
          packVersion: '1.0.0',
          category: 'frames',
          itemId: 'mf_caliban',
          name: 'Caliban',
          data: {
            id: 'mf_caliban',
            name: 'Caliban',
            core_system: { integrated: ['mw_flayer_shotgun'] },
          },
        },
        {
          packId: 'lancer_core',
          packVersion: '1.0.0',
          category: 'weapons',
          itemId: 'mw_flayer_shotgun',
          name: 'HHS-075 Flayer Shotgun',
          data: {
            id: 'mw_flayer_shotgun',
            name: 'HHS-075 Flayer Shotgun',
            tags: [{ id: 'tg_knockback', val: 2 }],
          },
        },
        {
          packId: 'lancer_core',
          packVersion: '1.0.0',
          category: 'tags',
          itemId: 'tg_knockback',
          name: 'Knockback {VAL}',
          data: { id: 'tg_knockback', name: 'Knockback {VAL}' },
        },
      ],
      [
        { locale: 'pt', packId: 'lancer_core', itemKey: 'mf_caliban.name', value: 'Caliban' },
        { locale: 'pt', packId: 'lancer_core', itemKey: 'mw_flayer_shotgun.name', value: 'Espingarda Esfoladora HHS-075' },
        { locale: 'pt', packId: 'lancer_core', itemKey: 'tg_knockback.name', value: 'Empurrão {VAL}' },
      ]
    )
  })

  afterEach(() => {
    repo.close()
  })

  it('resolve itens por ID com dependências transitivas (arma integrada + tags) e traduções pt-BR', async () => {
    const app = createApiApp({ repo })
    const res = await app.request('/api/lcp/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ids: ['mf_caliban', 'mw_inexistente'],
        locale: 'pt',
      }),
    })

    expect(res.status).toBe(200)
    const json = (await res.json()) as {
      items: Array<{ itemId: string }>
      translations: Record<string, string>
      unresolvedIds: string[]
    }

    const ids = json.items.map(i => i.itemId)
    expect(ids).toContain('mf_caliban')
    expect(ids).toContain('mw_flayer_shotgun') // resolvido transitivamente!
    expect(json.unresolvedIds).toEqual(['mw_inexistente'])
    expect(json.translations['mw_flayer_shotgun.name']).toBe('Espingarda Esfoladora HHS-075')
  })

  it('permite upload público de .lcp, sanitiza XSS, deduplica por sha256 e bloqueia sobrescrita de pack oficial', async () => {
    const app = createApiApp({ repo })

    const homebrewZip = zipSync({
      'lcp_manifest.json': strToU8(
        JSON.stringify({
          name: 'Homebrew Pack',
          item_prefix: 'hb_test',
          version: '1.0.0',
          author: 'Comunidade',
        })
      ),
      'weapons.json': strToU8(
        JSON.stringify([
          {
            id: 'hb_rifle',
            name: 'Rifle <script>alert(1)</script>Tático',
            effect: '<p onclick="evil()">Causa dano</p>',
          },
        ])
      ),
    })

    // 1º upload → 201
    const res1 = await app.request('/api/lcp/ingest', {
      method: 'POST',
      body: homebrewZip,
    })
    expect(res1.status).toBe(201)
    const body1 = (await res1.json()) as { ok: boolean; deduplicated: boolean; pack: { itemCount: number } }
    expect(body1.ok).toBe(true)
    expect(body1.deduplicated).toBe(false)
    expect(body1.pack.itemCount).toBe(1)

    // 2º upload idêntico → deduplicado (200)
    const res2 = await app.request('/api/lcp/ingest', {
      method: 'POST',
      body: homebrewZip,
    })
    expect(res2.status).toBe(200)
    const body2 = (await res2.json()) as { deduplicated: boolean }
    expect(body2.deduplicated).toBe(true)

    // Confere sanitização XSS ao resolver o item
    const resResolve = await app.request('/api/lcp/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: ['hb_rifle'] }),
    })
    const resolved = (await resResolve.json()) as { items: Array<{ data: { name: string; effect: string } }> }
    expect(resolved.items[0].data.name).toBe('Rifle Tático')
    expect(resolved.items[0].data.effect).not.toContain('onclick')

    // Tentativa de sobrescrever pacote oficial → 403
    const evilOfficialZip = zipSync({
      'lcp_manifest.json': strToU8(
        JSON.stringify({ name: 'Fake Core', item_prefix: 'lancer_core', version: '9.9.9' })
      ),
    })
    const resOfficial = await app.request('/api/lcp/ingest', {
      method: 'POST',
      body: evilOfficialZip,
    })
    expect(resOfficial.status).toBe(403)
  })

  it('bloqueia hosts privados/metadados no proxy de imagem (anti-SSRF)', () => {
    expect(() => validateExternalImageUrl('http://127.0.0.1/a.png')).toThrow()
    expect(() => validateExternalImageUrl('http://169.254.169.254/latest/meta-data')).toThrow()
    expect(() => validateExternalImageUrl('http://192.168.1.5/token.png')).toThrow()
    expect(() => validateExternalImageUrl('file:///etc/passwd')).toThrow()
    expect(validateExternalImageUrl('https://8.8.8.8/token.png').href).toBe('https://8.8.8.8/token.png')
  })

  it('resolve ShareCode COMP/CON v3 (/v3/code -> CloudFront JSON) e fallback v2 (presigned)', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.includes('/v3/code?') && url.includes('A1ZUAOE8SMKE')) {
        return new Response(JSON.stringify([{ uri: 'user-1/savedata_Pilot_123.json', code: 'A1ZUAOE8SMKE' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url === 'https://bucket.example/user-1/savedata_Pilot_123.json') {
        return new Response(JSON.stringify({ itemType: 'pilot', id: 'p-v3', callsign: 'NULL' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes('/v3/code?') && url.includes('LEGACYV2')) {
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      if (url.includes('/share?code=LEGACYV2')) {
        return new Response(JSON.stringify({ presigned: 'https://s3.example/legacy.json' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url === 'https://s3.example/legacy.json') {
        return new Response(JSON.stringify({ id: 'p-v2', callsign: 'VANGUARD' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response('Not found', { status: 404 })
    })

    try {
      const app = createApiApp({
        repo,
        compconShareApiBase: 'https://api.compcon.example',
        compconShareBucketBase: 'https://bucket.example',
        compconShareApiKey: 'test-key',
      })

      const resV3 = await app.request('/api/share/A1ZUAOE8SMKE')
      expect(resV3.status).toBe(200)
      const dataV3 = (await resV3.json()) as { callsign: string }
      expect(dataV3.callsign).toBe('NULL')

      const resV2 = await app.request('/api/share/LEGACYV2')
      expect(resV2.status).toBe(200)
      const dataV2 = (await resV2.json()) as { callsign: string }
      expect(dataV2.callsign).toBe('VANGUARD')
    } finally {
      fetchMock.mockRestore()
    }
  })
})
