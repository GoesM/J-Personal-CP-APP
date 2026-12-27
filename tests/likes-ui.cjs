'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fakeCloud = require('./fake-cloud.cjs');

// Fictional notes only. Use the same public bridge as the renderer and start
// with the selected identity and shared profile from the regular UI suite.
module.exports = async function likesScreens({
  win,
  js,
  click,
  fill,
  field,
  ids,
  until,
  visible,
  reload,
  shot,
  readCloud,
  files,
}) {
  const likes = () => fakeCloud('cloudLikes');
  const identity = () => fakeCloud('cloudIdentity');
  const rows = '.like-row[data-action=like-open]';
  const row = (id) => `${rows}[data-id="${id}"]`;
  const pinForm = 'dialog[open] [data-form=login-pin]';
  const aside = 'nav [data-action=go][data-id=likes]';
  const onScreen = (selector) =>
    js(
      `Array.from(document.querySelectorAll(${JSON.stringify(selector)})).some(b=>b.getClientRects().length>0)`,
    );
  async function capture(name) {
    await js("window.scrollTo(0,0); document.getElementById('notice').hidden=true");
    await shot('likes-' + name);
  }
  async function search(text) {
    await js(`(()=>{
      const input=document.querySelector('[name=likeSearch]');
      input.value=${JSON.stringify(text)};
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
  }
  async function enter(actor) {
    await click('go', 'settings');
    await click('identity');
    await click('set-actor', actor);
  }
  const check = (name) => js(`document.querySelector('dialog[open] input[name=${name}]').click()`);
  const sharedBefore = await readCloud();
  assert.equal((await identity()).actor, 'female');

  // Exercise creation, editing and deletion from the UI before filling the board.
  await click('go', 'home');
  win.setContentSize(1280, 838);
  assert.ok(await onScreen(aside));
  await click('go', 'likes');
  await visible('.likes-board');
  await capture('empty');
  await click('like-new', '');
  await visible('dialog[open] [data-form=like-edit]');
  assert.equal(await field('subject'), 'male');
  assert.equal(await js("document.querySelector('dialog input[name=private]').checked"), false);
  await fill({ title: '没有特别忌口', notes: '上次一起吃饭聊到的', categoryId: 'food', attitude: 'info' });
  const [trial] = (await likes()).items;
  assert.equal(trial.subject, 'male');
  assert.equal(trial.author, 'female');
  assert.equal(trial.private, false);
  await click('like-open', trial.id);
  await click('like-edit', trial.id);
  const escaped = '<img src=x onerror=alert(1)>';
  await fill({ title: '不喜欢香菜', notes: escaped, attitude: 'dislike' });
  assert.equal((await likes()).items[0].title, '不喜欢香菜');
  await click('like-open', trial.id);
  assert.equal(await js("document.querySelector('dialog [onerror]')===null"), true);
  await click('like-delete', trial.id);
  await visible('dialog[open] [data-form=like-delete]');
  await fill({});
  assert.equal((await likes()).items.length, 0);

  await click('like-categories');
  await click('like-category-add');
  await visible('dialog[open] [data-form=like-category]');
  await fill({ title: '周末出行' }, 'dialog[open] [data-action=like-category-add]');
  assert.ok((await likes()).categories.some((c) => c.title === '周末出行'));
  await click('close');

  // A leading zero must survive validation, rotation and re-entry.
  const initial = '023746',
    updated = '096513';
  await click('go', 'settings');
  await click('pin-settings');
  await visible('dialog[open] [data-form=pin-edit]');
  await fill({ next: '12345', confirm: '12345' }, 'dialog[open] .error:not(:empty)');
  assert.equal((await identity()).locked.female, false);
  await fill({ next: initial, confirm: updated }, 'dialog[open] .error:not(:empty)');
  assert.equal((await identity()).locked.female, false);
  await fill({ next: initial, confirm: initial });
  assert.deepEqual((await identity()).locked, { male: false, female: true });
  await click('pin-settings');
  await fill({ current: initial, next: updated, confirm: updated });
  await click('lock-actor');
  await visible('[data-action=set-actor][data-id=female]');
  assert.equal((await identity()).actor, '');
  await click('set-actor', 'female');
  await visible(pinForm);
  await fill({ pin: initial }, 'dialog[open] .error:not(:empty)');
  assert.equal((await identity()).actor, '');
  await fill({ pin: updated });
  await visible('[data-action=profile]');

  const subjects = [
    ['male', 'food', 'love', '喜欢炭火烤肉', '爱吃厚切牛舌和烤菠萝', true],
    ['male', 'food', 'like', '咖啡喝冰美式', '少冰，不加糖'],
    ['male', 'food', 'dislike', '不吃香菜', '点面时提前说一声'],
    ['male', 'food', 'caution', '花生过敏', '蘸料也要留意', true],
    ['male', 'style', 'info', '运动鞋穿 42 码', '跑鞋会买大半码'],
    ['male', 'fun', 'love', '喜欢看悬疑片', '电影院偏爱最后一排'],
    ['male', 'gift', 'like', '喜欢小巧的机械键盘'],
    ['female', 'food', 'love', '偏爱抹茶甜品', '喜欢微苦的抹茶千层', true],
    ['female', 'food', 'like', '喝奶茶三分糖', '常温，不加珍珠'],
    ['female', 'food', 'dislike', '不喜欢生洋葱'],
    ['female', 'style', 'love', '喜欢浅蓝色衬衫'],
    ['female', 'fun', 'like', '逛美术馆', '喜欢看完展去买一张明信片'],
    ['female', 'gift', 'love', '最喜欢白色郁金香', '也喜欢淡粉色', true],
    ['female', 'size', 'info', '鞋码 37 码'],
  ];
  for (const [subject, categoryId, attitude, title, notes = '', pinned = false] of subjects) {
    await fakeCloud('cloudLikeWrite', {
      action: 'save',
      revision: (await likes()).revision,
      item: {
        id: randomUUID(),
        subject,
        categoryId,
        attitude,
        title,
        notes,
        pinned,
        private: false,
        photoId: '',
      },
    });
  }
  await click('go', 'likes');
  await visible(rows);
  await click('like-new', 'male');
  const surprise = '纪念日的海边小木屋';
  const surpriseNote = '想给他准备的惊喜';
  await check('private');
  await check('pinned');
  const hash = Buffer.from(await files(1, 'likePicture')).toString('hex');
  await fill({ title: surprise, notes: surpriseNote, categoryId: 'gift', attitude: 'love' });
  const hidden = (await likes()).items.find((item) => item.private);
  assert.ok(hidden?.photoId);
  assert.equal(hidden.author, 'female');
  assert.equal(hidden.subject, 'male');
  assert.equal(hidden.pinned, true);
  assert.equal(
    fakeCloud.getOriginal(hidden.photoId),
    undefined,
    'private picture must not enter the shared album',
  );
  await fakeCloud('cloudOriginalSave', { scope: 'likes', id: hidden.photoId });
  assert.equal(fakeCloud.downloaded, hash);
  await visible(row(hidden.id));
  await capture('desktop');
  await click('like-open', hidden.id);
  await capture('detail');
  assert.ok(await js('!!document.querySelector(\'dialog img[src^="data:image/"]\')'));
  await click('close');
  await search('厚切牛舌');
  const beef = (await likes()).items.find((item) => item.title === '喜欢炭火烤肉');
  await until(`document.querySelectorAll('${rows}').length===1`);
  assert.deepEqual(await ids(rows), [beef.id]);
  await search('');
  await visible(row(hidden.id));
  await click('like-filter', 'pinned');
  const pinned = (await likes()).items.filter((item) => item.pinned).map((item) => item.id);
  assert.deepEqual((await ids(rows)).sort(), pinned.sort());
  await click('like-filter', 'all');
  await click('like-category', 'food');
  const food = (await likes()).items.filter((item) => item.categoryId === 'food').map((item) => item.id);
  assert.deepEqual((await ids(rows)).sort(), food.sort());
  assert.deepEqual(await readCloud(), sharedBefore, 'likes are separate from shared snapshots');

  await click('go', 'home');
  win.setContentSize(392, 844);
  assert.equal(await onScreen(aside), false);
  assert.ok(await onScreen('[data-action=open-likes]'));
  await click('open-likes');
  await visible(row(hidden.id));
  assert.ok(await onScreen(row(hidden.id)));
  await capture('mobile');
  await click('like-subject', 'female');
  const flowers = (await likes()).items.find((item) => item.title === '最喜欢白色郁金香');
  assert.ok(await onScreen(row(flowers.id)));
  assert.equal(await onScreen(row(hidden.id)), false);
  await click('like-new', '');
  await capture('edit-mobile');
  await click('close');
  win.setContentSize(320, 640);
  await capture('small');

  // Recreate process start: unlike reloading the renderer, the native process
  // losing its session does not clear its saved device code or actor selection.
  await fakeCloud('cloudLogout');
  await reload();
  await visible('[data-action=set-actor][data-id=female]');
  await assert.rejects(likes(), /IDENTITY_REQUIRED/);
  assert.equal(await onScreen('[data-action=profile]'), false);
  await click('set-actor', 'female');
  await visible(pinForm);
  await capture('login-small');
  await fill({ pin: updated });
  await visible('[data-action=profile]');
  await click('open-likes');
  await visible(row(hidden.id));
  await enter('male');
  await visible('[data-action=profile]');
  assert.equal((await identity()).actor, 'male');
  await click('open-likes');
  await visible(row(flowers.id));
  assert.equal((await likes()).items.length, subjects.length);
  for (const method of ['cloudMediaGet', 'cloudOriginalSave']) {
    await assert.rejects(fakeCloud(method, { id: hidden.photoId, scope: 'likes' }), /FORBIDDEN/);
  }
  const inspect = await js(`(async()=>JSON.stringify([
    document.body.innerHTML,await window.cp.invoke('load'),await window.cp.invoke('cloudAudit',{before:0})
  ]))()`);
  for (const text of [surprise, surpriseNote, hidden.id, hidden.photoId, initial, updated])
    assert.equal(inspect.includes(text), false);
  // Enabling a PIN from the editor preserves the draft and opts into privacy.
  await click('like-new', '');
  await js("document.querySelector('dialog input[name=title]').value='保留这条草稿'");
  await click('like-setup-pin');
  await click('close');
  assert.equal(await field('title'), '保留这条草稿');
  await click('like-setup-pin');
  await fill({ next: initial, confirm: initial }, 'dialog[open] form[data-form=like-edit]');
  assert.equal(await field('title'), '保留这条草稿');
  assert.equal(await js("document.querySelector('dialog input[name=private]').checked"), true);
  await click('close');
  await click('go', 'settings');
  await click('pin-settings');
  await click('pin-remove');
  await fill({ current: initial });
  assert.equal((await identity()).locked.male, false);
  await click('go', 'home');
  await click('open-likes');
  await visible(row(flowers.id));
  await click('like-subject', 'male');
  await search(surprise);
  await until(`!document.querySelector('${rows}')`);
  await enter('female');
  await visible(pinForm);
  await fill({ pin: updated });
  await visible('[data-action=profile]');
  await click('open-likes');
  await visible(row(hidden.id));
  await click('go', 'settings');
  await click('pin-settings');
  await click('pin-remove');
  await fill({ current: updated }, 'dialog[open] .error:not(:empty)');
  assert.equal((await identity()).locked.female, true);
  await click('close');
  await js('window.cpLock()');
  await visible('[data-action=set-actor]');
  await click('set-actor', 'female');
  await fill({ pin: updated });
  win.setContentSize(1280, 838);
  await click('go', 'home');
};
