// Signs a release manifest, or generates the key pair used for it.
//
//   node scripts/sign-manifest.mjs --generate keys
//   node scripts/sign-manifest.mjs dist/release/manifest.json keys/update-key.pem
//
// The signature covers exactly { version, url, sha256 } in that order, which is what the
// engine rebuilds before verifying. Put the public key in settings.json as
// updatePublicKey (base64 SPKI) or OCBOT_UPDATE_PUBKEY.

import { generateKeyPairSync, createPrivateKey, sign } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)

if (args[0] === '--generate') {
  const dir = args[1] ?? 'keys'
  mkdirSync(dir, { recursive: true })
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  writeFileSync(join(dir, 'update-key.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }))
  const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  writeFileSync(join(dir, 'update-key.pub'), spki + '\n')
  console.log('private key: ' + join(dir, 'update-key.pem'))
  console.log('public key : ' + join(dir, 'update-key.pub'))
  console.log('updatePublicKey: ' + spki)
  process.exit(0)
}

const [manifestPath, keyPath] = args
if (!manifestPath || !keyPath) {
  console.error('usage: sign-manifest.mjs <manifest.json> <private-key.pem>')
  process.exit(1)
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
const payload = JSON.stringify({
  version: String(manifest.version ?? ''),
  url: String(manifest.url ?? ''),
  sha256: String(manifest.sha256 ?? ''),
})
const key = createPrivateKey(readFileSync(keyPath))
const signature = sign(null, Buffer.from(payload), key).toString('base64')
manifest.signature = signature
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n')
console.log('signed ' + manifestPath)