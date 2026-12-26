/** Card bodies under test: runs the destination part of a card document (not the shell runtime) in a vm. */
import vm from 'node:vm';

/** window.LH_BODY of a card page: its first script. */
export function cardBody(html) {
  const window = vm.createContext({ URL });
  window.window = window;
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], window);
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

/**
 * A whole card page in a stub window: enough DOM to receive a tool result, press buttons and answer its requests. There is
 * no layout and no forms (scripts/check-card-edit.mjs drives those in a browser). `answer(name, args)` plays the Hub.
 */
export async function cardPage(html, answer) {
  const listeners = [], clicks = [], calls = [], links = [];
  let waiting = 0;
  /** Until every request the page made has been answered, and what it did with the answers is done. */
  const settle = async () => { do await new Promise((r) => setTimeout(r)); while (waiting); };
  const root = { innerHTML: '', addEventListener: (n, f) => clicks.push(f), querySelector: () => null, querySelectorAll: () => [] };
  const window = vm.createContext({ URL, setTimeout: () => 0, console });
  const parent = { postMessage: (m) => {
    if (m.id == null) return;
    waiting++;
    const reply = (body) => { waiting--; for (const f of listeners) f({ source: parent, data: { jsonrpc: '2.0', id: m.id, ...body } }); };
    if (m.method === 'ui/initialize') return void Promise.resolve().then(() => reply({ result: { hostContext: {} } }));
    if (m.method === 'ui/open-link') { links.push(m.params.url); return void reply({ result: {} }); }
    calls.push({ name: m.params.name, args: m.params.arguments });
    Promise.resolve().then(() => answer(m.params.name, m.params.arguments)).then((result) => reply({ result }), (e) => reply({ error: { code: e.code, message: e.message } }));
  } };
  const page = { style: {}, dataset: {}, getBoundingClientRect: () => ({ width: 1, height: 1 }) };
  Object.assign(window, { window, parent, addEventListener: (n, f) => listeners.push(f), document: { getElementById: () => root, documentElement: page, body: page } });
  for (const s of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) vm.runInContext(s[1], window);
  await settle();
  return {
    calls, links, html: () => root.innerHTML,
    result: async (params) => { for (const f of listeners) f({ source: parent, data: { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: structuredClone(params) } }); await settle(); },
    /** Presses a button that is on the page and not disabled. */
    press: async (act, k) => {
      const button = [...root.innerHTML.matchAll(/<button[^>]*>/g)].map((m) => m[0]).find((b) => b.includes(`data-act="${act}"`) && (k === undefined || b.includes(`data-k="${k}"`)));
      if (!button) throw new Error(`No button ${act} ${k ?? ''} in ${root.innerHTML}`);
      if (/\sdisabled/.test(button)) throw new Error(`Button ${act} is disabled`);
      const b = { dataset: { act, k: String(k) }, closest: (q) => (q === '[data-act]' ? b : null) };
      for (const f of clicks) f({ target: b });
      await settle();
    },
  };
}
