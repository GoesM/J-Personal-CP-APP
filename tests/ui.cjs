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
  const click = async (a, id) => {
    const key = a.startsWith('@')
      ? '[data-cloud="' + a.slice(1) + '"]'
      : '[data-action="' + a + '"]' + (id === undefined ? '' : '[data-id="' + id + '"]');
    await js(
      `(()=>{const scope=document.querySelector('dialog[open]')||document,el=scope.querySelector('${key}');if(!el)throw Error('missing ${key}');el.click()})()`,
    );
    await wait(70);
  };
  const values = (selector, key = 'textContent') =>
    js(`Array.from(document.querySelectorAll(${JSON.stringify(selector)}), el => el.${key})`);
  const ids = (selector) => values(selector, 'dataset.id');
  const field = (name) => js(`document.querySelector('dialog[open] form').elements.${name}.value`);
  const change = async (name, value) => {
    await js(
      `(()=>{const el=document.querySelector('dialog[open] form').elements.${name};
        el.value=${JSON.stringify(value)};
        if(el.value!==${JSON.stringify(value)})throw Error('missing option for ${name}');
        el.dispatchEvent(new Event('change',{bubbles:true}))})()`,
    );
  };
  const noAlbums = async () => {
    assert.deepEqual(
      await ids('[name=albumId],[name=newAlbum],[name=coverAlbum],[data-action=albums],[data-id=albumId]'),
      [],
    );
  };
  const confirmDelete = async () => {
    await click('remove');
    await click('confirm-remove');
    await dismissed();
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
    if (await js("!!document.querySelector('[data-action=set-actor]')")) {
      await shot('who');
      await click('set-actor', 'male');
    }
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
    await require('./update-ui.cjs')({ win, js, shot, click });
    await click('sync');
    await shot('login');
    const invalid = { ...fakeCloud.device, code: 'Z'.repeat(43) };
    await fill(invalid, '.cl-error:not([hidden])');
    assert.equal(await js("window.cp.invoke('cloudInfo')"), null);
    assert.ok(!(await js('document.body.innerText')).includes(invalid.code));
    await login();
    assert.equal((await readCloud()).revision, 0);
    await shot('empty');
    const pair = () => js("document.querySelector('.hero .pair').textContent.replace(/\\s/g,'')");
    assert.equal(await pair(), '男生女生');
    const names = { nameA: '林川', nameB: '许晴' };
    const nicks = { nickA: '阿蓝', nickB: '小雪' };
    await click('profile');
    await fill({ nameA: names.nameA });
    assert.equal(await pair(), '林川女生');
    await click('profile');
    await fill({ nameB: names.nameB, ...nicks });
    assert.equal(await pair(), '阿蓝小雪');
    assert.deepEqual((await readCloud()).data.profile, { ...names, ...nicks, since: '' });
    assert.equal((await readCloud()).data.events.length, 0);
    await click('profile');
    await shot('profile');
    await fill({ nickA: '', nickB: '' });
    assert.equal(await pair(), '林川许晴');
    await click('profile');
    await fill({ since: '2024-02-14', ...nicks });
    assert.equal((await readCloud()).data.events.filter((e) => e.title === '恋爱纪念日').length, 1);
    await click('go', 'settings');
    assert.deepEqual(await values('.couple-profile b span'), ['阿蓝', '小雪']);
    await click('identity');
    assert.deepEqual(await values('.who-choices button b'), ['阿蓝', '小雪']);
    await visible('[data-action=set-actor][data-id=male][aria-pressed=true]');
    await click('close');
    await click('go', 'home');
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
      assert.deepEqual(await ids('dialog [name=plan], dialog [name=date]'), []);
      await click('rate', title === '去猫咖' ? '5' : '4');
      await fill({
        title,
        companions: title === '在湖边野餐' ? '小雨、夏天' : '',
      });
    }
    const types = (await readCloud()).data.activities;
    assert.ok(types.every((item) => !Object.hasOwn(item, 'plan')));
    const [cat, movie] = types;
    await click('go', 'activities');
    assert.equal((await ids('.activity-main'))[0], cat.id);
    await click('plan-once', movie.id);
    await fill({ date: plan, companions: '小雨', notes: '看完电影一起吃晚饭' });
    await click('activity-tab', '1');
    await click('pick-plan');
    await click('pick-type', movie.id);
    await fill({ date: move(today, 14), notes: '去露天影院' });
    const [cinema, outdoor] = (await readCloud()).data.plans;
    assert.equal(cinema.activityId, movie.id);
    assert.equal(outdoor.activityId, movie.id);
    await click('plans', outdoor.id);
    await click('edit-plan');
    await fill({ date: move(today, 12), notes: '带上野餐垫', companions: '夏天' });
    assert.deepEqual((await readCloud()).data.plans, [
      cinema,
      { ...outdoor, date: move(today, 12), notes: '带上野餐垫', companions: '夏天' },
    ]);
    assert.deepEqual((await readCloud()).data.activities, types);
    await click('go', 'calendar');
    await click('date', today);
    await click('date-activity');
    await click('pick-type', cat.id);
    assert.equal(await field('date'), today);
    await shot('plan');
    await fill({ companions: '小夏', notes: '带一袋猫条' });
    const visit = (await readCloud()).data.plans.at(-1);
    assert.equal(visit.activityId, cat.id);
    await click('go', 'activities');
    await click('activity-tab', '1');
    assert.deepEqual(await ids('.plan-info'), [visit.id, cinema.id, outdoor.id]);
    await shot('pending-plans');
    await click('plans', outdoor.id);
    await click('edit-plan');
    await confirmDelete();
    assert.deepEqual(await ids('.plan-info'), [visit.id, cinema.id]);
    const checkReminder = async (expected) => {
      await click('reminder-list');
      assert.equal(await js("document.querySelector('dialog[open]').innerText.includes('去猫咖')"), expected);
      await click('close');
    };
    await checkReminder(true);
    await click('fulfill', visit.id);
    assert.equal(await field('planId'), visit.id);
    assert.equal(await field('companions'), visit.companions);
    await fill({ diary: '它们今天都很亲人。' });
    const fulfilled = (await readCloud()).data;
    const entry = fulfilled.logs[0];
    assert.equal(fulfilled.plans.find((p) => p.id === visit.id).logId, entry.id);
    assert.deepEqual(await ids('.plan-info'), [cinema.id]);
    await checkReminder(false);
    await click('activity-tab', '2');
    assert.deepEqual(await ids('.plan-info'), [visit.id]);
    await click('activity-tab', '0');
    await click('add-log', movie.id);
    await fill({ diary: '散场后一起走回家。' });
    const spontaneous = (await readCloud()).data.logs.at(-1);
    await click('activity-tab', '2');
    assert.deepEqual(await ids('.plan-info'), [spontaneous.id, visit.id]);
    assert.equal((await values('.plan-tabs small'))[2], '2');
    await shot('completed-plans');
    await click('read-diary', spontaneous.id);
    assert.equal(await js("!!document.querySelector('dialog [data-action=plans]')"), false);
    await confirmDelete();
    assert.deepEqual(await ids('.plan-info'), [visit.id]);
    await click('read-diary', entry.id);
    await visible('.diary-reader');
    await visible('dialog [data-action=plans]');
    await confirmDelete();
    assert.equal((await readCloud()).data.plans.find((p) => p.id === visit.id).logId, '');
    await checkReminder(true);
    await click('activity-tab', '0');
    await click('add-log', movie.id);
    assert.equal(await field('planId'), '');
    await fill({});
    const direct = (await readCloud()).data;
    assert.equal(direct.logs[0].diary, '');
    assert.equal(direct.logs[0].activityId, movie.id);
    assert.ok(direct.plans.every((p) => !p.logId));
    await click('activity-tab', '2');
    assert.deepEqual(await ids('.plan-info'), [direct.logs[0].id]);
    assert.match((await values('.plan-info'))[0], /直接记录/);
    assert.equal((await values('.plan-tabs small'))[1], '2');
    await click('read-diary', direct.logs[0].id);
    await confirmDelete();
    assert.deepEqual(await ids('.plan-info'), []);
    await click('go', 'home');
    await click('choose-log');
    await click('choose-parent', cat.id);
    await change('planId', visit.id);
    assert.equal(await field('companions'), visit.companions);
    await shot('link-plan');
    win.setContentSize(340, 692);
    await shot('link-plan-mobile');
    const visibleSave = await js(
      "(()=>{const d=document.querySelector('dialog'),box=d.querySelector('[type=submit]').getBoundingClientRect();return box.bottom<=d.getBoundingClientRect().bottom&&box.top>=d.getBoundingClientRect().top})()",
    );
    assert.ok(visibleSave);
    win.setContentSize(1280, 840);
    await fill({ diary: '下次再去看那只橘猫。🐈' });
    await wait(1150);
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
    assert.equal(first.data.plans.find((p) => p.id === visit.id).logId, first.data.logs[0].id);
    assert.equal(first.data.plans.find((p) => p.id === cinema.id).date, plan);
    assert.equal(first.data.events.length, 3);
    assert.equal(first.data.activities.length, 3);
    assert.equal(first.data.cycles.length, 1);
    assert.equal(await js(`window.cp.invoke('cloudRead',{revision:${first.revision}})`), null);
    await click('read-diary');
    await visible('.diary-reader');
    await click('logs');
    assert.equal(await field('planId'), visit.id);
    // A second device changes the same field while the first is editing.
    const other = structuredClone(first);
    other.data.logs[0].diary = '另一台设备写下的日记';
    await fakeCloud('cloudWrite', { ...other, actor: 'female' });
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
    await click('read-diary');
    await visible('.diary-reader');
    await click('logs');
    await click('remove');
    await click('confirm-remove');
    await dismissed();
    const afterDelete = await readCloud();
    assert.equal(afterDelete.data.logs.length, 0);
    assert.equal(afterDelete.data.plans.find((p) => p.id === visit.id).logId, '');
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
    const { toPlans } = await import('../src/sync.mjs');
    const prior = structuredClone(first.data);
    delete prior.plans;
    delete prior.profile.nickA;
    delete prior.profile.nickB;
    for (const type of prior.activities) type.plan = type.id === movie.id ? plan : '';
    prior.albums.push({ id: 'legacy-book', title: '旧相册' });
    prior.logs[0].albumId = 'legacy-book';
    const legacy = { actor: 'male', data: prior, config: { repo: 'old' } };
    await js(`window.cp.invoke('save',{state:${JSON.stringify(legacy)}})`);
    await fakeCloud('cloudWrite', {
      revision: afterDelete.revision,
      actor: 'male',
      data: toPlans((await import('../src/model.mjs')).fresh().data),
    });
    await reload();
    await click('sync');
    await click('@import');
    assert.equal((await readCloud()).data.logs.length, 0);
    await click('@confirm-import');
    await dismissed();
    const imported = (await readCloud()).data;
    assert.deepEqual(imported, toPlans(prior));
    assert.deepEqual(
      imported.plans.map((p) => [p.activityId, p.date]),
      [[movie.id, plan]],
    );
    assert.equal(await pair(), '林川许晴');
    assert.deepEqual(await js("window.cp.invoke('load')"), legacy);
    await click('profile');
    await fill(nicks);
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
    await fakeCloud('cloudWrite', { ...remote, actor: 'female' });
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
    await click('go', 'settings');
    await click('identity');
    await click('set-actor', 'female');
    await dismissed();
    assert.equal(await js("window.cp.invoke('load').then(s=>s.actor)"), 'female');
    await click('go', 'settings');
    assert.match((await values('[data-action=identity]'))[0], /小雪/);
    win.setContentSize(390, 844);
    await click('cover');
    await visible('.cover-empty');
    assert.equal(await js("!!document.querySelector('[data-action=upload-cover],input[type=file]')"), false);
    await click('go', 'logs');
    assert.deepEqual(await values('.book-modes button'), ['时间线', '月相册', '活动', '节日']);
    await noAlbums();
    await click('read-diary', prior.logs[0].id);
    await click('logs');
    await noAlbums();
    await fill({ diary: '小橘睡在我们身边。' });
    assert.equal((await readCloud()).data.logs[0].albumId, 'legacy-book');
    await click('new-diary');
    await noAlbums();
    await fill({ diary: '今天遇见了刚好合适的风。' });
    const noTags = (await readCloud()).data.logs.at(-1);
    assert.equal(noTags.author, 'female');
    for (const field of ['date', 'eventId', 'activityId', 'albumId']) assert.equal(noTags[field], '');
    const files = async (count, inputName = 'pictures') =>
      js(`(async()=>{
      const dt=new DataTransfer();
      for(let n=0;n<${count};n++){
        const c=document.createElement('canvas');c.width=1250;c.height=780;
        const ctx=c.getContext('2d');
        const tint=ctx.createLinearGradient(0,0,80,600);
        tint.addColorStop(0,['#548ac8','#a872a7','#4dafa5'][n]);tint.addColorStop(1,'#ffdbc1');
        ctx.fillStyle=tint;ctx.fillRect(0,0,1250,780);
        ctx.fillStyle='#fff3c8';ctx.beginPath();ctx.arc(640+30*n,300,98,0,2*Math.PI);ctx.fill();
        for(let i=1;i<=3;i++){
          ctx.fillStyle=['','#839dbd','#547fa0','#345176'][i];
          ctx.beginPath();ctx.moveTo(0,780);
          for(let x=0;x<1300;x+=40)ctx.lineTo(x,300+i*110+92*Math.sin(x/210+i+n));
          ctx.lineTo(1300,780);ctx.fill();
        }
        dt.items.add(new File([await new Promise(r=>c.toBlob(r))],n+'.png',{type:'image/png'}));
      }
      const input=document.querySelector('[name=${inputName}]');
      input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await dt.files[0].arrayBuffer())));
    })()`);
    await click('upload');
    const originalHash = Buffer.from(await files(3)).toString('hex');
    assert.equal(await js("!!document.querySelector('[name=asCover]')"), false);
    await noAlbums();
    await shot('upload');
    const labels = { date: today, activityId: first.data.activities[0].id, eventId: first.data.events[0].id };
    await fill(labels);
    const data = (await readCloud()).data;
    assert.equal(data.photos.length, 3);
    const cover = data.photos[0].id;
    assert.equal(data.coverId, '');
    assert.equal(fakeCloud.getOriginal(cover).sha256, originalHash);
    assert.equal(fakeCloud.getOriginal(cover).mime, 'image/png');
    await click('photos', cover);
    await visible('[data-action=save-photo]:enabled');
    assert.match((await values('dialog .photo-meta small'))[0], /小雪/);
    await click('save-photo');
    await until("document.querySelector('.original-row small').textContent.includes('已保存')");
    assert.equal(fakeCloud.downloaded, originalHash);
    await click('cover-choose');
    await fill({});
    assert.equal((await readCloud()).data.coverId, cover);
    await until(`window.cp.invoke('load').then(s=>s.cover?.id==='${cover}')`);
    assert.deepEqual(data.photos[0], { id: cover, author: 'female', albumId: '', ...labels });
    await click('new-diary');
    await fill({ diary: '一起走到海边，看云和落日。', ...labels });
    await visible('img.ready');
    await shot('memories');
    for (const mode of ['activityId', 'eventId']) {
      await click('book-mode', mode);
      await visible('.folder[data-id=""]');
      await click('book-open', labels[mode]);
      assert.equal(await js("document.querySelectorAll('.snap').length"), 3);
      await visible('.journal');
      await click('book-back');
    }
    const month = today.slice(0, 7);
    await click('book-mode', 'month');
    await click('book-open', month);
    await click('book-kind', 'photos');
    assert.equal(await js("document.querySelectorAll('.journal').length"), 0);
    await click('photos', cover);
    await visible('.photo-view .ready');
    await shot('photo');
    await click('photos');
    await click('cover-choose');
    await fill({});
    const changed = (await readCloud()).data.coverId;
    assert.notEqual(changed, cover);
    await click('go', 'home');
    await visible('.cover-art.ready');
    await shot('cover-home');
    await click('cover');
    await visible('[name=coverMonth]');
    await noAlbums();
    await change('coverMonth', month);
    await visible('.small-grid .ready');
    await shot('choose-cover');
    await click('close');
    fakeCloud.delay = 1400;
    const reloaded = reload();
    await wait(350);
    await visible('.cached-cover');
    await shot('loading');
    await reloaded;
    fakeCloud.delay = 0;
    await visible('.cover-art.ready');
    assert.equal(await js("document.querySelector('.cover-art').dataset.media"), changed);
    win.setContentSize(1280, 838);
    await click('go', 'logs');
    await shot('book');
    const newest = data.photos.find((p) => p.id !== cover && p.id !== changed).id;
    const otherDay = month + (today.endsWith('-01') ? '-02' : '-01');
    const older = move(month + '-01', -1);
    const previous = older.slice(0, 7);
    const editPhoto = async (id, tags) => {
      await click('photos', id);
      await click('edit-photo');
      await noAlbums();
      await fill(tags);
    };
    await editPhoto(newest, { date: otherDay });
    await editPhoto(changed, { date: older });
    await click('book-mode', 'month');
    assert.deepEqual(await ids('.folder'), [month, previous, '']);
    assert.equal((await values('.folder b')).at(-1), '其他');
    await noAlbums();
    await until("!document.querySelector('#notice.visible')");
    await wait(250);
    await shot('folders');
    win.setContentSize(340, 692);
    await shot('month-mobile');
    win.setContentSize(1280, 838);
    await click('book-open', month);
    assert.deepEqual((await ids('.snap')).sort(), [cover, newest].sort());
    assert.equal((await values('.memory-day h3')).length, 2);
    await visible('.journal');
    await shot('month');
    await click('book-back');
    await click('book-open', previous);
    assert.deepEqual(await ids('.snap'), [changed]);
    await click('book-mode', 'all');
    await editPhoto(cover, { date: '', activityId: '', eventId: '' });
    await click('book-mode', 'month');
    await click('book-open', '');
    assert.deepEqual(await ids('.journal'), [noTags.id]);
    assert.deepEqual(await ids('.snap'), [cover]);
    await noAlbums();
    await click('go', 'activities');
    await click('plan-once', cat.id);
    await fill({ date: move(today, 5) });
    const beforeRemoval = (await readCloud()).data;
    assert.equal(beforeRemoval.plans.length, 2);
    await click('activities', cat.id);
    await confirmDelete();
    const detached = (await readCloud()).data;
    assert.deepEqual(detached.plans, imported.plans);
    assert.deepEqual(detached.albums, prior.albums);
    for (const list of ['photos', 'logs']) {
      assert.ok(beforeRemoval[list].some((row) => row.activityId === cat.id));
      assert.deepEqual(
        detached[list],
        beforeRemoval[list].map((row) => (row.activityId === cat.id ? { ...row, activityId: '' } : row)),
      );
    }
    await click('go', 'settings');
    await click('audit');
    await visible('.audit-list li');
    assert.ok((await values('.audit-list .person-dot')).includes('小雪'));
    await shot('audit');
    await click('audit-more');
    assert.ok(await js("document.querySelectorAll('.audit-list li').length>6"));
    await click('close');
    await click('cover');
    await visible('.small-grid');
    assert.equal(await js("document.querySelectorAll('.small-grid .snap').length"), 3);
    assert.equal(
      await js("!!document.querySelector('dialog input[type=file],dialog [data-action=upload-cover]')"),
      false,
    );
    await noAlbums();
    assert.deepEqual(await values('[name=coverMonth] option', 'value'), ['all', month, previous, '']);
    await change('coverMonth', previous);
    assert.deepEqual(await ids('.small-grid .snap'), [changed]);
    await change('coverMonth', '');
    assert.deepEqual(await ids('.small-grid .snap'), [cover]);
    await change('coverMonth', month);
    assert.deepEqual(await ids('.small-grid .snap'), [newest]);
    await visible('.small-grid .ready');
    await shot('choose-month-cover');
    await click('cover-choose', newest);
    await fill({});
    assert.equal((await readCloud()).data.coverId, newest);
    assert.equal((await readCloud()).data.photos.length, 3);
    assert.notEqual(newest, changed);
    await click('go', 'logs');
    await click('photos', newest);
    await click('remove');
    await click('confirm-remove');
    await dismissed();
    assert.equal((await readCloud()).data.coverId, '');
    await until("window.cp.invoke('load').then(s=>!s.cover)");
    await click('go', 'home');
    await click('cover');
    await click('cover-choose', cover);
    await fill({});
    await until("window.cp.invoke('load').then(s=>!!s.cover)");
    await require('./activity-ui.cjs')({
      win, js, click, fill, field, ids, until, visible, reload, shot, readCloud,
    });
    await require('./calendar-ui.cjs')({
      win, js, click, ids, visible, reload, shot, readCloud,
    });
    await require('./likes-ui.cjs')({
      win, js, click, fill, field, ids, until, visible, reload, shot, readCloud, files,
    });
    await click('sync');
    await click('@forget');
    await click('@confirm-forget');
    await dismissed();
    await until("window.cp.invoke('load').then(s=>!s.cover && s.actor==='female')");
    console.log('UI PASS');
  } catch (e) {
    console.log(await js('document.body.innerText.slice(-600)'));
    throw e;
  }
};
