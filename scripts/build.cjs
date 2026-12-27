const fs = require('node:fs');
const { Resvg } = require('@resvg/resvg-js');
const svg = fs.readFileSync('assets/icon.svg');
const png = (w) => new Resvg(svg, { fitTo: { mode: 'width', value: w } }).render().asPng();
fs.writeFileSync('assets/icon.png', png(512));
const sizes = [16, 32, 48, 64, 128, 256],
  images = sizes.map(png);
const { ico, prepareCouples } = require('./couple-icons.cjs');
fs.writeFileSync('assets/icon.ico', ico(images));
prepareCouples();
fs.mkdirSync('dist', { recursive: true });
for (const name of ['icon.svg', 'winter.svg']) fs.copyFileSync('assets/' + name, 'dist/' + name);
for (const name of ['index.html', 'style.css']) fs.copyFileSync('src/' + name, 'dist/' + name);
fs.appendFileSync('dist/style.css', '\n' + fs.readFileSync('src/cloud.css', 'utf8'));
fs.appendFileSync('dist/style.css', '\n' + fs.readFileSync('src/mbti.css', 'utf8'));
fs.appendFileSync('dist/style.css', '\n' + fs.readFileSync('src/memories.css', 'utf8'));
fs.appendFileSync('dist/style.css', '\n' + fs.readFileSync('src/calendar.css', 'utf8'));
fs.appendFileSync('dist/style.css', '\n' + fs.readFileSync('src/plans.css', 'utf8'));
fs.appendFileSync('dist/style.css', '\n' + fs.readFileSync('src/activities.css', 'utf8'));
fs.appendFileSync('dist/style.css', '\n' + fs.readFileSync('src/update.css', 'utf8'));
fs.appendFileSync('dist/style.css', '\n' + fs.readFileSync('src/likes.css', 'utf8'));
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

fs.appendFileSync(
  'dist/THIRD_PARTY_NOTICES.txt',
  '\n\nCouple icon art from 16Personalities / NERIS Analytics Limited. All character rights remain with their respective owners. Layout and palette adapted by J-Persona-Design. Source references: https://github.com/GoesM/J-Persona-Design/blob/db2a470/references/team-sources.json\n',
);
