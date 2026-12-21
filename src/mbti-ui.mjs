import { types, iconPath, iconKey } from './mbti.mjs';
import { personName } from './model.mjs';
import { act, esc } from './view.mjs';

export function picker(profile) {
  return `<div class="mt-picker">
    <input type="hidden" name="male"><input type="hidden" name="female">
    <div class="mt-stage">
      <button class="mt-side" ${act('mt-side', 'male')}><small data-person="${esc(personName(profile, 'male'))}">${esc(personName(profile, 'male'))} · 左</small><b></b></button>
      <img class="mt-preview" alt="图标预览">
      <button class="mt-side" ${act('mt-side', 'female')}><small data-person="${esc(personName(profile, 'female'))}">${esc(personName(profile, 'female'))} · 右</small><b></b></button>
    </div>
    <div class="mt-bar">
      <b aria-live="polite"></b>
      <button ${act('mt-clear')} class="link">清空此项</button>
    </div>
    <div class="mt-grid" role="group" aria-label="16 种 MBTI">
      ${Object.entries(types)
        .map(
          ([id, name]) => `<button ${act('mt-type', id)} title="${name}">
      <img src="mbti/${id.toLowerCase()}.svg" alt="">
      <span>${id}<small>${name}</small></span>
      </button>`,
        )
        .join('')}
    </div>
    <p aria-live="polite" class="mt-hint"></p>
  </div>`;
}

export function updatePicker(form, pair, side) {
  form.dataset.side = side;
  for (const el of form.querySelectorAll('.mt-side')) {
    const role = el.dataset.id;
    form.elements[role].value = pair[role];
    el.setAttribute('aria-pressed', role === side);
    el.querySelector('b').textContent = pair[role] || '待选择';
  }
  const preview = form.querySelector('.mt-preview');
  preview.src = iconPath(pair);
  preview.alt = iconKey(pair) ? pair.male + ' 与 ' + pair.female + ' 的情侣图标' : '默认碎冰蓝爱心';
  const label = form.querySelector(`.mt-side[data-id="${side}"] small`).dataset.person;
  form.querySelector('.mt-bar b').textContent = '选择' + label + '的 MBTI';
  const clear = form.querySelector('[data-action=mt-clear]');
  clear.disabled = !pair[side];
  clear.setAttribute('aria-label', '清空' + label + '的 MBTI');
  for (const tile of form.querySelectorAll('[data-action=mt-type]'))
    tile.setAttribute('aria-pressed', tile.dataset.id === pair[side]);
  form.querySelector('[data-action=mt-reset]').disabled = !pair.male && !pair.female;
  form.querySelector('.mt-hint').textContent = iconKey(pair)
    ? '保存后，已连接的设备会使用这张情侣图标。'
    : '两人都选好时显示情侣图标，缺少任一项时使用默认爱心。';
}

export function changePicker(form, action, id) {
  const pair = { male: form.elements.male.value, female: form.elements.female.value };
  let side = form.dataset.side;
  if (action === 'mt-side') side = id;
  if (action === 'mt-clear') pair[side] = '';
  if (action === 'mt-reset') {
    pair.male = pair.female = '';
    side = 'male';
  }
  if (action === 'mt-type') {
    pair[side] = id;
    const other = side === 'male' ? 'female' : 'male';
    if (!pair[other]) side = other;
  }
  updatePicker(form, pair, side);
}
