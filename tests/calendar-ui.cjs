'use strict';

const assert = require('node:assert/strict');
const fakeCloud = require('./fake-cloud.cjs');

// Exercise the calendar with the isolated profile and two generated photos
// left by the album tests. Never read or create media outside that fixture.
module.exports = async function calendarScreens({ win, js, click, ids, visible, reload, shot, readCloud }) {
  const { localDay, day, month, year, weekday, iso, move } = await import('../src/model.mjs');
  const today = localDay();
  // All diaries are dated by the 20th. Early in a month, view the month
  // before it, including across New Year's Day. February always has 28 days.
  const previous = day(today) < 20;
  const date = (n) => iso(year(today), month(today) - Number(previous), n);
  const friday = date(1 + ((5 - weekday(date(1)) + 7) % 7));
  const sunday = move(friday, 2);
  const predicted = move(friday, 21);
  const snapshot = await readCloud();
  const photos = snapshot.data.photos;
  assert.equal(photos.length, 2);
  const event = (id, title, d) => ({ id, title, month: month(d), day: day(d), lunar: false, remind: true });
  const plan = (id, activityId, d, notes, logId = '') => ({
    id,
    activityId,
    date: d,
    notes,
    logId,
    companions: '',
  });
  const diary = (id, activityId, d, text) => ({
    id,
    activityId,
    date: d,
    diary: text,
    companions: '',
    author: 'female',
    albumId: '',
    eventId: '',
  });
  const data = {
    ...snapshot.data,
    activities: [
      ['picnic', '湖边野餐'],
      ['cats', '去猫咖'],
      ['cinema', '看电影'],
      ['gallery', '逛展'],
    ].map(([id, title]) => ({ id, title, score: 4.5, companions: '', notes: '' })),
    events: [event('met', '初遇纪念日', sunday), event('birthday', '小雪生日', date(22))],
    cycles: [
      { id: 'prior', start: move(friday, -21), end: move(friday, -17) },
      { id: 'recent', start: friday, end: move(friday, 4) },
    ],
    plans: [
      plan('together', 'picnic', sunday, '带上手作三明治'),
      plan('show', 'gallery', date(11), '看新展'),
      plan('screening', 'cinema', date(16), '晚场', 'movie'),
      plan('weekend', 'cats', date(24), '带拍立得'),
      plan('lake', 'picnic', date(28), '去看日落'),
    ],
    logs: [
      diary('sunset', 'picnic', sunday, '傍晚的湖面像一面镜子。'),
      diary('coffee', 'cats', date(11), '小橘又来窗边等我们。'),
      diary('movie', 'cinema', date(16), '等到了片尾彩蛋。'),
      diary('painting', 'gallery', date(20), '各挑了一张明信片。'),
    ],
    photos: photos.map((photo, i) => ({
      ...photo,
      activityId: '',
      eventId: '',
      albumId: '',
      date: i ? date(13) : sunday,
    })),
  };

  const cell = (d) => `.calendar .cell[data-id="${d}"]`;
  const selected = (d) => visible(cell(d) + '.selected');
  async function capture(name) {
    await js("window.scrollTo(0,0); document.getElementById('notice').hidden=true");
    await shot(name);
    assert.ok(
      await js(`Array.from(document.querySelectorAll('.calendar .cell')).every(button=>{
      const marks=button.querySelectorAll('.day-mark');
      const bounds=button.getBoundingClientRect();
      return !button.querySelector('.dot') && marks.length<=1 &&
        Array.from(marks).every(mark=>{
          const r=mark.getBoundingClientRect();
          return r.width>0 && r.height>0 && r.left>=bounds.left-1 && r.right<=bounds.right+1 &&
                 r.top>=bounds.top-1 && r.bottom<=bounds.bottom+1;
        });
    })`),
      name + ' should have no overlapping or clipped markers',
    );
  }
  async function checkMarks() {
    for (const [d, kind, more] of [
      [sunday, 'events', '+3'],
      [date(11), 'plans', '+1'],
      [date(13), 'photos', ''],
      [date(16), 'logs', ''], // A linked, completed plan cannot add another marker.
      [date(24), 'plans', ''],
    ]) {
      const base = cell(d);
      await visible(base + ` .day-mark[data-kind="${kind}"]`);
      const count = await js(`document.querySelector('${base} .day-more')?.textContent.trim() || ''`);
      assert.equal(count, more, d);
    }
    for (let i = 0; i < 5; i++) await visible(cell(move(friday, i)) + '.recorded');
    await visible(cell(predicted) + '.predicted');
  }

  const seeded = await fakeCloud('cloudWrite', { data, revision: snapshot.revision, actor: 'female' });
  try {
    win.setContentSize(1280, 838);
    await reload();
    await visible('.calendar.mini .cell');
    await visible('.cover-art.ready');
    if (previous) await click('prev');
    await checkMarks();
    await capture('calendar-home');
    await click('open-day', sunday);
    await selected(sunday);
    await checkMarks();
    for (const [action, id] of [
      ['events', 'met'],
      ['plans', 'together'],
      ['read-diary', 'sunset'],
      ['photos', photos[0].id],
      ['cycles', 'recent'],
    ])
      assert.deepEqual(await ids(`.day-panel [data-action="${action}"]`), [id]);
    await capture('calendar-dense');
    win.setContentSize(392, 844);
    await click('date', date(11));
    await selected(date(11));
    assert.deepEqual(await ids('.day-panel [data-action=plans]'), ['show']);
    assert.deepEqual(await ids('.day-panel [data-action=read-diary]'), ['coffee']);
    await capture('calendar-mobile');
    await click('calendar-mark', 'photos');
    await visible(cell(sunday) + ' .day-mark[data-kind=photos]');
    assert.deepEqual(await ids('.cell .day-more'), []);
    assert.deepEqual(await ids('.day-panel [data-action=plans]'), ['show']);
    assert.deepEqual(await ids('.cell.recorded,.cell.predicted'), []);
    await capture('calendar-filtered');
    await click('clear-mark', 'photos');
    await checkMarks();
    await click('date', sunday);
    await click('photos', photos[0].id);
    await visible('.photo-view');
    assert.deepEqual(await ids('dialog [data-action=photos]'), []);
    await click('close');
    win.setContentSize(320, 640);
    await click('date', predicted);
    await selected(predicted);
    await visible('.day-panel [data-action=cycle-page]');
    await capture('calendar-tiny');
    await click('calendar-mark', 'events');
    await capture('calendar-events-tiny');
    await click('calendar-mark', 'plans');
    await visible(cell(sunday) + ' .day-mark[data-kind=plans]');
    await click('calendar-mark', 'plans');
    await click('date', date(16));
    assert.deepEqual(await ids('.day-panel [data-action=plans]'), []);
    assert.deepEqual(await ids('.day-panel [data-action=read-diary]'), ['movie']);
    await click('next');
    await click('prev');
    await checkMarks();
    await click('today');
    await selected(today);
    assert.equal((await readCloud()).revision, seeded.revision);
  } finally {
    const { revision } = await readCloud();
    await fakeCloud('cloudWrite', { data: snapshot.data, revision, actor: 'female' });
    win.setContentSize(1280, 838);
    await reload();
    await visible('[data-action=profile]');
  }
};
