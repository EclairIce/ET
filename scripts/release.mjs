import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const repo = 'EclairIce/ET';
const github = 'https://github.com/' + repo;
const api = 'https://api.github.com/repos/' + repo;
const manifestPath = join(root, 'static/manifest.json');
const output = join(root, 'artifacts/releases');
const zipName = version => 'ED-Tools-' + version + '.zip';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const jsonFile = path => JSON.parse(readFileSync(path, 'utf8'));

export function checkVersion(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)
    || version === '0.0.0' || version.split('.').some(part => Number(part) > 65535)) {
    throw new Error('Use a Chrome version in X.Y.Z format (for example 0.1.2).');
  }
  return version;
}

function projectVersion() {
  const version = checkVersion(jsonFile(manifestPath).version);
  const pkg = jsonFile(join(root, 'package.json'));
  const lock = jsonFile(join(root, 'package-lock.json'));
  if ([pkg.version, lock.version, lock.packages[''].version].some(value => value !== version)) {
    throw new Error('Version mismatch in manifest.json, package.json or package-lock.json.');
  }
  return version;
}

function git(args) {
  return run('git', args);
}

function run(command, args, { inherit = false, env = process.env } = {}) {
  const result = spawnSync(command, args, {
    cwd: root, env, encoding: 'utf8', stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe']
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr?.trim() || command + ' exited with status ' + result.status);
  return result.stdout?.trim();
}

function cleanCommit() {
  if (git(['status', '--porcelain'])) throw new Error('Commit the release changes and start with a clean worktree.');
  return git(['rev-parse', 'HEAD']);
}

function checkedZip(bytes, checksum, version) {
  const digest = sha256(bytes);
  if (checksum.trim() !== digest + '  ' + zipName(version)) throw new Error('The ZIP checksum does not match its SHA-256 file.');
  return digest;
}

function inspectZip(path, version) {
  run('unzip', ['-tq', path]);
  const files = run('unzip', ['-Z', '-1', path]).split('\n');
  if (files.some(file => file.startsWith('/') || file.split('/').includes('..')
    || /\.(?:pem|key|crx|p12|pfx)$/i.test(file)
    || /(?:^|\/)(?:\.git|\.env[^/]*|node_modules|tests|artifacts)(?:\/|$)/.test(file))) {
    throw new Error('The ZIP includes a file that should not be distributed.');
  }
  const manifest = JSON.parse(run('unzip', ['-p', path, 'manifest.json']));
  if (manifest.version !== version || manifest.name !== 'ED Tools') throw new Error('The ZIP manifest does not match ED Tools ' + version);
  for (const file of ['worker.js', 'content.js', 'options.js', 'panel.js', '_locales/en/messages.json', '_locales/zh_CN/messages.json']) {
    if (!files.includes(file)) throw new Error('The ZIP is missing ' + file);
  }
}

function prepared(version, commit) {
  const directory = join(output, version);
  const archive = join(directory, zipName(version));
  const checksum = archive + '.sha256';
  const record = jsonFile(join(directory, 'verified.json'));
  const digest = checkedZip(readFileSync(archive), readFileSync(checksum, 'utf8'), version);
  if (record.commit !== commit || record.version !== version || record.sha256 !== digest) {
    throw new Error('The prepared package does not match this commit. Use a new version for changed content.');
  }
  return { archive, checksum, digest };
}

function prepare() {
  const version = projectVersion();
  const commit = cleanCommit();
  const destination = join(output, version);
  if (existsSync(destination)) {
    console.log('Already verified:', prepared(version, commit).archive);
    return;
  }

  mkdirSync(output, { recursive: true });
  const scratch = mkdtempSync(join(output, '.prepare-'));
  try {
    const packageDir = join(scratch, 'package');
    const extracted = join(scratch, 'extension');
    run('npm', ['test'], { inherit: true });
    run('npm', ['run', 'package:chrome', '--', packageDir], { inherit: true });
    const archive = join(packageDir, zipName(version));
    inspectZip(archive, version);
    run('unzip', ['-q', archive, '-d', extracted]);
    run('npm', ['run', 'test:browser'], { inherit: true, env: { ...process.env, ET_EXTENSION_DIR: extracted } });
    if (cleanCommit() !== commit) throw new Error('The source commit changed during verification.');
    const digest = checkedZip(readFileSync(archive), readFileSync(archive + '.sha256', 'utf8'), version);
    writeFileSync(join(packageDir, 'verified.json'), JSON.stringify({ version, commit, sha256: digest }, null, 2) + '\n');
    renameSync(packageDir, destination);
    console.log('Verified release package:', join(destination, zipName(version)));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function fetchPublic(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(25_000), headers: { 'Cache-Control': 'no-cache' } });
  if (!response.ok) throw new Error('GitHub returned HTTP ' + response.status + ' for ' + url);
  return response;
}

export async function publicRelease(version) {
  const tag = 'v' + checkVersion(version);
  const release = await (await fetchPublic(api + '/releases/tags/' + tag)).json();
  if (release.tag_name !== tag || release.draft || release.prerelease) throw new Error(tag + ' is not a public production release.');
  const name = zipName(version);
  const [zip, checksum] = await Promise.all([name, name + '.sha256'].map(async filename => {
    const url = github + '/releases/download/' + tag + '/' + filename;
    if (!release.assets.some(asset => asset.name === filename && asset.state === 'uploaded' && asset.browser_download_url === url)) {
      throw new Error('Release asset missing: ' + filename);
    }
    return fetchPublic(url);
  }));
  const bytes = Buffer.from(await zip.arrayBuffer());
  const digest = checkedZip(bytes, await checksum.text(), version);
  const scratch = mkdtempSync(join(tmpdir(), 'ed-public-release-'));
  try {
    const archive = join(scratch, name);
    writeFileSync(archive, bytes);
    inspectZip(archive, version);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return { bytes, digest, url: release.html_url };
}

async function verifyGithub(version, expectedDigest) {
  const { digest, url } = await publicRelease(version);
  if (expectedDigest && digest !== expectedDigest) throw new Error('The public ZIP differs from the prepared package.');
  const latest = await fetchPublic(github + '/releases/latest');
  if (latest.url !== url) throw new Error('Latest Release resolves to ' + latest.url + ', expected ' + url);
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const readme = await (await fetchPublic('https://raw.githubusercontent.com/' + repo + '/main/' + file)).text();
    if (!readme.includes('(' + github + '/releases/latest)')) throw new Error(file + ' does not link to Latest Release.');
  }
  console.log('Verified Release, ZIP, SHA-256 and both README download links:', url);
}

async function publishGithub(notesFile) {
  if (!notesFile || !existsSync(resolve(notesFile))) throw new Error('Pass the path to your release notes.');
  const version = projectVersion();
  const tag = 'v' + version;
  const commit = cleanCommit();
  const { archive, checksum, digest } = prepared(version, commit);
  const origin = git(['remote', 'get-url', 'origin']);
  if (origin.replace(/\.git$/, '').toLowerCase().split(/github\.com[:/]/).at(-1) !== repo.toLowerCase()) {
    throw new Error('Set origin to ' + github + ' before publishing.');
  }
  run('gh', ['api', 'repos/' + repo, '--silent']);
  git(['fetch', 'origin', 'main']);
  git(['merge-base', '--is-ancestor', commit, 'FETCH_HEAD']);

  const ref = 'refs/tags/' + tag;
  const remote = new Map(git(['ls-remote', 'origin', ref, ref + '^{}']).split('\n').filter(Boolean)
    .map(line => line.split('\t').reverse()));
  const remoteCommit = remote.get(ref + '^{}') ?? remote.get(ref);
  const local = git(['tag', '--list', tag]);
  if ((remoteCommit && remoteCommit !== commit) || (local && git(['rev-parse', tag + '^{commit}']) !== commit)) {
    throw new Error(tag + ' already points to a different commit.');
  }
  if (!remoteCommit) {
    if (!local) git(['tag', '-a', tag, commit, '-F', resolve(notesFile)]);
    run('git', ['push', 'origin', 'refs/tags/' + tag], { inherit: true });
  }
  let existing;
  try {
    existing = JSON.parse(run('gh', ['release', 'view', tag, '--repo', repo, '--json', 'isDraft']));
  } catch (error) {
    if (!/^release not found$/i.test(error.message.trim())) throw error;
  }
  if (existing?.isDraft) {
    throw new Error('A draft already exists for ' + tag + '. Verify or finish it before retrying.');
  }
  if (!existing) {
    run('gh', ['release', 'create', tag, archive, checksum, '--repo', repo, '--verify-tag',
      '--title', 'ED Tools ' + version, '--notes-file', resolve(notesFile), '--latest'], { inherit: true });
  }
  await verifyGithub(version, digest);
}

const help = 'Usage: npm run release -- [prepare | github <notes.md> | verify <X.Y.Z>]';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [command, arg, extra] = process.argv.slice(2);
    if (extra) throw new Error(help);
    if (!command || command === '--help') console.log(help);
    else if (command === 'sync-version' && !arg) {
      const manifest = readFileSync(manifestPath, 'utf8');
      const version = checkVersion(jsonFile(join(root, 'package.json')).version);
      const updated = manifest.replace(/("version"\s*:\s*)"[0-9.]+"/, '$1' + JSON.stringify(version));
      if (JSON.parse(updated).version !== version) throw new Error('Could not sync the manifest version.');
      writeFileSync(manifestPath, updated);
    } else if (command === 'prepare' && !arg) prepare();
    else if (command === 'github' && arg) await publishGithub(arg);
    else if (command === 'verify' && arg) await verifyGithub(arg);
    else throw new Error(help);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
