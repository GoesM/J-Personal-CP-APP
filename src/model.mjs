import { Lunar } from 'lunar-javascript';

export const pad = (n) => String(n).padStart(2, '0');
export const localDay = (d = new Date()) =>
  [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-');
export const year = (d) => Number(d.slice(0, 4));
export const month = (d) => Number(d.slice(5, 7));
export const day = (d) => Number(d.slice(8));
export const iso = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10);
export const move = (d, n) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
export const diff = (from, to) => (Date.parse(to) - Date.parse(from)) / 86400000;
export const weekday = (d) => new Date(d).getUTCDay();
export const showDate = (d, full = false) =>
  d ? (full ? year(d) + '年' : '') + month(d) + '月' + day(d) + '日' : '';
export const between = (d, a, b) => d >= a && d <= b;
export const daysIn = (y, m) => day(iso(y, m + 1, 0));
export const previousMonth = (d) =>
  iso(year(d), month(d) - 1, Math.min(day(d), daysIn(year(d), month(d) - 1)));
export function personName(profile, actor) {
  if (actor !== 'male' && actor !== 'female') return '未知使用者';
  const side = actor === 'male' ? 'A' : 'B';
  for (const key of ['nick' + side, 'name' + side]) {
    const value = profile?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return actor === 'male' ? '男生' : '女生';
}
export const fresh = () => ({
  data: { version: 1, profile: {}, events: [], activities: [], logs: [], cycles: [] },
  prefs: { interval: 28, length: 5, lead: 3, enabled: false, time: '09:00', discreet: true },
  url: '',
  revision: null,
  status: 'offline',
});
export const presets = [
  ['情人节', 2, 14],
  ['520', 5, 20],
  ['七夕', 7, 7, true],
  ['圣诞节', 12, 25],
  ['元旦', 1, 1],
  ['春节', 1, 1, true],
  ['中秋节', 8, 15, true],
  ['生日', 1, 1],
];
const dates = new Map();
// A recurring day uses the regular lunar month. If its last day is
// absent in that year, celebrate on the last available day instead.
export function occurrence(e, y) {
  const key = [e.month, e.day, e.lunar, y].join('/');
  if (!dates.has(key)) {
    let result;
    if (e.lunar) {
      try {
        result = Lunar.fromYmd(y, e.month, e.day).getSolar().toYmd();
      } catch (error) {
        if (e.day !== 30) throw error;
        result = Lunar.fromYmd(y, e.month, 29).getSolar().toYmd();
      }
    } else result = iso(y, e.month, Math.min(e.day, daysIn(y, e.month)));
    dates.set(key, result);
  }
  return dates.get(key);
}
export function upcoming(e, from) {
  let y = year(from) - (e.lunar ? 1 : 0);
  while (occurrence(e, y) < from) y++;
  return { date: occurrence(e, y), year: y };
}
export function ordinal(e, since, date) {
  if (!since || date < since) return 0;
  return upcoming(e, date).year - upcoming(e, since).year + 1;
}
export function eventsFrom(data, from) {
  return data.events
    .map((e) => {
      const { date } = upcoming(e, from);
      return { ...e, date, n: ordinal(e, data.profile.since, date) };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}
export function cycleInfo(records, prefs) {
  const sorted = [...records].sort((a, b) => b.start.localeCompare(a.start));
  if (!sorted.length) return null;
  const latest = sorted[0];
  const intervals = sorted
    .slice(1, 7)
    .map((r, i) => diff(r.start, sorted[i].start))
    .filter((n) => n >= 10 && n <= 90);
  const interval = intervals.length
    ? Math.round(intervals.reduce((a, b) => a + b, 0) / intervals.length)
    : prefs.interval;
  const start = move(latest.start, interval);
  return { latest, interval, count: intervals.length, start, end: move(start, prefs.length - 1) };
}
// A completed plan is shown on the diary's actual date only. Old snapshots
// still have a single optional date in each activity.
export function legacyPlans(activities) {
  return activities
    .filter((a) => a.plan)
    .map((a) => ({
      id: a.id,
      activityId: a.id,
      date: a.plan,
      companions: a.companions,
      notes: '',
      logId: '',
    }));
}
const pendingPlans = (data) => data.plans?.filter((plan) => !plan.logId) ?? legacyPlans(data.activities);
export function monthMap(data, prefs, from, to, today) {
  const map = new Map();
  function add(d, entry) {
    if (!d || !between(d, from, to)) return;
    if (!map.has(d)) map.set(d, []);
    map.get(d).push(entry);
  }
  for (const e of eventsFrom(data, from)) add(e.date, { ...e, type: 'events' });
  const titles = (items) => new Map(items.map((item) => [item.id, item.title]));
  const activities = titles(data.activities),
    events = titles(data.events),
    albums = titles(data.plans ? [] : (data.albums ?? []));
  for (const plan of pendingPlans(data))
    add(plan.date, { ...plan, type: 'plans', title: activities.get(plan.activityId) });
  for (const type of ['logs', 'photos']) {
    for (const item of data[type] ?? []) {
      if (!item.date || !between(item.date, from, to)) continue;
      const title =
        activities.get(item.activityId) ||
        events.get(item.eventId) ||
        albums.get(item.albumId) ||
        (type === 'logs' ? '日记' : '照片');
      add(item.date, { ...item, type, title });
    }
  }
  const c = cycleInfo(data.cycles, prefs);
  for (let d = from; d <= to; d = move(d, 1)) {
    const r = data.cycles.find((item) => between(d, item.start, item.end || item.start));
    if (r) add(d, { ...r, type: 'cycles', title: '经期记录' });
    else if (c && between(d, c.start, c.end)) add(d, { ...c.latest, type: 'predicted', title: '预计经期' });
    else if (c && !c.latest.end && d > c.latest.start && d < move(c.latest.start, prefs.length))
      add(d, { ...c.latest, type: 'predicted', title: '预计持续' });
  }
  return map;
}
const activityNames = new Intl.Collator('zh-CN', { numeric: true });
function countByActivity(entries) {
  const counts = new Map();
  for (const { activityId } of entries)
    if (activityId) counts.set(activityId, (counts.get(activityId) || 0) + 1);
  return counts;
}

export function sortedActivities(data, order = 'score', ascending = order === 'name') {
  const counts = countByActivity(data.logs);
  const pending = countByActivity(pendingPlans(data));
  const field = order === 'pending' ? 'pendingCount' : order === 'count' ? 'count' : 'score';
  const direction = ascending ? 1 : -1;
  return data.activities
    .map((a) => ({ ...a, count: counts.get(a.id) || 0, pendingCount: pending.get(a.id) || 0 }))
    .sort((a, b) => {
      if (order === 'name') return direction * activityNames.compare(a.title, b.title);
      return direction * (a[field] - b[field]) || activityNames.compare(a.title, b.title);
    });
}
export function schedule(data, prefs, today) {
  const table = new Map(),
    limit = move(today, 400);
  function add(date, msg) {
    if (!between(date, today, limit)) return;
    if (!table.has(date)) table.set(date, []);
    table.get(date).push(msg);
  }
  if (prefs.enabled) {
    for (const e of data.events.filter((e) => e.remind)) {
      let { date, year: y } = upcoming(e, today);
      while (previousMonth(date) <= limit) {
        for (let d = previousMonth(date); d <= date; d = move(d, 1)) {
          const n = ordinal(e, data.profile.since, date);
          const name = (n ? '第 ' + n + ' 次' : '') + e.title;
          add(d, d === date ? '今天是' + name : '距' + name + '还有 ' + diff(d, date) + ' 天');
        }
        date = occurrence(e, ++y);
      }
    }
    const c = cycleInfo(data.cycles, prefs);
    if (c)
      for (let d = move(c.start, -prefs.lead); d <= c.start; d = move(d, 1))
        add(d, '预计经期从 ' + showDate(c.start) + ' 开始');
    const activities = new Map(data.activities.map((item) => [item.id, item.title]));
    for (const plan of pendingPlans(data))
      add(plan.date, '今天约好一起去「' + activities.get(plan.activityId) + '」');
  }
  const days = [...table]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, lines]) => ({
      date,
      title: '我们的日历',
      body: prefs.discreet ? '今天有 ' + lines.length + ' 项提醒，打开看看吧。' : lines.join(' · '),
    }));
  return { enabled: prefs.enabled, time: prefs.time, days };
}
export function updateInfo(release, installed, platform) {
  const version = release.tag_name?.match(/^v(\d+\.\d+\.\d+)$/)?.[1];
  if (!version || release.draft || release.prerelease) throw Error('暂时没有可用的正式版本。');
  // 0.0.1 followed 1.2.0. Only 1.3.0 and later supersede that demo.
  if (installed.startsWith('0.0.') && !version.startsWith('0.0.')) {
    const [major, minor] = version.split('.').map(Number);
    if (major < 1 || (major === 1 && minor < 3)) return null;
  }
  const parts = installed.split('.');
  const cmp = version
    .split('.')
    .map((n, i) => Number(n) - Number(parts[i]))
    .find((n) => n !== 0);
  if (!cmp || cmp < 0) return null;
  const name = 'J-Personal-CP-' + version + (platform === 'android' ? '-android.apk' : '-win-x64.zip');
  const asset = release.assets?.find((a) => a.name === name);
  const sha256 = asset?.digest?.match(/^sha256:([0-9a-f]{64})$/i)?.[1];
  if (!sha256) throw Error('新版安装包或校验信息尚未就绪。');
  return { version, sha256, size: asset.size, notes: release.body || '' };
}
