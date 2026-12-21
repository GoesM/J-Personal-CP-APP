import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { Resvg } from '@resvg/resvg-js';
import { launcherSvg } from '../scripts/couple-icons.cjs';

const require = createRequire(import.meta.url);
const library = require(path.resolve(process.env.J_COUPLE_DESIGN || '../J人形象设计', 'src/couple-icons.js'));

test('256 个配对均使用全身姿态，保留左右顺序', () => {
  for (const male of library.types)
    for (const female of library.types) {
      for (const platform of ['windows', 'android', 'preview']) {
        const art = launcherSvg(library, male, female, platform);
        assert.ok(art.includes('<title>' + male + ' × ' + female + '</title>'));
        assert.equal(art.match(/<ellipse /g).length, 2);
        assert.ok(!art.includes('clip-path='));
      }
    }
});

test('逐像素检查左右 16 种全身姿态避开快捷方式角标和圆形遮罩', () => {
  // Every pose is positioned independently, with the right side mirrored.
  for (const type of library.types)
    for (const platform of ['windows', 'android', 'preview']) {
      const art = launcherSvg(library, type, type, platform);
      const layer = art
        .slice(art.indexOf('<g id="figures"'))
        .split('<path fill="white"')[0]
        .replace('</svg>', '')
        .replace(/<ellipse [^>]*>/g, '');
      const probe =
        '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="-32 -32 320 320">' +
        layer +
        '</svg>';
      const pixels = new Resvg(probe).render().pixels;
      let count = 0;
      for (let i = 0; i < 320 * 320; i++) {
        if (pixels[i * 4 + 3] < 16) continue;
        count++;
        const x = (i % 320) - 32,
          y = Math.floor(i / 320) - 32;
        if (platform === 'android') assert.ok(Math.hypot(x - 128, y - 128) <= 117, type + ' 圆形安全区');
        else {
          assert.ok(
            Math.hypot(Math.max(0, Math.abs(x - 128) - 73), Math.max(0, Math.abs(y - 128) - 73)) <= 55,
            type + ' 圆角',
          );
          if (platform === 'windows') assert.ok(x >= 80 || y < 176, type + ' 角标');
        }
      }
      assert.ok(count > 8000);
    }
});
