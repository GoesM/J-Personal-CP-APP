'use strict';
const assert = require('node:assert/strict');
const fakeCloud = require('./fake-cloud.cjs');

// Only the test main process writes these fictional outings. Preserve the test
// profile and cover so the final sign-out still exercises clearing the cache.
module.exports = async function activityScreens({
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
}) {
  const { localDay, move } = await import('../src/model.mjs');
  const today = localDay();
  async function openList() {
    await reload();
    await visible('[data-action=profile]');
    await click('go', 'activities');
  }
  async function capture(name) {
    await js("window.scrollTo(0,0); document.getElementById('notice').hidden=true");
    await shot('activity-' + name);
  }
  const snapshot = await readCloud();
  const data = { ...snapshot.data, activities: [], plans: [], logs: [] };
  for (const photo of data.photos) photo.activityId = '';
  await fakeCloud('cloudWrite', { data, revision: snapshot.revision, actor: 'female' });
  win.setContentSize(1280, 838);
  await openList();
  assert.deepEqual(await ids('.activity-main'), []);
  await visible('.empty [data-action=activities]');
  await capture('empty');
  await click('activities');
  assert.deepEqual(
    await ids('dialog [data-action=rate]'),
    Array.from({ length: 10 }, (_, i) => String((i + 1) / 2)),
  );
  await click('rate', '0.5');
  assert.equal(await field('score'), '0.5');
  await click('rate', '4.5');
  await fill({ title: '去猫咖', notes: '坐在窗边，等小橘自己走过来' });
  const saved = await readCloud();
  const [cat] = saved.data.activities;
  assert.equal(cat.score, 4.5);

  // Use different counts, companions, dates and plans in the same viewport.
  const { activities, logs, plans } = saved.data;
  const add = (id, title, score, notes = '', companions = '') =>
    activities.push({ id, title, score, notes, companions });
  add('hike', '去山里徒步', 3.5, '从溪谷那条小路上山', '小满、阿远');
  add('film', '看电影', 5, '喜欢最后一排靠中间的位置');
  add('music', '听一场音乐会', 3, '等喜欢的乐团来巡演');
  add('picnic', '湖边野餐', 4.5, '带上格子野餐垫和自制三明治', '小雨、夏天');
  add('cook', '一起做饭', 4, '每次尝试一道新菜');
  add('sports', '打羽毛球', 2.5, '', '阿远、小满');
  add('art', '逛展', 4, '顺便去美术馆对面的书店');
  add('bbq', '吃烤肉', 3.5, '', '夏天');
  function remember(activityId, diary, ...daysAgo) {
    for (const days of daysAgo) {
      logs.push({
        id: 'memory-' + logs.length,
        activityId,
        date: move(today, -days),
        diary,
        companions: '',
        albumId: '',
        eventId: '',
        author: 'female',
      });
    }
  }
  remember('film', '一起等到了片尾彩蛋', 3, 18, 29, 42, 55, 73);
  remember(cat.id, '小橘趴在怀里睡着了', 6, 35, 76);
  remember('art', '带回了两张明信片', 11);
  remember('cook', '第一次做出了漂亮的蛋包饭', 1, 5, 12, 20, 37, 44, 60, 63);
  remember('bbq', '烤菠萝很受欢迎', 16, 39);
  function plan(activityId, offset, notes, companions = '') {
    plans.push({
      id: 'date-' + plans.length,
      activityId,
      date: move(today, offset),
      notes,
      companions,
      logId: '',
    });
  }
  plan('film', 2, '一起看露天电影');
  plan('film', 14, '老电影重映');
  plan('picnic', 5, '看完日落再走', '小雨、夏天');
  plan('hike', 9, '在南门集合', '小满、阿远');
  const seeded = await fakeCloud('cloudWrite', { ...saved, actor: 'female' });
  await openList();

  const sorted = activities.slice().sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'zh'));
  const order = sorted.map((a) => a.id);
  async function checkView(mode) {
    const compact = mode === 'compact';
    const row = compact ? '.compact-list .compact-row' : '.activity-grid .activity';
    assert.deepEqual(await ids('[data-action=activity-view][aria-pressed=true]'), [mode]);
    assert.deepEqual(await ids(row + ' .activity-main[data-action=detail]'), order);
    for (const action of ['add-log', 'plan-once', ...(compact ? [] : ['activities'])]) {
      assert.deepEqual(await ids(row + ' [data-action=' + action + ']'), order);
    }
    const labels = await js(`Array.from(document.querySelectorAll('${row}'), el => el.innerText)`);
    sorted.forEach(({ id, title }, index) => {
      assert.ok(labels[index].includes(title), title);
      const count = logs.filter((log) => log.activityId === id).length;
      assert.match(labels[index], new RegExp(count + '\\s*次'), title);
    });
    if (compact) {
      assert.ok(
        await js(`Array.from(document.querySelectorAll(
        '.compact-row :is([data-action=add-log], [data-action=plan-once])'
      )).every(b => b.title && b.getAttribute('aria-label') && !b.innerText.trim() && b.querySelector('svg'))`),
      );
    }
    for (const action of ['add-log', 'plan-once']) {
      await click(action, cat.id);
      assert.equal(await field('activityId'), cat.id);
      await click('close');
    }
  }

  await checkView('cards');
  await click('activity-view', 'compact');
  await checkView('compact');
  await click('filter', '1');
  assert.deepEqual(
    await ids('.compact-row .activity-main'),
    order.filter((id) => !logs.some((l) => l.activityId === id)),
  );
  await click('filter', '0');
  await click('activity-tab', '1');
  await click('activity-tab', '0');
  await visible('.compact-list');
  await click('go', 'home');
  await click('go', 'activities');
  await visible('.compact-list');
  await until("window.cp.invoke('load').then(s=>s.activityView==='compact')");
  await openList();
  await visible('.compact-list');
  assert.equal((await readCloud()).revision, seeded.revision);

  for (const [width, height, suffix] of [
    [1280, 838, ''],
    [392, 844, '-mobile'],
    [340, 690, '-small'],
    [320, 640, '-tiny'],
  ]) {
    win.setContentSize(width, height);
    await capture('compact' + suffix);
    const visibleRows = await js(`Array.from(document.querySelectorAll('.compact-row')).filter(row => {
      const box = row.getBoundingClientRect();
      return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight;
    }).length`);
    assert.ok(visibleRows >= 4, width + 'px compact view only fits ' + visibleRows + ' rows');
    await click('activity-view', 'cards');
    await capture('cards' + suffix);
    assert.ok(
      await js(`(() => {
      const date=document.querySelector('header time');
      return date.clientHeight < 24 && Array.from(document.querySelectorAll('.activity')).every(card=>{
        const rect=card.getBoundingClientRect();
        return Array.from(card.querySelectorAll('button')).every(button=>{
          const r=button.getBoundingClientRect();
          return r.x >= rect.x && r.right <= rect.right;
        })
      });
    })()`),
      'card content and date should fit ' + width,
    );
    await click('activities', cat.id);
    assert.equal(await field('score'), '4.5');
    await capture('rating' + suffix);
    // Check that both halves can be hit at their visual positions after resize.
    for (const value of ['5', '4.5']) {
      await js(`(() => {
        const b = document.querySelector('dialog [data-action=rate][data-id="${value}"]');
        const r = b.getBoundingClientRect();
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).click();
      })()`);
      assert.equal(await field('score'), value);
    }
    await click('close');
    await click('activity-view', 'compact');
  }
  await click('detail', cat.id);
  await click('activities', cat.id);
  await click('rate', '1.5');
  await fill({});
  assert.equal((await readCloud()).data.activities.find((a) => a.id === cat.id).score, 1.5);
  assert.equal((await ids('.compact-row .activity-main')).at(-1), cat.id);
  await click('activity-view', 'cards');
  await until("window.cp.invoke('load').then(s=>s.activityView==='cards')");
  const before = (await readCloud()).data.activities.find((a) => a.id === cat.id);
  await click('rate-activity', cat.id);
  assert.equal(await field('score'), '1.5');
  await js(
    `document.querySelector('[role=radio][aria-checked=true]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))`,
  );
  assert.equal(await field('score'), '2');
  await click('rate', '4.5');
  await capture('quick-score');
  await fill({});
  assert.deepEqual(
    (await readCloud()).data.activities.find((a) => a.id === cat.id),
    { ...before, score: 4.5 },
  );
  assert.deepEqual(await ids('.activity .activity-main'), order);
  win.setContentSize(1280, 838);
};
