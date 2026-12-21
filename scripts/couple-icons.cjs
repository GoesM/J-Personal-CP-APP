'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Resvg } = require('@resvg/resvg-js');

function render(svg, size) {
  return new Resvg(svg, {
    fitTo: { mode: 'width', value: size },
    font: { loadSystemFonts: false },
  })
    .render()
    .asPng();
}

// Each entry is a complete PNG. ICO encodes the 256 px dimensions as zero.
function ico(pngs) {
  const directory = Buffer.alloc(6 + pngs.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(pngs.length, 4);
  let offset = directory.length;
  pngs.forEach((png, i) => {
    const p = 6 + i * 16;
    directory[p] = png.readUInt32BE(16) % 256;
    directory[p + 1] = png.readUInt32BE(20) % 256;
    directory.writeUInt16LE(1, p + 4);
    directory.writeUInt16LE(32, p + 6);
    directory.writeUInt32LE(png.length, p + 8);
    directory.writeUInt32LE(offset, p + 12);
    offset += png.length;
  });
  return Buffer.concat([directory, ...pngs]);
}

// Start with the full-body poses in the design library. Only the people
// move. The gradient always fills the complete launcher mask.
function launcherSvg(library, male, female, platform) {
  const android = platform === 'android';
  const svg = library.svg(male, female, { close: false, square: android, stars: true });
  const start = svg.indexOf('<ellipse');
  if (start < 0 || !svg.endsWith('</svg>')) throw Error('请核对设计库的全身图标结构');
  const people = svg.slice(start, -6);
  // Leave the lower-left Windows shortcut badge clear of the figures.
  // On Android all 16 poses fit the safe circle inside the adaptive mask.
  const frame = android
    ? 'translate(128 128) scale(.81) translate(-128 -128)'
    : platform === 'windows'
      ? 'translate(128 94) scale(.85) translate(-128 -126)'
      : 'translate(128 128) scale(.98) translate(-128 -126)';
  const heart =
    platform === 'windows'
      ? '<path fill="white" d="M128 229 C121 223 106 214 106 203 A11.5 11.5 0 0 1 128 199 A11.5 11.5 0 0 1 150 203 C150 214 135 223 128 229Z"/>'
      : '';
  return (
    svg.slice(0, start) + '<g id="figures" transform="' + frame + '">' + people + '</g>' + heart + '</svg>'
  );
}

function prepareCouples() {
  const design = path.resolve(process.env.J_COUPLE_DESIGN || '../J人形象设计');
  const entry = path.join(design, 'src/couple-icons.js');
  if (!fs.existsSync(entry))
    throw Error('请将 J-Persona-Design v0.5.0 放在同级的「J人形象设计」目录，或设置 J_COUPLE_DESIGN。');
  const library = require(entry);
  const { types } = library;
  if (
    new Set(types).size !== 16 ||
    types.length !== 16 ||
    types.some((type) => !/^[EI][NS][TF][JP]$/.test(type))
  )
    throw Error('需要包含全部 16 种 MBTI 的情侣素材。');
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  for (const dir of ['dist/mbti', 'env/mbti/windows', 'env/mbti/android'])
    fs.mkdirSync(dir, { recursive: true });
  const digest = createHash('sha256')
    .update(fs.readFileSync(__filename))
    .update(require('@resvg/resvg-js/package.json').version);
  const pairs = [];
  for (const male of types) {
    fs.writeFileSync('dist/mbti/' + male.toLowerCase() + '.svg', library.portraitSvg(male));
    for (const female of types) {
      // The design gallery groups unordered pairs. Always use the ordered renderer.
      const key = (male + '_' + female).toLowerCase();
      const svg = launcherSvg(library, male, female, 'preview');
      if (!svg.includes('<title>' + male + ' × ' + female + '</title>')) throw Error('图标左右顺序异常');
      fs.writeFileSync('dist/mbti/' + key + '.svg', svg);
      // Android applies its own launcher mask. Do not bake a second rounded mask into the artwork.
      const square = launcherSvg(library, male, female, 'android');
      const windows = launcherSvg(library, male, female, 'windows');
      digest.update(svg).update(square).update(windows);
      pairs.push({
        svg: windows,
        square,
        win: 'env/mbti/windows/' + key + '.ico',
        android: 'env/mbti/android/' + key + '.png',
      });
    }
  }
  const fingerprint = digest.digest('hex');
  const marker = 'env/mbti/.build';
  const cached = fs.existsSync(marker) && fs.readFileSync(marker, 'utf8') === fingerprint;
  for (const { svg, square, win, android } of pairs) {
    if (cached && fs.existsSync(win) && fs.existsSync(android)) continue;
    fs.writeFileSync(win, ico(sizes.map((size) => render(svg, size))));
    fs.writeFileSync(android, render(square, 192));
  }
  fs.writeFileSync(marker, fingerprint);
}

module.exports = { ico, prepareCouples, launcherSvg };
