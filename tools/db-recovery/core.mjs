import { createHash } from 'node:crypto'

export const IMAGE = 'postgres@sha256:3a82e1f56c8f0f5616a11103ac3d47e632c3938698946a7ad26da0df1334744a'
export const LABEL = 'io.yongyu.db001'
export function assertEnvironment(env) {
  for (const key of ['DATABASE_URL', 'DIRECT_URL', 'SHADOW_DATABASE_URL', 'PGHOST', 'PGSERVICE', 'PGSERVICEFILE']) {
    if (env[key]) throw new Error('EXTERNAL_DATABASE_CONFIGURATION_REFUSED')
  }
}
export function assertDockerEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !/^(?:unix:\/\/\/|npipe:\/\/)/u.test(endpoint)) throw new Error('REMOTE_DOCKER_REFUSED')
}
export function assertOwned(info, token) {
  if (!token || info?.Config?.Labels?.[LABEL] !== token) throw new Error('RESOURCE_OWNERSHIP_MISMATCH')
}
export function assertDatabase(name) {
  if (!['db001_baseline', 'db001_candidate', 'db001_restore', 'db001_corrupt'].includes(name)) throw new Error('DATABASE_NOT_OWNED')
}
export function sha256(value) { return createHash('sha256').update(value).digest('hex') }
export function schemaModels(schema) {
  return [...schema.matchAll(/^model\s+(\w+)\s+\{([\s\S]*?)^\}/gmu)].map(match => ({
    model: match[1], table: match[2].match(/@@map\("([^"\n]+)"\)/u)?.[1] ?? match[1],
  })).sort((a, b) => a.table.localeCompare(b.table, 'en'))
}
export function rebuildStatus(deploy, rerun, drift) {
  return deploy === 0 && rerun === 0 && drift === 0 ? 'PASS' : 'BLOCKED'
}
