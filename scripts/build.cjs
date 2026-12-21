const fs = require('node:fs');
const { Resvg } = require('@resvg/resvg-js');
const svg = fs.readFileSync('assets/icon.svg');
const png = (w) => new Resvg(svg, { fitTo: { mode: 'width', value: w } }).render().asPng();
fs.writeFileSync('assets/icon.png', png(512));
const sizes = [16, 32, 48, 64, 128, 256],
  images = sizes.map(png);
const header = Buffer.alloc(6 + 16 * sizes.length);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
let offset = header.length;
images.forEach((img, i) => {
  const p = 6 + i * 16;
  header[p] = header[p + 1] = sizes[i] % 256;
  header.writeUInt16LE(1, p + 4);
  header.writeUInt16LE(32, p + 6);
  header.writeUInt32LE(img.length, p + 8);
  header.writeUInt32LE(offset, p + 12);
  offset += img.length;
});
fs.writeFileSync('assets/icon.ico', Buffer.concat([header, ...images]));
fs.mkdirSync('dist', { recursive: true });
for (const name of ['icon.svg', 'winter.svg']) fs.copyFileSync('assets/' + name, 'dist/' + name);
for (const name of ['index.html', 'style.css']) fs.copyFileSync('src/' + name, 'dist/' + name);
fs.appendFileSync('dist/style.css', '\n' + fs.readFileSync('src/cloud.css', 'utf8'));
require('esbuild').buildSync({
  entryPoints: ['src/app.mjs'],
  bundle: true,
  outfile: 'dist/app.js',
  platform: 'browser',
  target: 'chrome100',
  define: { APP_VERSION: JSON.stringify(require('../package.json').version) },
});
fs.writeFileSync(
  'dist/THIRD_PARTY_NOTICES.txt',
  ['lucide', 'lunar-javascript']
    .map((n) => n + '\n' + fs.readFileSync('node_modules/' + n + '/LICENSE', 'utf8'))
    .join('\n\n'),
);
