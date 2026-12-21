const fs = require('node:fs');
const assert = require('node:assert/strict');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = async (win) => {
  const wc = win.webContents;
  const js = (str) => wc.executeJavaScript(str);
  wc.on('console-message', (e) => console.log('browser', e.message));
  const click = async (a, id = '') => {
    const key = a.startsWith('@')
      ? '[data-sync="' + a.slice(1) + '"]'
      : '[data-action="' + a + '"]' + (id ? '[data-id="' + id + '"]' : '');
    await js(
      `(()=>{const scope=document.querySelector('dialog[open]')||document,el=scope.querySelector('${key}');if(!el)throw Error('missing ${key}');el.click()})()`,
    );
    await wait(70);
  };
  const fill = async (data) => {
    await js(
      `(()=>{const form=document.querySelector('dialog form');for(const [k,v] of Object.entries(${JSON.stringify(data)}))form.elements[k].value=v;form.requestSubmit()})()`,
    );
    await wait(150);
    const error = await js("document.querySelector('.error')?.textContent");
    if (error) throw Error(error);
  };
  const shot = async (name) => {
    await wait(320);
    const size = await js(
      "[innerWidth,innerHeight,document.body.scrollWidth,document.documentElement.scrollHeight,document.querySelector('dialog[open]')?.scrollWidth||0]",
    );
    const im = await wc.capturePage();
    fs.writeFileSync('env/' + name + '.png', im.toPNG());
    console.log(name, size);
    assert.ok(size[2] <= size[0] + 1 && size[4] <= size[0], name + ' overflow');
  };
  try {
    win.setMinimumSize(320, 450);
    win.setContentSize(1280, 838);
    await wait(400);
    await js("document.getElementById('notice').hidden=true");
    await shot('empty');
    await click('profile');
    await fill({ since: '2024-02-14', nameA: '阿蓝', nameB: '小雪' });
    await click('events');
    await click('preset', '2');
    await fill({});
    await click('events');
    await fill({ title: '一起旅行的日子', month: 12, day: 28 });
    await click('cycles');
    await fill({ start: '2026-12-03', end: '2026-12-07' });
    for (const title of ['去猫咖', '看一场电影', '在湖边野餐']) {
      await click('activities');
      await click('rate', title === '去猫咖' ? '5' : '4');
      await fill({
        title,
        companions: title === '在湖边野餐' ? '小雨、夏天' : '',
        plan: title === '看一场电影' ? '2026-12-29' : '',
      });
    }
    await click('choose-log');
    await click('choose-parent');
    await fill({ diary: '下次再去看那只橘猫。🐈' });
    await wait(1150);
    assert.equal(await js("window.cp.invoke('load').then(s=>s.data.activities[1].plan)"), '2026-12-29');
    await shot('home');
    await click('go', 'calendar');
    await shot('calendar');
    await click('tab', '1');
    await shot('anniversaries');
    await click('go', 'activities');
    await shot('activities');
    await click('go', 'logs');
    await shot('logs');
    const first = await js("window.cp.invoke('load')");
    assert.equal(first.data.logs.length, 1);
    assert.equal(first.data.events.length, 3);
    assert.equal(first.data.activities.length, 3);
    await click('logs');
    await fill({ diary: '今天的日记 · <script>alert(0)</script>' });
    await click('go', 'home');
    await click('sync');
    await shot('bind');
    await click('@close');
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
    assert.equal(await js("window.cp.invoke('load').then(s=>s.data.logs.length)"), 0);
    wc.reload();
    await new Promise((r) => wc.once('did-finish-load', r));
    await wait(300);
    assert.equal(await js("window.cp.invoke('load').then(s=>s.data.activities.length)"), 3);
    console.log('UI PASS');
  } catch (e) {
    console.log(await js('document.body.innerText.slice(-600)'));
    throw e;
  }
};
