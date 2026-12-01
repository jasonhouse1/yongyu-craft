import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assertEnvironment, assertDockerEndpoint, assertOwned, assertDatabase, LABEL, schemaModels, rebuildStatus } from './core.mjs'
for (const key of ['DATABASE_URL','DIRECT_URL','SHADOW_DATABASE_URL','PGHOST','PGSERVICE','PGSERVICEFILE']) test('external DB configuration rejected: '+key, () => {
  assert.throws(() => assertEnvironment({ [key]: 'fictional-external-value' }), /REFUSED/)
})
test('empty host environment allowed', () => assert.doesNotThrow(() => assertEnvironment({})))
test('only local Docker transports allowed', () => {
  for (const s of ['unix:///var/run/docker.sock','npipe:////./pipe/docker_engine']) assert.doesNotThrow(() => assertDockerEndpoint(s))
  for (const s of ['tcp://remote.invalid:2375','ssh://remote.invalid','',undefined]) assert.throws(() => assertDockerEndpoint(s))
})
test('cleanup requires exact random ownership label', () => {
  assert.doesNotThrow(() => assertOwned({Config:{Labels:{[LABEL]:'fixture'}}},'fixture'))
  for (const x of [{},{Config:{Labels:{[LABEL]:'other'}}}]) assert.throws(() => assertOwned(x,'fixture'))
})
test('only four owned database identities permitted', () => {
  assert.doesNotThrow(() => assertDatabase('db001_baseline'))
  for(const x of ['postgres','production','db001_other','db001_baseline;DROP DATABASE other']) assert.throws(() => assertDatabase(x))
})
test('schema model table mapping is explicit', () => assert.deepEqual(schemaModels('model Work {\n id String @id\n @@map("works")\n}\n'),[{model:'Work',table:'works'}]))
test('deploy success and status success cannot substitute for no drift', () => {
  assert.equal(rebuildStatus(0,0,2),'BLOCKED'); assert.equal(rebuildStatus(0,0,1),'BLOCKED'); assert.equal(rebuildStatus(1,0,0),'BLOCKED'); assert.equal(rebuildStatus(0,0,0),'PASS')
})
