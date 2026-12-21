import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseNotes } from '../src/release-notes.mjs';

test('Markdown 发行说明去掉重复版本标题，保留段落、标题层级、粗体、列表和代码', () => {
  const source = [
    '\uFEFF# J人情侣APP v1.4.0 · 约会计划、月相册和爱称',
    '',
    '**升级前请先备份。** 原有照片和日记可继续使用。',
    '## 这次可以做什么',
    '- **安排约会。** 选择日期。',
    '- **按月翻回忆册。**',
    '',
    '### 安装提示',
    '1. 按[部署手册](https://example.invalid/docs#setup)运行 `manage.py migrate`。',
    '2. 打开 `J人情侣APP.exe`。',
    '',
    '[使用说明](https://example.invalid) · [更新历史](https://example.invalid/history)',
  ].join('\r\n');
  assert.equal(
    releaseNotes(source, '1.4.0'),
    '<p><strong>升级前请先备份。</strong> 原有照片和日记可继续使用。</p>' +
      '<h3>这次可以做什么</h3><ul><li><strong>安排约会。</strong> 选择日期。</li>' +
      '<li><strong>按月翻回忆册。</strong></li></ul>' +
      '<h4>安装提示</h4><ol><li>按部署手册运行 <code>manage.py migrate</code>。</li>' +
      '<li>打开 <code>J人情侣APP.exe</code>。</li></ol><p>使用说明 · 更新历史</p>',
  );
});

test('纯文本的独占行标题、序号、圆点和段落可直接阅读', () => {
  const source =
    '\n【更新说明】\n1. 支持爱称\n2.修复显示\n\n【安装提示】\n• 完整解压\n•保留旧数据\n第一段\n第二段【注意】';
  assert.equal(
    releaseNotes(source, '1.4.1'),
    '<h3>更新说明</h3><ol><li>支持爱称</li><li>修复显示</li></ol>' +
      '<h3>安装提示</h3><ul><li>完整解压</li><li>保留旧数据</li></ul><p>第一段</p><p>第二段【注意】</p>',
  );
  assert.equal(releaseNotes('1.4.1 支持自动更新', '1.4.1'), '<p>1.4.1 支持自动更新</p>');
  assert.equal(
    releaseNotes('\n  # v1.4.1\n# 安装\n#### 其他说明 ###', 'v1.4.1'),
    '<h3>安装</h3><h4>其他说明</h4>',
  );
  assert.equal(releaseNotes('# v1.4.10\n正常升级', '1.4.1'), '<h3>v1.4.10</h3><p>正常升级</p>');
  assert.equal(releaseNotes(null, '1.4.1'), '');
  assert.equal(releaseNotes(' \r\n '), '');
});

test('只输出固定标签，逐处转义 HTML，丢弃链接、图片地址和嵌套括号', () => {
  const source = [
    '## <svg onload="bad()">',
    '【<script>】',
    '- **<img src=x>** & `</code><img>`',
    "1. [**安全** & '链接'](javascript:alert(1))",
    '![图片](https://example.invalid/p_(1)) &lt;script&gt;',
  ].join('\n');
  const html = releaseNotes(source, '<script>');
  assert.equal(
    html,
    '<h3>&lt;svg onload=&quot;bad()&quot;&gt;</h3><h3>&lt;script&gt;</h3>' +
      '<ul><li><strong>&lt;img src=x&gt;</strong> &amp; <code>&lt;/code&gt;&lt;img&gt;</code></li></ul>' +
      '<ol><li><strong>安全</strong> &amp; &apos;链接&apos;</li></ol><p>图片 &amp;lt;script&amp;gt;</p>',
  );
  assert.doesNotMatch(html, /<script|<img|<svg|javascript:|https?:|href=/i);
});

test('常规长说明不在 1500 字符处截断，异常长输入和畸形链接仍有上限', () => {
  const article = ('细节'.repeat(45) + '\n').repeat(60) + '完整结尾';
  assert.ok(releaseNotes(article).endsWith('<p>完整结尾</p>'));
  const huge = '【安全】\n[链接](' + '('.repeat(100000) + 'secret';
  const html = releaseNotes(huge);
  assert.equal(html, '<h3>安全</h3><p>链接</p><p>…（仅显示部分更新说明）</p>');
  assert.ok(releaseNotes('['.repeat(100000)).length < 25000);
  assert.ok(releaseNotes('• 条目\n'.repeat(10000)).endsWith('</ul><p>…（仅显示部分更新说明）</p>'));
});
