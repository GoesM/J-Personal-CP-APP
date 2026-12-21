if (window.CoupleNative) {
  const pending = new Map();
  let nextId = 0;
  window.cpResult = (id, value, error) => {
    const p = pending.get(Number(id));
    if (!p) return;
    pending.delete(Number(id));
    if (error) p.reject(Error(error));
    else p.resolve(value);
  };
  window.cp = {
    platform: 'android',
    invoke: (method, args = {}) =>
      new Promise((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { resolve, reject });
        try {
          window.CoupleNative.post(JSON.stringify({ id, method, args }));
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      }),
  };
}
export const call = (method, args = {}) => window.cp.invoke(method, args);
