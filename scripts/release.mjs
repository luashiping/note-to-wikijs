import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

export function nextVersion(current, request) {
  if (!stable.test(current)) throw new Error('当前版本无效');
  const old = current.split('.').map(Number);
  const index = ['major', 'minor', 'patch'].indexOf(request);
  if (index >= 0) {
    const parts = [...old];
    parts[index]++;
    parts.fill(0, index + 1);
    request = parts.join('.');
  }
  if (!stable.test(request)) throw new Error('请指定 patch、minor、major 或完整版本号');
  const target = request.split('.').map(Number);
  const first = target.findIndex((n, i) => n !== old[i]);
  if (!target.every(Number.isSafeInteger) || first < 0 || target[first] < old[first]) {
    throw new Error('目标版本必须高于当前版本');
  }
  return request;
}

function verify(version) {
  const manifest = json('manifest.json');
  const lock = json('package-lock.json');
  if (!stable.test(version) || [manifest, json('package.json'), lock, lock.packages['']]
    .some(meta => meta.version !== version) ||
    json('versions.json')[version] !== manifest.minAppVersion) {
    throw new Error('标签、插件清单、npm 版本或兼容版本记录不一致');
  }
}

function prepare(current, version) {
  const changes = git('log', '--no-merges', '--format=%s', current + '..HEAD')
    .split('\n').filter(Boolean);
  if (!changes.length) throw new Error('上次发布后没有新的提交');
  const notes = changes.map(subject => '- ' + subject).join('\n');
  const dir = mkdtempSync(join(tmpdir(), 'note-to-wikijs-'));
  git('worktree', 'add', '--detach', dir, 'HEAD');
  const work = (...args) => git('-C', dir, ...args);
  try {
    // npm version 同时更新锁文件，并调用现有的 version-bump.mjs。
    execFileSync('npm', ['version', version, '--no-git-tag-version', '--no-audit'],
      { cwd: dir, stdio: 'inherit' });
    execFileSync(process.execPath, ['scripts/release.mjs', '--verify', version], { cwd: dir });
    const file = join(dir, 'CHANGELOG.md');
    const [title, ...history] = readFileSync(file, 'utf8').split('\n');
    writeFileSync(file, title + '\n\n## ' + version + '\n\n' + notes + '\n' + history.join('\n'));
    work('add', 'package.json', 'package-lock.json', 'manifest.json', 'versions.json', 'CHANGELOG.md');
    work('commit', '-m', '发布 ' + version + ' 版本');
    work('tag', '-a', version, '--cleanup=verbatim', '-m', notes);
    try {
      git('push', '--atomic', 'origin', work('rev-parse', 'HEAD') + ':refs/heads/main', 'refs/tags/' + version);
    } catch (error) {
      work('tag', '-d', version);
      throw error;
    }
    git('merge', '--ff-only', version);
  } finally {
    git('worktree', 'remove', '--force', dir);
  }
}

function release(request) {
  const current = json('package.json').version;
  const version = nextVersion(current, request);
  const web = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  if (web ? process.env.GITHUB_REF !== 'refs/heads/main' : git('branch', '--show-current') !== 'main') {
    throw new Error('请从 main 发版');
  }
  if (git('status', '--porcelain', '--', 'package.json', 'package-lock.json',
    'manifest.json', 'versions.json', 'CHANGELOG.md', 'scripts', 'version-bump.mjs')) {
    throw new Error('请先提交发版文件的修改');
  }
  verify(current);
  git('fetch', 'origin', '--tags', 'main');
  if (git('tag', '--list', version)) {
    // 网页发版在推送后失败时，重跑原任务仍会检出原始提交。
    if (!web || Number(process.env.GITHUB_RUN_ATTEMPT) <= 1 ||
        git('rev-parse', version + '^') !== git('rev-parse', 'HEAD')) {
      throw new Error('版本已存在 ' + version);
    }
    git('merge', '--ff-only', version);
  } else {
    if (git('rev-parse', 'HEAD') !== git('rev-parse', 'FETCH_HEAD')) {
      throw new Error('请先同步本地和远程 main，并推送待发布的提交');
    }
    prepare(current, version);
  }
  verify(version);
  if (web) appendFileSync(process.env.GITHUB_OUTPUT, 'version=' + version + '\n');
  console.log('已推送 ' + version + '，请查看 GitHub Actions 发布结果。');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [request, version] = process.argv.slice(2);
  if (request === '--verify' && version) verify(version);
  else release(request);
}
