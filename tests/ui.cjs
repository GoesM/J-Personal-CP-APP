const fs = require('node:fs');
const assert = require('node:assert/strict');
const fakeCloud = require('./fake-cloud.cjs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async (win, app) => {
  const wc = win.webContents;
  const js = (str) => wc.executeJavaScript(str);
  const readCloud = () => js("window.cp.invoke('cloudRead')");
  const until = async (condition) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await js(condition)) return;
      await wait(50);
    }
    throw Error('UI 超时，等待 ' + condition);
  };
  const visible = (selector) => until(`!!document.querySelector(${JSON.stringify(selector)})`);
  const dismissed = () => until("!document.querySelector('dialog[open]')");
  wc.on('console-message', (e) => console.log('browser', e.message));
  const click = async (a, id = '') => {
    const key = a.startsWith('@')
      ? '[data-cloud="' + a.slice(1) + '"]'
      : '[data-action="' + a + '"]' + (id ? '[data-id="' + id + '"]' : '');
    await js(
      `(()=>{const scope=document.querySelector('dialog[open]')||document,el=scope.querySelector('${key}');if(!el)throw Error('missing ${key}');el.click()})()`,
    );
    await wait(70);
  };
  const fill = async (data, expected = '') => {
    await js(
      `(()=>{const form=document.querySelector('dialog form');for(const [k,v] of Object.entries(${JSON.stringify(data)}))form.elements[k].value=v;form.requestSubmit()})()`,
    );
    if (expected) await visible(expected);
    else await dismissed();
  };
  const login = async () => {
    await fill(fakeCloud.device);
    await visible('[data-action=profile]');
    assert.deepEqual(await js("window.cp.invoke('cloudInfo')"), { url: fakeCloud.device.url });
  };
  const capture = async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await wc.capturePage(undefined, { stayAwake: true });
      } catch (error) {
        // Chromium may not have submitted a compositor frame yet after resize.
        if (error.message !== 'UnknownVizError' || attempt === 4) throw error;
        await wait(100);
      }
    }
  };
  const shot = async (name) => {
    // Hidden windows may still hold the previous frame after switching dialogs.
    await capture();
    wc.invalidate();
    await wait(320);
    const size = await js(
      "[innerWidth,innerHeight,document.body.scrollWidth,document.documentElement.scrollHeight,document.querySelector('dialog[open]')?.scrollWidth||0]",
    );
    const im = await capture();
    fs.writeFileSync('env/' + name + '.png', im.toPNG());
    console.log(name, size);
    assert.ok(size[2] <= size[0] + 1 && size[4] <= size[0], name + ' overflow');
  };
  try {
    win.setMinimumSize(320, 450);
    win.setContentSize(1280, 838);
    await visible('[data-action=sync]');
    await js("document.getElementById('notice').hidden=true");
    assert.equal(await js("window.cp.invoke('cloudInfo')"), null);
    assert.equal(await js("document.querySelector('[data-action=profile]')===null"), true);
    await shot('welcome');
    await click('sync');
    await shot('login');
    const invalid = { ...fakeCloud.device, code: 'Z'.repeat(43) };
    await fill(invalid, '.cl-error:not([hidden])');
    assert.equal(await js("window.cp.invoke('cloudInfo')"), null);
    assert.ok(!(await js('document.body.innerText')).includes(invalid.code));
    await login();
    assert.equal((await readCloud()).revision, 0);
    await shot('empty');
    await click('profile');
    await fill({ since: '2024-02-14', nameA: '阿蓝', nameB: '小雪' });
    await click('events');
    await click('preset', '2');
    await fill({});
    await click('events');
    await fill({ title: '一起旅行的日子', month: 12, day: 28 });
    await click('cycles');
    const { localDay, move } = await import('../src/model.mjs');
    const today = localDay(),
      plan = move(today, 7);
    await fill({ start: move(today, -19), end: move(today, -15) });
    for (const title of ['去猫咖', '看一场电影', '在湖边野餐']) {
      await click('activities');
      await click('rate', title === '去猫咖' ? '5' : '4');
      await fill({
        title,
        companions: title === '在湖边野餐' ? '小雨、夏天' : '',
        plan: title === '看一场电影' ? plan : '',
      });
    }
    await click('choose-log');
    await click('choose-parent');
    await fill({ diary: '下次再去看那只橘猫。🐈' });
    await wait(1150);
    assert.equal((await readCloud()).data.activities.find((a) => a.title === '看一场电影').plan, plan);
    await shot('home');
    await click('go', 'calendar');
    await shot('calendar');
    await click('tab', '1');
    await shot('anniversaries');
    await click('go', 'activities');
    await shot('activities');
    await click('go', 'logs');
    await shot('logs');
    const first = await readCloud();
    assert.equal(first.data.logs.length, 1);
    assert.equal(first.data.events.length, 3);
    assert.equal(first.data.activities.length, 3);
    assert.equal(first.data.cycles.length, 1);
    assert.equal(await js(`window.cp.invoke('cloudRead',{revision:${first.revision}})`), null);
    await click('logs');
    // A second device changes the same field while the first is editing.
    const other = structuredClone(first);
    other.data.logs[0].diary = '另一台设备写下的日记';
    await fakeCloud('cloudWrite', other);
    const injection = '今天的日记 · <script>alert(0)</script>';
    await fill({ diary: injection }, '[data-cloud=local]');
    assert.equal(await js("document.querySelector('[data-cloud=apply]').disabled"), true);
    assert.equal((await readCloud()).data.logs[0].diary, other.data.logs[0].diary);
    assert.equal(await js("document.querySelector('dialog script')===null"), true);
    await click('@cancel');
    assert.equal(await js("document.querySelector('dialog textarea').value"), injection);
    const diary = '小橘第一次跑到我们腿上睡着了。';
    await fill({ diary }, '[data-cloud=local]');
    await shot('conflict');
    await click('@local');
    await click('@apply');
    await dismissed();
    await until(`window.cp.invoke('cloudRead').then(s=>s.data.logs[0].diary===${JSON.stringify(diary)})`);
    await click('go', 'home');
    await click('sync');
    await shot('connected');
    await click('@refresh');
    await dismissed();
    win.setContentSize(390, 844);
    await wait(300);
    await shot('mobile');
    await click('go', 'calendar');
    await shot('m-calendar');
    await click('go', 'activities');
    await shot('m-act');
    await click('activities');
    await shot('m-edit');
    await click('close');
    await click('go', 'settings');
    await click('preferences');
    await shot('m-prefs');
    win.setContentSize(390, 370);
    await shot('keyboard');
    await click('close');
    win.setContentSize(340, 690);
    for (const k of ['home', 'calendar', 'activities', 'logs', 'settings']) {
      await click('go', k);
      await shot('s-' + k);
    }
    await click('go', 'logs');
    await click('logs');
    await click('remove');
    await click('confirm-remove');
    await dismissed();
    const afterDelete = await readCloud();
    assert.equal(afterDelete.data.logs.length, 0);
    const loaded = new Promise((resolve) => wc.once('did-finish-load', resolve));
    wc.reload();
    await loaded;
    await visible('[data-action=profile]');
    assert.ok((await js('document.body.innerText')).includes('阿蓝'));
    await click('go', 'activities');
    assert.ok((await js('document.body.innerText')).includes('去猫咖'));
    await click('sync');
    await click('@forget');
    await click('@confirm-forget');
    await dismissed();
    assert.equal(await js("window.cp.invoke('cloudInfo')"), null);
    assert.equal(await js("window.cp.invoke('cloudRead').then(()=>false,()=>true)"), true);
    assert.ok(!(await js('document.body.innerText')).includes('去猫咖'));
    await click('sync');
    await visible('#cloud-login');
    await shot('m-login');
    await login();
    assert.deepEqual(await readCloud(), afterDelete);
    // A failed cold start should still let the user reconnect or log out.
    async function reload() {
      const ready = new Promise((resolve) => wc.once('did-finish-load', resolve));
      wc.reload();
      await ready;
      await visible('[data-action=sync]');
    }
    fakeCloud.error = '无法连接云服务器';
    await reload();
    assert.equal(await js("document.querySelector('[data-action=profile]')===null"), true);
    await click('sync');
    fakeCloud.error = '';
    await click('@refresh');
    await dismissed();
    assert.ok((await js('document.body.innerText')).includes('阿蓝'));
    await click('events');
    fakeCloud.error = 'UNAUTHORIZED';
    await fill({ title: '无权限的新记录' });
    assert.ok(!(await js('document.body.innerText')).includes('阿蓝'));
    fakeCloud.error = '';
    assert.deepEqual(await readCloud(), afterDelete);
    // Simulate an upgrade. Nothing is uploaded until explicitly confirmed.
    const legacy = { data: first.data, config: { repo: 'old' } };
    await js(`window.cp.invoke('save',{state:${JSON.stringify(legacy)}})`);
    await fakeCloud('cloudWrite', {
      revision: afterDelete.revision,
      data: (await import('../src/model.mjs')).fresh().data,
    });
    await reload();
    await click('sync');
    await click('@import');
    assert.equal((await readCloud()).data.logs.length, 0);
    await click('@confirm-import');
    await dismissed();
    assert.deepEqual((await readCloud()).data, legacy.data);
    assert.deepEqual(await js("window.cp.invoke('load')"), legacy);
    const imageSrc = (selector) => js(`document.querySelector('${selector}').getAttribute('src')`);
    const checkIcon = async (key) => {
      const expected = key ? 'mbti/' + key + '.svg' : 'icon.svg';
      await until(`document.querySelector('.brand img')?.getAttribute('src') === '${expected}'`);
      await wait(100);
      const file = require('node:path').join(app.getPath('userData'), 'appearance.json');
      assert.equal(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)).key : '', key);
    };
    win.setContentSize(1280, 838);
    await click('go', 'settings');
    await checkIcon('');
    await click('mbti');
    assert.equal(await js("document.querySelectorAll('.mt-grid button').length"), 16);
    await click('mt-type', 'INTJ');
    assert.equal(await imageSrc('.mt-preview'), 'icon.svg');
    await click('mt-type', 'ENFP');
    assert.equal(await imageSrc('.mt-preview'), 'mbti/intj_enfp.svg');
    assert.equal((await readCloud()).data.mbti.male, '');
    await shot('mbti');
    await fill({});
    await checkIcon('intj_enfp');
    assert.deepEqual((await readCloud()).data.mbti, { male: 'INTJ', female: 'ENFP' });
    await reload();
    await checkIcon('intj_enfp');
    win.setContentSize(390, 844);
    await click('go', 'settings');
    await shot('mbti-settings');
    await click('mbti');
    await click('mt-type', 'ENFP');
    assert.equal(await imageSrc('.mt-preview'), 'mbti/enfp_enfp.svg');
    await click('mt-side', 'female');
    await click('mt-type', 'INTJ');
    assert.equal(await imageSrc('.mt-preview'), 'mbti/enfp_intj.svg');
    await shot('mbti-mobile');
    win.setContentSize(320, 610);
    await shot('mbti-small');
    await click('close');
    await checkIcon('intj_enfp');
    await click('mbti');
    await click('mt-clear');
    await fill({});
    assert.deepEqual((await readCloud()).data.mbti, { male: '', female: 'ENFP' });
    await checkIcon('');
    const remote = await readCloud();
    remote.data.mbti = { male: 'ISFJ', female: 'ISFJ' };
    await fakeCloud('cloudWrite', remote);
    await click('sync');
    await click('@refresh');
    await dismissed();
    await checkIcon('isfj_isfj');
    await click('mbti');
    await click('mt-reset');
    await fill({});
    await checkIcon('');
    assert.deepEqual((await readCloud()).data.mbti, { male: '', female: '' });
    await click('mbti');
    await click('mt-type', 'ENTJ');
    await click('mt-type', 'INFJ');
    fakeCloud.error = '无法连接云服务器';
    await fill({}, '.error:not(:empty)');
    await checkIcon('');
    fakeCloud.error = '';
    await fill({});
    await checkIcon('entj_infj');
    await click('sync');
    await click('@forget');
    await click('@confirm-forget');
    await dismissed();
    await wait(150);
    const cache = require('node:path').join(app.getPath('userData'), 'appearance.json');
    assert.equal(JSON.parse(fs.readFileSync(cache)).key, '');
    await click('sync');
    await login();
    await checkIcon('entj_infj');
    console.log('UI PASS');
  } catch (e) {
    console.log(await js('document.body.innerText.slice(-600)'));
    throw e;
  }
};
