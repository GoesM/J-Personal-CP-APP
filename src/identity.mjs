import { btn, esc, icon } from './view.mjs';
import { personName } from './model.mjs';

const pinPattern = /^[0-9]{6}$/;
const known = {
  PIN_REQUIRED: '这个身份已设置密码，请重新选择并输入密码。',
  PIN_INVALID: '身份密码不正确，请重试。',
  PIN_LIMITED: '连续输错次数过多，请 15 分钟后再试。',
  PRIVATE_EXISTS: '还有私密喜好。请先删除这些条目或改为共享，再关闭密码。',
  PRIVATE_REQUIRES_PIN: '请先在设置中为自己设置身份密码。',
  FORBIDDEN: '当前身份没有权限执行这项操作。',
  CATEGORY_IN_USE: '该分类仍有喜好记录，请先移动条目再删除。',
  IDENTITY_REQUIRED: '身份验证已过期，请重新选择使用者。',
  IDENTITY_UNSUPPORTED: '请先升级私人空间服务并完成身份与喜好的迁移。',
};
export function identityError(error) {
  return Object.hasOwn(known, error.message) ? Error(known[error.message]) : error;
}

function password(label, name) {
  return `<label class="field pin-field">${label}<input type="password" inputmode="numeric" name="${name}" maxlength="6" required autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="6 位数字" aria-label="${label}"></label>`;
}
function banner(profile, actor, caption) {
  return `<div class="pin-banner">${icon('ShieldCheck', 28)}<div><b>${esc(personName(profile, actor))}</b><small>${caption}</small></div></div>`;
}

export function identityForms({ call, dialog, modal, submit, getState, switched, unlocked }) {
  function login(actor) {
    modal(
      '验证身份',
      banner(getState().data.profile, actor, '请输入这个身份的 6 位密码') + password('身份密码', 'pin'),
      btn('close', '取消') + submit('进入'),
      'login-pin',
    );
    const form = dialog.querySelector('form');
    form.dataset.actor = actor;
    form.elements.pin.focus();
  }
  function settings(remove = false) {
    const { actor, locked, data } = getState();
    const protectedNow = locked[actor];
    const label = remove ? '关闭身份密码' : protectedNow ? '修改身份密码' : '设置身份密码';
    const hint = remove
      ? '关闭后，持有设备码的人可以直接选择此身份。'
      : '重新登录此身份时，两台设备都需要验证。';
    modal(
      label,
      banner(data.profile, actor, hint) +
        (protectedNow ? password('当前密码', 'current') : '') +
        (remove
          ? '<p>有私密喜好时须保留密码。关闭前请先处理这些条目。</p>'
          : password(protectedNow ? '新密码' : '身份密码', 'next') +
            password('再次输入', 'confirm') +
            '<p>请使用 6 位数字，设置后请妥善记住。连续输错 5 次将暂停验证 15 分钟。</p>'),
      (protectedNow && !remove ? btn('pin-remove', '关闭密码', null, 'delete') : btn('close', '取消')) +
        submit(remove ? '确认关闭' : '保存密码'),
      remove ? 'pin-remove' : 'pin-edit',
    );
  }
  async function save(form) {
    const field = (key) => form.elements.namedItem(key)?.value ?? '';
    const value = (key) => {
      const input = field(key);
      if (!pinPattern.test(input)) throw Error('请输入完整的 6 位数字密码。');
      return input;
    };
    form.inert = true;
    try {
      if (form.dataset.form === 'login-pin') {
        const actor = form.dataset.actor;
        return await switched(actor, await call('cloudLogin', { actor, pin: value('pin') }));
      }
      const current = form.elements.current ? value('current') : '';
      const next = form.dataset.form === 'pin-remove' ? '' : value('next');
      if (next && next !== field('confirm')) throw Error('两次输入的密码不同，请再确认一次。');
      if (next && current === next) throw Error('新密码与当前密码相同。');
      const response = await call('cloudPin', { current, next });
      unlocked(response, next ? '身份密码已保存' : '身份密码已关闭');
    } catch (err) {
      if (['PIN_INVALID', 'PIN_LIMITED'].includes(err.message)) {
        const input = form.elements.pin || form.elements.current;
        if (input) input.value = '';
      }
      throw err;
    } finally {
      form.inert = false;
    }
  }
  return { login, settings, save };
}
