'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');

// Exercise the same controller and CSS on both platforms without a network
// connection, real installer, production test switches or a future release.
module.exports = async function updateScreens({ win, js, shot, click }) {
  const bundle = buildSync({
    entryPoints: ['src/update-ui.mjs'],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'testUpdater',
    define: { APP_VERSION: JSON.stringify('1.4.0') },
  }).outputFiles[0].text;
  const notes = fs.readFileSync('release/README.md', 'utf8');
  const long = [
    '# J人情侣APP v1.4.0 · 约会计划、月相册和爱称',
    '**升级前请管理员先备份并迁移私人空间。** 原有设备码、照片和日记可继续使用。',
    '## 这次可以做什么',
    '- **为同一活动安排多次约会。** 活动类型不设日期。在清单或日历点「计划一次」，分别填写日期、同行人和备注。',
    '- **把计划记成回忆。** 点「记一次」可直接记录，正文留空也能保存。选中一条计划写日记后，该计划变为已实现，停止提醒。',
    '- **按月翻回忆册。** 最近的月份排在前面，无日期的内容进入「其他」。首页合照也能按月挑选。',
    '- **设置两人的称呼。** 优先使用爱称，其次使用姓名。',
    '## 安装与升级',
    '1. 按[部署手册](https://example.invalid)备份并运行 `manage.py migrate`。',
    '2. 使用同签名 APK 覆盖安装。',
    '3. 确认版本号，安装后在设置里检查版本。',
    '补充说明。'.repeat(340),
    '说明结束',
  ].join('\r\n');
  const dialog = "document.querySelector('dialog')";
  async function setup(platform, installed, version, body) {
    const name = 'J-Personal-CP-' + version + (platform === 'windows' ? '-win-x64.zip' : '-android.apk');
    const release = {
      tag_name: 'v' + version,
      body,
      assets: [
        { name, size: platform === 'android' ? 5548232 : 175962652, digest: 'sha256:' + 'b'.repeat(64) },
      ],
    };
    await js(`(async()=>{
      ${bundle}
      const dialog=${dialog};
      const mock={opens:0,downloads:[],toast:'',result:{filename:'J-Personal-CP-1.4.0-android (1).apk',installerOpened:true}};
      const call=async (method,args)=>{
        if(method==='openReleases' && args===undefined){
          mock.opens++;
          if(mock.noBrowser)throw Error('browser unavailable');
          return;
        }
        if(method==='latest' && mock.unreachable)throw Error('系统代理连接失败，请检查代理后重试。<img>\\ngithub.com · 系统配置了代理');
        if(method==='latest')return ${JSON.stringify(release)};
        if(method!=='download')throw Error('unexpected call');
        mock.downloads.push(args);
        if(mock.fail)throw Error('安装包校验失败');
        if(mock.wait)await new Promise(resolve=>mock.resume=resolve);
        return mock.result;
      };
      mock.ui=testUpdater.createUpdater({dialog,call,toast:msg=>mock.toast=msg,platform:'${platform}',installed:'${installed}'});
      window.__fixture=mock;
      await mock.ui.check();
    })()`);
  }
  async function layout() {
    const metrics = await js(`(()=>{
      const rect=k=>document.querySelector(k).getBoundingClientRect();
      const text=rect('.update-content'), controls=rect('.update-actions'), title=rect('.update-top');
      const scroller=document.querySelector('.update-content');
      return [text.top>=title.bottom-1, text.bottom<=controls.top+1, text.height>30,
        controls.bottom<=innerHeight, title.top>=0,scroller.scrollWidth<=scroller.clientWidth+1,
        ${dialog}.scrollHeight<=${dialog}.clientHeight+1];
    })()`);
    assert.ok(metrics.every(Boolean), JSON.stringify(metrics));
  }
  const contents = () => js(dialog + '.innerText');
  win.setContentSize(392, 844);
  await setup('android', '1.3.0', '1.4.0', long);
  assert.doesNotMatch(await contents(), /[*]{2}|##|https:|`/);
  assert.match(await contents(), /说明结束/);
  await shot('update-notes');
  await layout();
  win.setContentSize(320, 568);
  await shot('update-small');
  await layout();
  await js("document.querySelector('.update-content').scrollTop=100000");
  assert.ok(await js("document.querySelector('.update-content').scrollTop>0"));
  await layout();
  await js(
    'window.__fixture.wait=true;void window.__fixture.ui.download();void window.__fixture.ui.download()',
  );
  await click('close');
  await js('window.__fixture.ui.check()');
  assert.match(await contents(), /正在准备/);
  await js('window.__fixture.wait=false;window.__fixture.resume()');
  assert.deepEqual(await js('window.__fixture.downloads'), [{ version: '1.4.0', sha256: 'b'.repeat(64) }]);
  await shot('update-ready');
  await layout();
  assert.match(await contents(), /等待安装 v1\.4\.0/);
  assert.match(await contents(), /android \(1\)\.apk/);
  await click('close');
  await js('window.__fixture.ui.check()');
  assert.match(await contents(), /重新打开安装器/);
  await js("window.__fixture.result={filename:'',installerOpened:false};window.__fixture.ui.download()");
  assert.match(await contents(), /仅保存在应用内/);
  assert.match(await contents(), /未能打开安装器/);
  await js('window.__fixture.fail=true;window.__fixture.ui.download()');
  assert.match(await contents(), /校验失败/);
  assert.doesNotMatch(await contents(), /打开发布页/);
  await js('window.__fixture.unreachable=true;window.__fixture.ui.check()');
  assert.doesNotMatch(await contents(), /打开发布页/);
  await js('window.__fixture.ui.openReleases()');
  assert.equal(await js('window.__fixture.opens'), 0);
  await click('close');
  win.setContentSize(1280, 838);
  await setup('windows', '1.4.0', '1.4.1', notes);
  await shot('update-windows');
  await layout();
  assert.match(await contents(), /下载 v1\.4\.1/);
  const actions = () =>
    js("Array.from(document.querySelectorAll('.update-actions button'),b=>b.dataset.action)");
  await js('window.__fixture.unreachable=true;window.__fixture.ui.check()');
  assert.match(await contents(), /系统代理连接失败/);
  assert.match(await contents(), /github\.com · 系统配置了代理/);
  assert.equal(await js("!!document.querySelector('.update-content img')"), false);
  assert.deepEqual(await actions(), ['open-releases', 'updates']);
  assert.match(await contents(), /-win-x64\.zip/);
  await layout();
  await js('window.__fixture.noBrowser=true;window.__fixture.ui.openReleases()');
  assert.match(await contents(), /默认浏览器/);
  await js('window.__fixture.noBrowser=false;window.__fixture.ui.openReleases()');
  assert.doesNotMatch(await contents(), /默认浏览器/);
  assert.equal(await js('window.__fixture.opens'), 2);
  await js('window.__fixture.unreachable=false;window.__fixture.ui.check()');
  await js('window.__fixture.fail=true;window.__fixture.ui.download()');
  assert.match(await contents(), /校验失败/);
  assert.deepEqual(await actions(), ['open-releases', 'download']);
  await shot('update-windows-failed');
  await layout();
  await js('window.__fixture.ui.openReleases()');
  assert.equal(await js('window.__fixture.opens'), 3);
  await js('window.__fixture.fail=false');
  await js(
    "window.__fixture.result='C:/Downloads/J-Personal-CP-1.4.1-win-x64.zip';window.__fixture.ui.download()",
  );
  assert.match(await contents(), /1\.4\.1-win-x64\.zip/);
  assert.deepEqual(await actions(), ['close']);
  await click('close');
  win.setContentSize(392, 844);
  await setup('android', '1.4.1', '1.4.1', notes);
  await shot('update-current');
  await layout();
  assert.match(await contents(), /已是最新版本/);
  assert.equal(await js("!!document.querySelector('.update-actions [data-action=download]')"), false);
  await click('close');
  await js('delete window.__fixture');
  win.setContentSize(1280, 838);
};
