import { Buffer } from 'node:buffer'
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { writeOutput } from '../shared/cli-output.mjs'

async function main() {
  // Detached binary signatures keep existing clients' strict JSON schemas compatible.
  const trust = JSON.parse(await readFile(new URL('../../apps/buddy/platform/extensions/marketTrust.json', import.meta.url), 'utf8'))
  const publicKey = createPublicKey({ key: Buffer.from(trust.publicKey, 'base64'), type: 'spki', format: 'der' })
  const root = resolve(process.env.XTLAW_MARKET_DIR ?? join(import.meta.dirname, '../../../xtlaw-market'), 'catalog/v1')
  const check = process.argv.includes('--check')
  const keyPath = process.env.XTLAW_MARKET_SIGNING_KEY ?? join(homedir(), '.config/xtlaw-market/catalog-v1.pem')
  const privateKey = check ? null : createPrivateKey(await readFile(keyPath))
  if (privateKey && !createPublicKey(privateKey).equals(publicKey))
    throw new Error('Signing key does not match the XTLaw market public key')

  const files = await Promise.all(['index.json', 'packs.json'].map(async (name) => {
    const path = join(root, name)
    const bytes = await readFile(path)
    const json = JSON.parse(bytes.toString('utf8'))
    if (json.schemaVersion !== 1 || !Array.isArray(name === 'index.json' ? json.plugins : json.packs))
      throw new Error(`Invalid market file: ${name}`)
    const signature = privateKey ? sign(null, bytes, privateKey) : await readFile(`${path}.sig`)
    if (!verify(null, bytes, publicKey, signature))
      throw new Error(`Invalid signature: ${name}`)
    return { path, signature }
  }))
  if (!check) {
    for (const { path, signature } of files) {
      const temp = `${path}.sig.${process.pid}.tmp`
      await writeFile(temp, signature, { flag: 'wx' })
      await rename(temp, `${path}.sig`)
    }
  }
  writeOutput(check ? 'Verified both market signatures.' : 'Signed index.json and packs.json. Publish both .sig files with their JSON files.')
}

void main()
