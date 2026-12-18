import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nextVersion } from '../scripts/release.mjs';

test('版本递增和无效版本检查', () => {
  for (const [input, expected] of Object.entries({
    patch: '1.2.10', minor: '1.3.0', major: '2.0.0', '1.10.0': '1.10.0'
  })) assert.equal(nextVersion('1.2.9', input), expected);
  for (const input of ['1.2.9', '1.2.8', 'v1.2.10', '01.3.0', '1.3.0-beta', '', '--help']) {
    assert.throws(() => nextVersion('1.2.9', input));
  }
});

test('本地与网页发版、重复保护及原任务重试', t => {
  const root = mkdtempSync(join(tmpdir(), 'release-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, 'repo');
  const env = { ...process.env, GITHUB_EVENT_NAME: '', GITHUB_OUTPUT: join(root, 'output'),
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' };
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd, env, stdio: 'pipe', encoding: 'utf8' }).trim();
  const git = (...args) => run('git', ...args);
  const release = input => run('npm', 'run', 'release', '--', input);
  for (const name of ['scripts/release.mjs', 'package.json', 'package-lock.json',
    'version-bump.mjs', 'manifest.json', 'versions.json', 'CHANGELOG.md']) {
    cpSync(name, join(cwd, name));
  }
  git('init', '-q', '-b', 'main');
  git('init', '-q', '--bare', '../remote.git');
  git('remote', 'add', 'origin', '../remote.git');
  git('add', '.');
  git('commit', '-qm', '初始版本');
  const current = JSON.parse(git('show', 'HEAD:package.json')).version;
  git('tag', current);
  const patch = nextVersion(current, 'patch');
  const minor = nextVersion(patch, 'minor');
  git('commit', '-qm', '修复图片路径', '--allow-empty');
  git('push', 'origin', 'main', '--tags');
  writeFileSync(join(cwd, 'private.txt'), 'untracked');
  release('patch');
  assert.equal(git('rev-parse', 'HEAD'), git('rev-parse', patch + '^{}'));
  assert.match(git('show', 'HEAD:CHANGELOG.md'), /修复图片路径/);
  assert.equal(git('status', '--porcelain'), '?? private.txt');
  assert.throws(() => release(patch));
  assert.throws(() => release('minor'));
  git('commit', '-qm', '添加功能', '--allow-empty');
  git('push', 'origin', 'main');
  const original = git('rev-parse', 'HEAD');
  git('checkout', '--detach', original);
  Object.assign(env, { GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/main',
    GITHUB_RUN_ATTEMPT: '1' });
  release(minor);
  assert.equal(readFileSync(env.GITHUB_OUTPUT, 'utf8').trim(), 'version=' + minor);
  const published = git('rev-parse', 'HEAD');
  git('checkout', '--detach', original);
  assert.throws(() => release(minor));
  env.GITHUB_RUN_ATTEMPT = '2';
  release(minor);
  assert.equal(git('rev-parse', 'HEAD'), published);
  assert.equal(git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0], published);
});
