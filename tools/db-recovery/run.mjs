import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFile, writeFile, mkdir, readdir, lstat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'
import { IMAGE, LABEL, assertEnvironment, assertDockerEndpoint, assertOwned, assertDatabase, sha256, schemaModels, rebuildStatus } from './core.mjs'

const tool = fileURLToPath(new URL('.', import.meta.url))
const root = path.resolve(tool, '../..'); const backend = path.join(root, 'apps/backend')
const artifacts = path.join(tool, 'artifacts')
const token = randomBytes(12).toString('hex'); const name = 'db001-' + token
const password = randomBytes(24).toString('base64url'); const user = 'db001_fixture'
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|SSL_CERT_FILE|SSL_CERT_DIR)$/iu.test(key)))
const report = { schemaVersion: 1, baselineRebuild: { status: 'NOT_RUN' }, candidateOnly: { status: 'NOT_RUN' }, checks: [], cleanup: { status: 'NOT_RUN' } }
let ownsNetwork = false; let ownsContainer = false
async function run(command, args, options = {}) {
  const start = performance.now()
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd ?? root, windowsHide: true, env: { ...env, ...options.env }, stdio: ['pipe', 'pipe', 'pipe'] })
    const out = []; const err = []; let size = 0; let killed = false
    const timer = setTimeout(() => { killed = true; child.kill('SIGKILL') }, options.timeout ?? 120_000)
    for (const [stream, target] of [[child.stdout, out], [child.stderr, err]]) stream.on('data', data => {
      size += data.length; if (size > 8 * 1024 * 1024) { killed = true; child.kill('SIGKILL') } else target.push(data)
    })
    child.once('error', () => { clearTimeout(timer); reject(new Error('SUBPROCESS_START_FAILED')) })
    child.once('close', code => { clearTimeout(timer); resolve({ code: killed ? 124 : code, stdout: Buffer.concat(out), stderr: Buffer.concat(err), ms: Math.round(performance.now() - start) }) })
    child.stdin.on('error', () => {})
    child.stdin.end(options.input)
  })
}
const docker = (args, options) => run('docker', args, options)
const text = result => result.stdout.toString('utf8').trim()
function check(name, ok) { report.checks.push({ name, status: ok ? 'PASS' : 'FAIL' }); assert.ok(ok, name) }
async function required(name, result) { check(name, result.code === 0); return result }
async function inspect() {
  const result = await docker(['inspect', name]); assert.equal(result.code, 0, 'OWNED_CONTAINER_MISSING')
  const info = JSON.parse(text(result))[0]; assertOwned(info, token); return info
}
async function sql(db, query, requiredSuccess = true) {
  assertDatabase(db); await inspect()
  const result = await docker(['exec', '-i', '-e', 'PGOPTIONS=-c statement_timeout=10000 -c lock_timeout=3000', name, 'psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', db], { input: query })
  if (requiredSuccess && result.code !== 0) throw new Error('OWNED_DATABASE_SQL_FAILED')
  return result
}
async function prisma(db, args) {
  assertDatabase(db); await inspect()
  return docker(['exec', '-w', '/app/apps/backend', '-e', 'DATABASE_URL', '-e', 'CHECKPOINT_DISABLE=1', name, '/usr/local/bin/node', '/app/apps/backend/node_modules/prisma/build/index.js', ...args], {
    env: { DATABASE_URL: `postgresql://${user}:${password}@127.0.0.1:5432/${db}` },
  })
}
const inventorySql = await readFile(path.join(tool, 'inventory.sql'), 'utf8')
async function inventory(db) { return JSON.parse(text(await sql(db, inventorySql))) }
async function dataDigest(db, tables) {
  const data = {}
  for (const table of tables.filter(t => t !== '_prisma_migrations').sort()) {
    assert.match(table, /^[a-z_]+$/u)
    const result = await sql(db, `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) FROM "${table}" t;`)
    // Hash PostgreSQL's canonical JSONB text, preserving exact BigInt/Decimal
    // digits rather than round-tripping them through JavaScript Number.
    const raw = text(result); data[table] = { count: JSON.parse(raw).length, sha256: sha256(raw) }
  }
  return data
}
try {
  if (process.argv.length !== 2) throw new Error('ARGUMENTS_REFUSED')
  assertEnvironment(process.env)
  for (const filename of [path.join(root, '.env'), path.join(backend, '.env')]) {
    try { await lstat(filename); throw new Error('DOTENV_FILE_REFUSED') } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
  await mkdir(artifacts, { recursive: true })
  const context = await docker(['context', 'inspect']); check('local Docker context available', context.code === 0)
  assertDockerEndpoint(JSON.parse(text(context))[0]?.Endpoints?.docker?.Host)
  const schema = await readFile(path.join(backend, 'prisma/schema.prisma'), 'utf8')
  const models = schemaModels(schema); report.models = models
  report.schemaSha256 = sha256(schema.replaceAll('\r\n', '\n'))
  const migrationRoot = path.join(backend, 'prisma/migrations')
  report.migrations = []
  for (const entry of (await readdir(migrationRoot, { withFileTypes: true })).filter(e => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
    const bytes = await readFile(path.join(migrationRoot, entry.name, 'migration.sql'))
    report.migrations.push({ name: entry.name, bytes: bytes.length, workingTreeSha256: sha256(bytes), normalizedLfSha256: sha256(bytes.toString('utf8').replaceAll('\r\n', '\n')) })
  }
  report.auxiliarySql = []
  for (const filename of (await readdir(path.join(backend, 'prisma'))).filter(n => n.endsWith('.sql')).sort()) {
    report.auxiliarySql.push({ filename, normalizedLfSha256: sha256((await readFile(path.join(backend, 'prisma', filename), 'utf8')).replaceAll('\r\n', '\n')), executedByMigrateDeploy: false })
  }
  const toolImage = JSON.parse(text(await docker(['image', 'inspect', 'yongyu-db001-recovery:test'])))[0]
  check('own tool image is Prisma 7.10.1', toolImage.Config.Labels['io.yongyu.db001.tool'] === 'prisma-7.10.1')
  await required('create owned internal network', await docker(['network', 'create', '--internal', '--label', `${LABEL}=${token}`, name]))
  ownsNetwork = true
  const net = JSON.parse(text(await docker(['network', 'inspect', name])))[0]
  check('network internal and owned', net.Internal === true && net.Labels[LABEL] === token)
  await required('create isolated PostgreSQL', await docker(['create', '--name', name, '--label', `${LABEL}=${token}`, '--network', name,
    '--user', 'postgres', '--read-only', '--memory', '512m', '--cpus', '1', '--pids-limit', '128',
    '--mount', 'type=tmpfs,destination=/var/lib/postgresql,tmpfs-size=268435456,tmpfs-mode=1777', '--tmpfs', '/var/run/postgresql:rw,mode=1777', '--tmpfs', '/tmp:rw,mode=1777',
    '--tmpfs', '/app/apps/backend/generated:rw,uid=999,gid=999,mode=0700',
    '-e', 'POSTGRES_USER', '-e', 'POSTGRES_PASSWORD', '-e', 'POSTGRES_DB=postgres', 'yongyu-db001-recovery:test'],
  { env: { POSTGRES_USER: user, POSTGRES_PASSWORD: password } }))
  ownsContainer = true
  await required('start owned PostgreSQL', await docker(['start', name]))
  const info = await inspect(); const binding = info.NetworkSettings.Ports['5432/tcp'] ?? []
  report.containerBoundaries = { bindings: binding, readOnlyRoot: info.HostConfig.ReadonlyRootfs, mounts: info.Mounts.map(m => ({ type: m.Type, target: m.Destination })) }
  check('no published port and private storage', binding.length === 0 && Object.keys(info.HostConfig.PortBindings ?? {}).length === 0 && info.HostConfig.ReadonlyRootfs && info.Mounts.every(m => m.Type === 'tmpfs'))
  check('bounded resources', info.HostConfig.Memory === 512 * 1024 * 1024 && info.HostConfig.NanoCpus === 1_000_000_000 && info.HostConfig.PidsLimit === 128)
  let ready = false
  for (let i = 0; i < 60; i++) {
    // The image's init-only server listens on Unix sockets. TCP becomes ready
    // only after initialization, avoiding CREATE DATABASE during its shutdown.
    const result = await docker(['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', user, '-d', 'postgres'], { timeout: 5000 })
    if (result.code === 0) { ready = true; break }
    await new Promise(resolve => setTimeout(resolve, 250))
  }
  check('PostgreSQL ready', ready)
  const imageSchema = await docker(['exec', name, 'node', '-e', "const fs=require('fs'),c=require('crypto');process.stdout.write(c.createHash('sha256').update(fs.readFileSync('/app/apps/backend/prisma/schema.prisma','utf8').replaceAll('\\r\\n','\\n')).digest('hex'))"])
  check('image schema matches this checkout', imageSchema.code === 0 && text(imageSchema) === report.schemaSha256)
  const version = await docker(['exec', name, 'node', '-p', "require('/app/apps/backend/node_modules/prisma/package.json').version"])
  check('actual pinned Prisma CLI version', text(version) === '7.10.1')
  // Only our new container and hard-coded databases; never accepts a URL or DB name from argv/env.
  await required('create four independent scratch databases', await docker(['exec', '-i', name, 'psql', '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-U', user, '-d', 'postgres'], {
    input: ['db001_baseline', 'db001_candidate', 'db001_restore', 'db001_corrupt'].map(db => `CREATE DATABASE ${db};`).join('\n'),
  }))
  report.isolation = { image: IMAGE, toolImageId: toolImage.Id, serverVersion: text(await sql('db001_baseline', 'SHOW server_version;')), internalNetwork: true, hostPortPublished: false, prismaHostInsideContainer: '127.0.0.1', privateTmpfs: true, memoryMiB: 512, cpus: 1, pids: 128 }
  const empty = await inventory('db001_baseline'); check('baseline starts empty', empty.tables.length === 0)
  const first = await prisma('db001_baseline', ['migrate', 'deploy'])
  const again = await prisma('db001_baseline', ['migrate', 'deploy'])
  const generated = await prisma('db001_baseline', ['generate'])
  const status = await prisma('db001_baseline', ['migrate', 'status'])
  const drift = await prisma('db001_baseline', ['migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code'])
  const baseline = await inventory('db001_baseline')
  const checksums = JSON.parse(text(await sql('db001_baseline', `SELECT json_agg(json_build_object('name',migration_name,'checksum',checksum,'finished',finished_at IS NOT NULL) ORDER BY migration_name) FROM _prisma_migrations;`)))
  const missingTables = models.filter(m => !baseline.tables.includes(m.table)).map(m => m.table)
  report.baselineRebuild = { status: rebuildStatus(first.code, again.code, drift.code), deployFirstExit: first.code, deployRerunExit: again.code, generateExit: generated.code, migrateStatusExit: status.code, schemaDiffExit: drift.code, missingTables, actualInventory: baseline, migrationChecksums: checksums, timingsMs: { deployFirst: first.ms, deployRerun: again.ms, diff: drift.ms }, currentSchemaCrud: 'BLOCKED', currentSchemaRecovery: 'NOT_RUN' }
  await writeFile(path.join(artifacts, 'baseline-diff.txt'), drift.stdout)
  check('Prisma generate works independently of DB completeness', generated.code === 0)
  check('deployed checksums match unchanged SQL', checksums.every(row => report.migrations.some(m => m.name === row.name && [m.workingTreeSha256, m.normalizedLfSha256].includes(row.checksum))) && checksums.every(row => row.finished))
  const unavailable = await sql('db001_baseline', 'SELECT count(*) FROM works;', false)
  check('baseline actual Work query fails when Work is missing', missingTables.includes('works') ? unavailable.code !== 0 : unavailable.code === 0)

  // Separate experiment: reference SQL for a new empty current-schema DB.
  // This is NOT a migration, a resolve/baseline of an existing DB, or evidence that main rebuilt.
  const reference = await prisma('db001_candidate', ['migrate', 'diff', '--from-empty', '--to-schema', 'prisma/schema.prisma', '--script'])
  check('generate candidate SQL for empty scratch only', reference.code === 0 && reference.stdout.includes('CREATE TABLE'))
  await writeFile(path.join(artifacts, 'candidate-reference.sql'), reference.stdout)
  await sql('db001_candidate', reference.stdout)
  const candidateDiff = await prisma('db001_candidate', ['migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--exit-code'])
  check('candidate DB matches current schema', candidateDiff.code === 0)
  await sql('db001_candidate', await readFile(path.join(tool, 'fixtures.sql')))
  await sql('db001_candidate', await readFile(path.join(tool, 'verify.sql')))
  check('candidate actual CRUD defaults constraints and relations', true)
  const candidate = await inventory('db001_candidate')
  for (const model of models) check('candidate model present: ' + model.model, candidate.tables.includes(model.table))
  const before = await dataDigest('db001_candidate', candidate.tables)
  const dump = await docker(['exec', name, 'pg_dump', '-U', user, '-d', 'db001_candidate', '-Fc', '--no-owner', '--no-acl'])
  check('real custom-format archive generated', dump.code === 0 && dump.stdout.subarray(0, 5).toString() === 'PGDMP')
  const restored = await docker(['exec', '-i', name, 'pg_restore', '-U', user, '-d', 'db001_restore', '--no-owner', '--no-acl', '--exit-on-error', '--single-transaction'], { input: dump.stdout })
  check('real pg_restore into second empty database', restored.code === 0)
  const afterInventory = await inventory('db001_restore'); const after = await dataDigest('db001_restore', afterInventory.tables)
  check('restored schema enums indexes FK and sequences identical', JSON.stringify(candidate) === JSON.stringify(afterInventory))
  check('all row counts and canonical data digests identical', JSON.stringify(before) === JSON.stringify(after))
  await sql('db001_restore', await readFile(path.join(tool, 'verify.sql')))
  check('restored constraints and CRUD still operate', true)
  const corrupt = await docker(['exec', '-i', name, 'pg_restore', '-U', user, '-d', 'db001_corrupt', '--exit-on-error', '--single-transaction'], { input: Buffer.from('intentionally corrupt synthetic archive') })
  check('corrupt archive actually refuses restore', corrupt.code !== 0)
  check('corrupt target remains empty', (await inventory('db001_corrupt')).tables.length === 0)
  const collision = await docker(['exec', '-i', name, 'pg_restore', '-U', user, '-d', 'db001_restore', '--exit-on-error', '--single-transaction'], { input: dump.stdout })
  check('restore into nonempty target fails explicitly', collision.code !== 0)
  check('failed restore preserves existing restored data', JSON.stringify(after) === JSON.stringify(await dataDigest('db001_restore', candidate.tables)))
  report.candidateOnly = { status: 'PASS', notMainRebuild: true, schemaDiffExit: candidateDiff.code, inventory: candidate, data: before, archiveBytes: dump.stdout.length, archiveSha256: sha256(dump.stdout), dumpMs: dump.ms, restoreMs: restored.ms, corruptRestoreExit: corrupt.code, nonemptyRestoreExit: collision.code, noOwnedPostgresSequences: candidate.sequences.length === 0, businessSequence: '9007199254740993', referenceSqlSha256: sha256(reference.stdout) }
} catch (error) {
  report.toolError = error instanceof assert.AssertionError ? 'VERIFICATION_ASSERTION_FAILED' : /^[A-Z_]+$/u.test(error.message ?? '') ? error.message : 'VERIFICATION_FAILED'
  process.exitCode = 1
} finally {
  try {
    if (ownsContainer) { await inspect(); assert.equal((await docker(['rm', '-f', '-v', name])).code, 0) }
    if (ownsNetwork) {
      const n = JSON.parse(text(await docker(['network', 'inspect', name])))[0]
      assert.equal(n.Labels[LABEL], token); assert.equal((await docker(['network', 'rm', name])).code, 0)
    }
    report.cleanup = { status: 'PASS', ownedContainerRemoved: ownsContainer, ownedNetworkRemoved: ownsNetwork, persistentVolumeCreated: false }
  } catch { report.cleanup = { status: 'FAIL' }; process.exitCode = 1 }
  await mkdir(artifacts, { recursive: true })
  await writeFile(path.join(artifacts, 'report.json'), JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify({ baselineRebuild: report.baselineRebuild.status, candidateOnly: report.candidateOnly.status, checks: report.checks.length, failedChecks: report.checks.filter(c => c.status === 'FAIL').map(c => c.name), cleanup: report.cleanup.status, toolError: report.toolError ?? null }))
  if (!process.exitCode && report.baselineRebuild.status !== 'PASS') process.exitCode = 2
}
