import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'
// eslint-disable-next-line test/no-import-node-test -- Packaging scripts are tested with node --test.
import { test } from 'node:test'

test('signs both catalogs, verifies without private key and rejects tampering and unrelated keys', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'market-sign-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const market = join(root, 'catalog/v1')
  const scripts = join(root, 'packaging/market')
  const trust = join(root, 'apps/buddy/platform/extensions')
  await Promise.all([market, scripts, trust].map(path => mkdir(path, { recursive: true })))
  await mkdir(join(root, 'packaging/shared'))
  for (const file of ['market/sign.mjs', 'shared/cli-output.mjs'])
    await writeFile(join(root, 'packaging', file), await readFile(join(import.meta.dirname, '..', file)))
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const key = join(root, 'test.pem')
  await writeFile(key, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 })
  await writeFile(join(trust, 'marketTrust.json'), JSON.stringify({ publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }))
  await writeFile(join(market, 'index.json'), '{"schemaVersion":1,"plugins":[]}')
  await writeFile(join(market, 'packs.json'), '{"schemaVersion":1,"packs":[]}')
  const run = (...args) => execFileSync(process.execPath, [join(scripts, 'sign.mjs'), ...args], {
    env: { ...process.env, XTLAW_MARKET_DIR: root, XTLAW_MARKET_SIGNING_KEY: key },
    stdio: 'pipe',
  })
  run()
  await rm(key)
  run('--check')
  await writeFile(join(market, 'packs.json'), '{"schemaVersion":1,"packs":[]}\n')
  assert.throws(() => run('--check'), /Invalid signature: packs.json/)
  await writeFile(key, generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 })
  assert.throws(() => run(), /Signing key does not match/)
})
