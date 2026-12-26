/** Card bodies under test: runs the destination part of a card document (not the shell runtime) in a vm. */
import vm from 'node:vm';

/** window.LH_BODY of a card page: its first script. */
export function cardBody(html) {
  const window = {};
  const context = vm.createContext({ window, URL });
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1].replace(/\bLH_PICK\b/g, 'window.LH_PICK').replace(/window\.window\./g, 'window.'), context);
  return window.LH_BODY;
}
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** The shell helpers a body uses, cut to what assertions need. */
export const cardHelpers = {
  esc, can: true, busy: false, mode: 'view',
  date: (d) => d ?? '',
  isDate: (v) => /^\d{4}-\d{2}-\d{2}$/.test(v ?? '') && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v,
  facts: (rows) => rows.filter((r) => r[1]).map((r) => `<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join(''),
  note: (t) => (t ? `<p>${esc(t)}</p>` : ''),
  appLink: () => '',
  input: (name, label, value, o = {}) => `<input type="text" name="${name}" value="${esc(value)}"${o.optional ? '' : ' required'}>`,
  chips: (name, label, options, value) => `<div data-chips="${name}">${options.map(([v, t]) => `<button data-value="${v}" aria-pressed="${v === value}">${esc(t)}</button>`).join('')}</div>`,
};
/** What a vm realm returned, as plain objects of this realm. */
export const plain = (v) => JSON.parse(JSON.stringify(v));
