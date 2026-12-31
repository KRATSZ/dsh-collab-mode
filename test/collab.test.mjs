import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('install the packed preset in a clean DSH 0.4 Web profile and restore it', t => {
  const temp = mkdtempSync(join(tmpdir(), 'collab-test-'))
  t.after(() => rmSync(temp, { recursive: true, force: true }))
  const options = {
    cwd: join(import.meta.dirname, '..'),
    encoding: 'utf8',
    env: { ...process.env, DSH_HOME: temp },
    timeout: 90000,
  }
  const dsh = (...args) => execFileSync('dsh', args, options)
  assert.match(dsh('--version'), /^0\.4\./)
  const dump = () => dsh('--profile', 'web', '--dump-config')
  const before = dump()
  // Stop before package operations if this launcher does not honor DSH_HOME.
  assert.ok(existsSync(join(temp, 'profiles/web/package.json')))
  const [pack] = JSON.parse(execFileSync(process.execPath, [
    process.env.npm_execpath, 'pack', '--json', '--ignore-scripts', '--pack-destination', temp,
  ], options))
  assert.deepEqual(pack.files.map(f => f.path).sort(), [
    'LICENSE', 'README.md', 'cordis.patch.yml', 'docs/WHY.md', 'neon/README.md',
    'neon/catalog.mjs', 'neon/client.js', 'neon/commander.mjs', 'neon/index.mjs',
    'neon/models.mjs', 'neon/permissions.mjs', 'neon/team.mjs', 'package.json',
  ])
  dsh('plugin', '--profile', 'web', 'add', '-w', join(temp, pack.filename), '--offline', '--ignore-scripts')
  const after = dump()
  assert.ok(after.startsWith(before), 'installation changed another preset')
  const added = after.slice(before.length)
  assert.deepEqual(added.match(/^- id: .+$/gm), ['- id: collab-models', '- id: preset-collab'])
  assert.match(added, /^    id: collab$/m)
  assert.match(added, /有进展或有可验证的新办法就继续/)
  assert.doesNotMatch(added, /连续两轮|defaultMaxGoalRounds:|maxActiveSubagents:/)
  assert.match(added, /dsh-tool-registry-native/)
  const allowed = added.split('allow:')[1].split('      - id:')[0]
  assert.match(allowed, /\bsubagent_codex\b/)
  assert.match(allowed, /\bsubagent_fallback\b/)
  assert.doesNotMatch(allowed, /cua_run_code|plugin_manager/)
  assert.match(added, /toolName: subagent_fallback/)
  assert.match(added, /provider: deepseek-official\s+model: deepseek-flash/)
  assert.doesNotMatch(added, /codex-native|toolName: subagent_codex|permissionMode:|running\s*>|timeout_ms:/)
  dsh('plugin', '--profile', 'web', 'remove', '-w', 'dsh-collab-mode')
  assert.equal(dump(), before)
})

// Downloads the optional official plugin and Codex. No model or account is needed.
if (process.env.DSH_TEST_ASTRA63 === '1') {
  test('install 6.3 in a separate profile and preserve it on retry', t => {
    const home = mkdtempSync(join(tmpdir(), 'collab 6.3-'))
    t.after(() => rmSync(home, { recursive: true, force: true }))
    const options = {
      cwd: join(import.meta.dirname, '..'),
      env: { ...process.env, DSH_HOME: home },
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 180000,
    }
    const dump = name => execFileSync('dsh', ['--profile', name, '--dump-config'], options)
    const web = dump('web')
    assert.ok(existsSync(join(home, 'profiles/web/package.json')))
    const setup = () => execFileSync('sh', ['scripts/setup-astra63.sh'], options)
    assert.match(setup(), /codex-cli 0\.180\.0/)
    const profile = 'collab-astra63'
    const config = dump(profile)
    assert.match(config, /selectedDefault: collab/)
    assert.match(config, /model: gpt-6\.3-astra\s+permissionMode: approve-for-me/)
    assert.equal(config.match(/^- id: preset-collab$/gm)?.length, 1)
    const patch = join(home, 'profiles', profile, 'cordis.patch.yml')
    const previous = readFileSync(patch, 'utf8')
    assert.throws(setup, /保留已有配置/)
    assert.equal(readFileSync(patch, 'utf8'), previous)
    assert.equal(dump('web'), web)
  })
}

test('preserves failed setups, allows retry and excludes a second installer', t => {
  const home = mkdtempSync(join(tmpdir(), 'collab retry-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, 'profiles/collab-astra63')
  const env = { ...process.env, DSH_HOME: home, PATH: `${home}:${process.env.PATH}`, FAIL: '1' }
  const setup = () => execFileSync('sh', ['scripts/setup-astra63.sh'], {
    cwd: join(import.meta.dirname, '..'), env, encoding: 'utf8', stdio: 'pipe',
  })
  writeFileSync(join(home, 'npm'), '#!/bin/sh\necho preset.tgz\n', { mode: 0o755 })
  writeFileSync(join(home, 'dsh'), `#!/bin/sh
set -eu
case "$1" in
  --version) echo 0.4.0-rc.1 ;;
  --profile)
    # A second installer must be refused even before DSH writes its first file.
    if [ "$FAIL" = 0 ] && [ "\${3:-}" = --from-default-profile ]; then
      if FAIL=1 sh scripts/setup-astra63.sh 2>"$DSH_HOME/second.log"; then exit 43; fi
      grep -q '保留已有配置' "$DSH_HOME/second.log" || exit 44
    fi
    mkdir -p "$DSH_HOME/profiles/$2" ;;
  plugin)
    [ "$FAIL" = 0 ] || exit 42
    bin="$DSH_HOME/profiles/$3/node_modules/.bin"
    mkdir -p "$bin"
    printf '%s\\n' '#!/bin/sh' 'echo codex-cli 0.180.0' > "$bin/codex"
    chmod +x "$bin/codex" ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 })
  for (const suffix of ['.failed', '.failed.1']) {
    assert.throws(setup, { status: 42 })
    assert.ok(existsSync(join(dir + suffix, 'pnpm-workspace.yaml')))
    assert.ok(!existsSync(dir))
  }
  env.FAIL = '0'
  assert.match(setup(), /codex-cli 0\.180\.0/)
  assert.throws(setup, /保留已有配置/)
  assert.ok(existsSync(join(dir, 'cordis.patch.yml')))
})
