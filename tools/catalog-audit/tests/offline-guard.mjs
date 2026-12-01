import { createRequire, syncBuiltinESMExports } from 'node:module'
const require = createRequire(import.meta.url)
const denied = () => { throw new Error('Catalog audit test forbids network access') }
for (const [name, methods] of [
  ['node:http', ['request', 'get']], ['node:https', ['request', 'get']],
  ['node:net', ['connect', 'createConnection']], ['node:tls', ['connect']],
  ['node:dgram', ['createSocket']], ['node:dns', ['lookup', 'resolve']],
]) for (const method of methods) require(name)[method] = denied
const dns = require('node:dns/promises'); dns.lookup = denied; dns.resolve = denied
globalThis.fetch = denied
syncBuiltinESMExports()
