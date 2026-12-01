import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import dns from 'node:dns'
import dnsPromises from 'node:dns/promises'
import { syncBuiltinESMExports } from 'node:module'
const refuse = () => { throw new Error('forbids network') }
globalThis.fetch = refuse
http.get = http.request = https.get = https.request = net.connect = net.createConnection = refuse
net.Socket.prototype.connect = refuse
for (const obj of [dns,dnsPromises]) for(const key of Object.keys(obj)) if (/^(lookup|resolve|reverse)/u.test(key) && typeof obj[key] === 'function') obj[key] = refuse
syncBuiltinESMExports()
