import { act, icon } from './view.mjs';

const positions = [1, 2, 3, 4, 5];
function star(value, i, interactive) {
  const zone = (n) =>
    `<button ${act('rate', n)} role="radio" aria-label="${n} 星" aria-checked="${value === n}" tabindex="${value === n ? 0 : -1}"></button>`;
  return `<span class="one-star" data-fill="${Math.max(0, Math.min(1, value - i + 1))}">
    ${icon('Star', 16)}<i>${icon('Star', 16)}</i>
    ${interactive ? zone(i - 0.5) + zone(i) : ''}
  </span>`;
}
export function stars(value) {
  return `<span class="score-line" aria-label="共同兴趣 ${value} 星">${positions.map((i) => star(value, i, false)).join('')}<b>${value.toFixed(1)}</b></span>`;
}
export function ratingEditor(value) {
  return `<div class="rating-editor">
    <div>共同兴趣值 <output>${value.toFixed(1)} 星</output></div>
    <div class="ratings" role="radiogroup" aria-label="共同兴趣值" aria-describedby="rating-hint">${positions.map((i) => star(value, i, true)).join('')}</div>
    <small id="rating-hint">点左半颗选半星，右半颗选整星</small>
    <input type="hidden" name="score" value="${value}">
  </div>`;
}
function paint(editor, value) {
  editor.querySelectorAll('.one-star').forEach((star, i) => {
    star.dataset.fill = Math.max(0, Math.min(1, value - i));
  });
  editor.querySelector('output').textContent = value.toFixed(1) + ' 星';
}
export function rate(button) {
  const editor = button.closest('.rating-editor');
  editor.querySelector('[name=score]').value = button.dataset.id;
  editor.querySelectorAll('[role=radio]').forEach((el) => {
    el.setAttribute('aria-checked', String(el === button));
    el.tabIndex = el === button ? 0 : -1;
  });
  paint(editor, Number(button.dataset.id));
}
export function bindRating(dialog) {
  dialog.addEventListener('keydown', (event) => {
    const button = event.target.closest('[data-action=rate]');
    if (!button) return;
    const value = Number(button.dataset.id);
    const next = {
      ArrowLeft: value - 0.5,
      ArrowDown: value - 0.5,
      ArrowRight: value + 0.5,
      ArrowUp: value + 0.5,
      Home: 0.5,
      End: 5,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = button
      .closest('.ratings')
      .querySelector(`[data-id="${Math.max(0.5, Math.min(5, next))}"]`);
    rate(target);
    target.focus();
  });
  dialog.addEventListener('pointerover', (event) => {
    const button = event.target.closest('[data-action=rate]');
    if (!button || event.pointerType !== 'mouse') return;
    paint(button.closest('.rating-editor'), Number(button.dataset.id));
  });
  dialog.addEventListener('pointerout', (event) => {
    const editor = event.target.closest('.rating-editor');
    if (!editor || event.pointerType !== 'mouse' || event.relatedTarget?.closest?.('[data-action=rate]'))
      return;
    paint(editor, Number(editor.querySelector('[name=score]').value));
  });
}
