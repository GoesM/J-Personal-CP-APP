'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const resedit = require('resedit');
const pkg = require('../package.json');
const { types, pairs } = require('../desktop/couple-icon.cjs');

const root = path.resolve(__dirname, '..');
const runtime = path.dirname(require('electron'));
const release = path.join(root, 'release');
const target = path.join(release, 'windows-' + pkg.version);
const zip = path.join(release, 'J-Personal-CP-' + pkg.version + '-win-x64.zip');
const exeName = pkg.productName + '.exe';

function writeExecutable(output) {
  const exe = resedit.NtExecutable.from(fs.readFileSync(path.join(runtime, 'electron.exe')), {
    ignoreCert: true,
  });
  if (exe.newHeader.fileHeader.machine !== 0x8664) throw Error('需要 Windows x64 版 Electron。');
  const resources = resedit.NtExecutableResource.from(exe);
  const icons = resedit.Data.IconFile.from(fs.readFileSync(path.join(root, 'assets', 'icon.ico')));
  for (const group of resedit.Resource.IconGroupEntry.fromEntries(resources.entries)) {
    resedit.Resource.IconGroupEntry.replaceIconsForResource(
      resources.entries,
      group.id,
      group.lang,
      icons.icons.map((item) => item.data),
    );
  }
  for (const info of resedit.Resource.VersionInfo.fromEntries(resources.entries)) {
    const [major, minor, patch] = pkg.version.split('.').map(Number);
    info.setFileVersion(major, minor, patch, 0, info.lang);
    info.setProductVersion(major, minor, patch, 0, info.lang);
    for (const lang of info.getAllLanguagesForStringValues()) {
      info.setStringValues(lang, {
        FileDescription: pkg.productName,
        ProductName: pkg.productName,
        CompanyName: pkg.author,
        OriginalFilename: exeName,
        InternalName: pkg.name,
      });
    }
    info.outputToResourceEntries(resources.entries);
  }
  resources.outputResource(exe);
  fs.writeFileSync(output, Buffer.from(exe.generate()));
}

function archive(directory, output) {
  // Explicit UTF-8 for the Chinese executable name. Paths are never shell code.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '[System.IO.Compression.ZipFile]::CreateFromDirectory($env:JCP_DIR, $env:JCP_ZIP, [System.IO.Compression.CompressionLevel]::Optimal, $false, [Text.Encoding]::UTF8)',
    '$archive = [System.IO.Compression.ZipFile]::OpenRead($env:JCP_ZIP)',
    'try { if (!$archive.GetEntry($env:JCP_EXE)) { throw "Missing executable" } } finally { $archive.Dispose() }',
  ].join('\n');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    stdio: 'inherit',
    env: { ...process.env, JCP_DIR: directory, JCP_ZIP: output, JCP_EXE: exeName },
  });
}

if (fs.readFileSync(path.join(runtime, 'version'), 'utf8').trim() !== pkg.devDependencies.electron) {
  throw Error('Electron 版本与 package.json 不匹配。');
}
if (fs.existsSync(target) || fs.existsSync(zip)) throw Error('同版本发行包已存在，请先归档或更新版本号。');
fs.mkdirSync(release, { recursive: true });
const stage = fs.mkdtempSync(path.join(release, '.build-'));
const unpacked = path.join(stage, 'win-unpacked');
const appDir = path.join(unpacked, 'resources', 'app');
fs.cpSync(runtime, unpacked, {
  recursive: true,
  filter: (entry) => !['electron.exe', 'default_app.asar'].includes(path.basename(entry)),
});
writeExecutable(path.join(unpacked, exeName));
for (const file of [
  'package.json',
  'desktop/main.cjs',
  'desktop/preload.cjs',
  'desktop/bridge.cjs',
  'desktop/updates.cjs',
  'desktop/couple-icon.cjs',
  'assets/icon.ico',
  'dist/index.html',
  'dist/style.css',
  'dist/app.js',
  'dist/icon.svg',
  'dist/winter.svg',
  'dist/THIRD_PARTY_NOTICES.txt',
  ...[...types, ...pairs].map((key) => 'dist/mbti/' + key + '.svg'),
]) {
  const destination = path.join(appDir, file);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(path.join(root, file), destination);
}
const iconDir = path.join(appDir, 'assets', 'mbti');
fs.mkdirSync(iconDir, { recursive: true });
for (const key of pairs) {
  const name = key + '.ico';
  fs.copyFileSync(path.join(root, 'env', 'mbti', 'windows', name), path.join(iconDir, name));
}
execFileSync(path.join(unpacked, exeName), ['--smoke-test'], {
  windowsHide: true,
  stdio: 'inherit',
  timeout: 60000,
});
archive(unpacked, path.join(stage, 'app.zip'));
fs.renameSync(unpacked, target);
fs.renameSync(path.join(stage, 'app.zip'), zip);
fs.rmdirSync(stage);
console.log(target, zip);
