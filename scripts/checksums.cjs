const { createHash } = require('node:crypto');
const fs = require('node:fs');
const { version } = require('../package.json');
const files = ['android.apk', 'win-x64.zip'].map((suffix) => 'J-Personal-CP-' + version + '-' + suffix);
const lines = files.map(
  (name) =>
    createHash('sha256')
      .update(fs.readFileSync('release/' + name))
      .digest('hex') +
    '  ' +
    name,
);
fs.writeFileSync('release/SHA256SUMS.txt', lines.join('\n') + '\n');
console.log(lines.join('\n'));
