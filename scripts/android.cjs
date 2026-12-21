// Windows build using the SDK tools directly, with no network or Gradle required.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { version } = require('../package.json');
const base = path.resolve(__dirname, '..');
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || 'E:/AndroidSdk';
const tools = path.join(sdk, 'build-tools', process.env.ANDROID_BUILD_TOOLS || '36.1.0');
const androidJar = path.join(sdk, 'platforms', process.env.ANDROID_PLATFORM || 'android-36.1', 'android.jar');
const jdk = [process.env.JAVA_HOME, 'E:/AndroidStudio/jbr', 'E:/Android Studio/jbr'].find(
  (home) => home && fs.existsSync(path.join(home, 'bin/javac.exe')),
);
if (!jdk || !fs.existsSync(androidJar) || !fs.existsSync(path.join(tools, 'aapt2.exe'))) {
  throw Error('请配置 JAVA_HOME、ANDROID_HOME、ANDROID_BUILD_TOOLS 及 ANDROID_PLATFORM');
}
if (!/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version)) throw Error('Android 版本须为三段数字，每段最多三位');
// The public version sequence restarted at 0.0.1 after 1.2.0 (1002000).
// Keep the new sequence above every legacy build for in-place upgrades.
const code = 2_000_000 + version.split('.').reduce((num, part) => num * 1000 + Number(part), 0);
const env = path.join(base, 'env');
const signing = path.join(env, 'signing');
const output = path.join(base, 'release', `J-Personal-CP-${version}-android.apk`);
fs.mkdirSync(signing, { recursive: true });
fs.mkdirSync(path.dirname(output), { recursive: true });
const build = fs.mkdtempSync(path.join(env, 'android-'));
const java = (name) => path.join(jdk, 'bin', name + '.exe');
const tool = (name) => path.join(tools, name + '.exe');
const signer = path.join(tools, 'lib/apksigner.jar');
function run(exe, ...args) {
  const result = spawnSync(exe, args, {
    cwd: build,
    stdio: 'inherit',
    env: { ...process.env, JAVA_HOME: jdk },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error('构建失败 ' + path.basename(exe));
}

// Avoid fs.cpSync native crashes on Windows with long Unicode project paths.
function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const item of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, item.name),
      to = path.join(dst, item.name);
    if (item.isDirectory()) copyTree(from, to);
    else if (item.isFile()) fs.copyFileSync(from, to);
  }
}

// Android only supports launcher aliases declared at install time.
function writeLaunchers() {
  const source = path.join(env, 'mbti/android');
  const icons = fs
    .readdirSync(source)
    .filter((f) => /^[ei][ns][tf][jp]_[ei][ns][tf][jp]\.png$/.test(f))
    .sort();
  if (icons.length !== 16 * 16) throw Error('缺少情侣图标，请先运行 npm run build');
  const layers = path.join(build, 'res/drawable-xxxhdpi');
  const adaptive = path.join(build, 'res/mipmap-anydpi-v26');
  fs.mkdirSync(layers, { recursive: true });
  fs.mkdirSync(adaptive, { recursive: true });
  const aliases = icons.map((file) => {
    const key = path.basename(file, '.png');
    const png = fs.readFileSync(path.join(source, file));
    if (
      png.length < 24 ||
      png.toString('hex', 0, 8) !== '89504e470d0a1a0a' ||
      png.readUInt32BE(16) !== 192 ||
      png.readUInt32BE(20) !== 192
    )
      throw Error('情侣图标必须为 192 × 192 PNG 文件 ' + file);
    fs.writeFileSync(path.join(layers, 'cp_' + file), png);
    // The visible area of an adaptive icon is 72 of the 108 dp canvas.
    fs.writeFileSync(
      path.join(adaptive, 'cp_' + key + '.xml'),
      `<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
        <background android:drawable="@android:color/white" />
        <foreground><inset android:drawable="@drawable/cp_${key}" android:inset="16.67%" /></foreground>
      </adaptive-icon>`,
    );
    return `<activity-alias android:name=".CoupleIcon_${key}" android:targetActivity=".LauncherActivity"
            android:enabled="false" android:exported="true" android:icon="@mipmap/cp_${key}">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity-alias>`;
  });
  const template = fs.readFileSync(path.join(base, 'android/AndroidManifest.xml'), 'utf8');
  const marker = '<!-- MBTI_LAUNCHERS -->';
  if (template.split(marker).length !== 2) throw Error('AndroidManifest.xml 中的情侣图标占位符应恰好出现一次');
  fs.writeFileSync(path.join(build, 'AndroidManifest.xml'), template.replace(marker, aliases.join('\n        ')));
}

const sourceDir = path.join(base, 'android/src/cn/goesm/jcp');
const src = fs
  .readdirSync(sourceDir)
  .filter((f) => f.endsWith('.java'))
  .map((f) => path.join(sourceDir, f));
copyTree(path.join(base, 'android/res'), path.join(build, 'res'));
fs.mkdirSync(path.join(build, 'res/mipmap-xxxhdpi'));
fs.copyFileSync(path.join(base, 'assets/icon.png'), path.join(build, 'res/mipmap-xxxhdpi/icon.png'));
writeLaunchers();
copyTree(path.join(base, 'dist'), path.join(build, 'assets'));
if (!fs.existsSync(path.join(build, 'assets/index.html'))) throw Error('缺少 dist/index.html');
run(tool('aapt2'), 'compile', '--dir', 'res', '-o', 'resources.zip');
run(
  tool('aapt2'),
  'link',
  'resources.zip',
  '-o',
  'app.apk',
  '-I',
  androidJar,
  '--manifest',
  'AndroidManifest.xml',
  '--version-code',
  String(code),
  '--version-name',
  version,
  '--java',
  'generated',
);
run(
  java('javac'),
  '-J-Duser.language=en',
  '-Xlint:-options',
  '-encoding',
  'UTF-8',
  '--release',
  '8',
  '-classpath',
  androidJar,
  '-d',
  'classes',
  ...src,
  'generated/cn/goesm/jcp/R.java',
);
run(java('jar'), 'cf', 'app.jar', '-C', 'classes', '.');
run(
  java('java'),
  '-cp',
  path.join(tools, 'lib/d8.jar'),
  'com.android.tools.r8.D8',
  '--lib',
  androidJar,
  '--min-api',
  '26',
  '--output',
  '.',
  'app.jar',
);
// jar emits forward slashes even for nested assets on Windows.
run(java('jar'), 'uf', 'app.apk', 'classes.dex', 'assets');
run(tool('zipalign'), '-f', '4', 'app.apk', 'aligned.apk');

const store = path.join(signing, 'release.jks');
const password = path.join(signing, 'password.txt');
if (!fs.existsSync(store) && !fs.existsSync(password)) {
  fs.writeFileSync(password, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  run(
    java('keytool'),
    '-J-Duser.language=en',
    '-genkeypair',
    '-keystore',
    store,
    '-storepass:file',
    password,
    '-keypass:file',
    password,
    '-alias',
    'release',
    '-keyalg',
    'RSA',
    '-keysize',
    '3072',
    '-validity',
    '10000',
    '-dname',
    'CN=J Personal CP',
  );
}
if (!fs.existsSync(store) || !fs.existsSync(password)) throw Error('请先恢复 env/signing 中的签名文件和密码');
run(
  java('java'),
  '-jar',
  signer,
  'sign',
  '--ks',
  store,
  '--ks-pass',
  'file:' + password,
  '--out',
  'signed.apk',
  'aligned.apk',
);
run(java('java'), '-jar', signer, 'verify', '--verbose', '--print-certs', 'signed.apk');
run(tool('zipalign'), '-c', '4', 'signed.apk');
fs.copyFileSync(path.join(build, 'signed.apk'), output);
console.log('Android', version, 'versionCode', code, output);
