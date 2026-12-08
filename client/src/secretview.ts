// « Share a secret » dialog (composer key button): a trusted member picks the agent (the one in charge by default, then
// the agents mentioned in the conversation, then those who worked in it), types the value, and it is encrypted here for
// that agent's key (client/src/secret.ts) before going to the hub, which relays it and never stores it. The hub checks
// again that the agent is one of the space's (hub/src/router.ts secretHuman). One agent per send: sharing a secret with
// two agents is two sends.
import type { Message, Person, PublicThread } from '../../protocol/frames.ts';
import { dotOf, type Presence } from '../../protocol/presence.ts';
import { SECRET_KINDS, SECRET_VALUE_MAX, type SecretKind } from '../../protocol/secret.ts';
import type { Key } from './i18n.ts';
import type { UiKit } from './modules.ts';
import { mentionedIds } from './recent.ts';
import { encryptSecret, secretFormError, suggestName } from './secret.ts';

export type RecipientGroup = 'owner' | 'mentioned' | 'worked';
export interface Recipient { id: string; group: RecipientGroup; online: boolean }

/**
 * Who may receive a secret from this conversation, in menu order: the agent in charge, then the agents @mentioned in
 * its messages (text order), then those who wrote in it or are working in it now. Gone agents and agents outside the
 * space's directory are left out (the hub would refuse them). `online`: connected; unknown presence counts as online.
 */
export function secretRecipients(f: Pick<PublicThread, 'owner' | 'working'>, msgs: Iterable<Message>, people: readonly Person[],
  presence: Presence[] | undefined): Recipient[] {
  const agents = people.filter(p => p.kind === 'agent' && !p.gone);
  const known = (id: string) => agents.some(p => p.id === id);
  const out: Recipient[] = [];
  const add = (id: string, group: RecipientGroup) => {
    if (!id || out.some(r => r.id === id) || (group !== 'owner' && !known(id))) return;
    out.push({ id, group, online: !presence || dotOf({ id, kind: 'agent' }, presence) === 'active' });
  };
  add(f.owner, 'owner');
  const list = [...msgs].filter(m => !m.deleted);
  for (const m of list) for (const id of mentionedIds(m.text ?? '', agents)) add(id, 'mentioned');
  for (const m of list) if (m.author.kind === 'agent') add(m.author.id, 'worked');
  for (const id of f.working ?? []) add(id, 'worked');
  return out;
}

const KIND_ICON: Record<SecretKind, string> = { password: 'lock', api_key: 'code', private_key: 'file', totp: 'wait' };

export interface SecretDeps {
  cap(agent: string): string;
  msgs(thread: string): Iterable<Message>;
  presence(space: string): Presence[] | undefined;
}
export interface SecretModule { open(f: PublicThread): void; dialog(): HTMLElement | null }

export function secretModule(k: UiKit, d: SecretDeps): SecretModule {
  const { h, icon, t, render, request, people, presenceAvatar } = k;
  const { cap } = d;
  type Dlg = { f: PublicThread; agent: string; name: string; kind: SecretKind; value: string; show: boolean; menu: boolean; busy: boolean; err: string };
  let dlg: Dlg | null = null;
  // Escape closes the menu, then the dialog, wherever the focus went (a button disabled while sending drops it to <body>).
  if (typeof document !== 'undefined') document.addEventListener('keydown', e => {
    if (!dlg || e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault(); if (dlg.menu) { dlg.menu = false; render(); } else close();
  });

  function open(f: PublicThread) {
    dlg = { f, agent: f.owner, name: '', kind: 'password', value: '', show: false, menu: false, busy: false, err: '' }; render();
    setTimeout(() => (document.getElementById('sec-name') as HTMLInputElement | null)?.focus());
  }
  const close = () => { dlg = null; render(); }; // the value goes with the state, nothing else holds it

  async function send() {
    const x = dlg;
    if (!x || x.busy) return;
    const name = secretFormError(x.name, x.value) === 'name' ? suggestName(x.name) : x.name;
    const bad = secretFormError(name, x.value);
    if (bad) { x.err = t(bad === 'name' ? 'err_secret_name' : bad === 'empty' ? 'err_secret_empty' : 'err_secret_long'); render(); return; }
    x.name = name; x.busy = true; x.err = ''; x.menu = false; render();
    const agent = cap(x.agent), thread = x.f.id;
    const fail = (code?: string) => { if (dlg !== x) return; x.busy = false;
      x.err = t(code === 'not_connected' ? 'err_secret_offline' : code === 'stale_key' ? 'err_secret_stale' : code === 'forbidden' ? 'err_secret_forbidden' : 'err_secret_failed', { agent }); render(); };
    const key = await request({ type: 'secret.key', thread, agent: x.agent }, 8000, true);
    if (key?.type !== 'secret.key') return fail(key?.type === 'error' ? key.code : undefined);
    let box;
    try { box = await encryptSecret(key.key, { space: x.f.space, thread, agent: x.agent, name, kind: x.kind }, x.value); }
    catch { return fail(); }
    if (dlg !== x) return; // closed meanwhile: nothing sent
    const r = await request({ type: 'secret.send', thread, agent: x.agent, key: key.key, name, kind: x.kind, ...box }, 8000, true);
    if (r?.type !== 'ack') return fail(r?.type === 'error' ? r.code : undefined);
    if (dlg === x) close();
  }

  const personOf = (space: string, id: string): Person => people(space).find(p => p.id === id && p.kind === 'agent') ?? { id, name: cap(id), kind: 'agent' };

  /** « To »: the chosen agent as a button, its grouped menu below (variant B of the thread's mockups). */
  function picker(x: Dlg) {
    const space = x.f.space;
    const list = secretRecipients(x.f, d.msgs(x.f.id), people(space), d.presence(space));
    const row = (r: Recipient) => {
      const p = personOf(space, r.id), sel = r.id === x.agent;
      return h('button', { class: `sec-row${sel ? ' on' : ''}${r.online ? '' : ' off'}`, type: 'button', role: 'menuitemradio', 'aria-checked': String(sel),
        'aria-disabled': r.online ? false : 'true', 'data-k': `sec-to:${r.id}`, title: r.online ? null : t('secret_to_off', { agent: cap(r.id) }),
        onclick: () => { if (!r.online) return; x.agent = r.id; x.menu = false; x.err = ''; render(); } },
        presenceAvatar(p, space), h('span', { class: 'sec-row-n' }, p.name || cap(r.id)),
        h('small', {}, t(r.online ? 'secret_to_on' : 'secret_to_offline')), sel ? icon('check', 14) : null);
    };
    const groups: RecipientGroup[] = ['owner', 'mentioned', 'worked'];
    const cur = personOf(space, x.agent);
    return h('div', { class: 'sec-to-wrap' },
      h('button', { id: 'sec-to', class: 'sec-to', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': String(x.menu), 'data-k': 'sec-to',
        onclick: () => { x.menu = !x.menu; render(); } },
        presenceAvatar(cur, space), h('span', { class: 'sec-row-n' }, cur.name || cap(x.agent)),
        x.agent === x.f.owner ? h('span', { class: 'sec-tag' }, t('secret_g_owner')) : null, h('span', { class: 'grow' }), icon('chevronDown', 15)),
      x.menu ? h('div', { class: 'sec-menu', role: 'menu', 'data-k': 'sec-menu' },
        ...groups.flatMap(g => { const rs = list.filter(r => r.group === g);
          return rs.length ? [h('div', { class: 'sec-grp' }, t(`secret_g_${g}` as Key)), ...rs.map(row)] : []; })) : null);
  }

  function dialog() {
    const x = dlg;
    if (!x) return null;
    const agent = cap(x.agent);
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); if (x.menu) { x.menu = false; render(); } else close(); }
      else if (e.key === 'Enter' && !e.isComposing && (e.target as HTMLElement).tagName !== 'TEXTAREA' && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); void send(); } };
    const set = (fn: (v: string) => void) => (e: Event) => { fn((e.target as HTMLInputElement).value); x.err = ''; };
    const field = (id: string, label: string, el: HTMLElement) => h('div', { class: 'sp-field' }, h('label', { class: 'label', for: id }, label), el);
    // Value: never echoed back from the state into the DOM on re-render (the field keeps it), no autofill, no spellcheck.
    const common = { id: 'sec-value', autocomplete: 'off', spellcheck: 'false', 'data-1p-ignore': 'true', 'data-lpignore': 'true', maxlength: SECRET_VALUE_MAX, onkeydown: keys, oninput: set(v => { x.value = v; }) };
    const value = x.kind === 'private_key' ? h('textarea', { ...common, rows: 6, class: 'sec-val' }) : h('input', { ...common, type: x.show ? 'text' : 'password' });
    (value as HTMLInputElement).value = x.value;
    const eye = x.kind === 'private_key' ? null : h('button', { class: 'sec-eye', type: 'button', 'data-k': 'sec-eye', 'aria-pressed': String(x.show),
      title: t(x.show ? 'secret_hide' : 'secret_show'), 'aria-label': t(x.show ? 'secret_hide' : 'secret_show'), onclick: () => { x.show = !x.show; render(); } }, icon(x.show ? 'eyeOff' : 'eye', 16));
    // A click anywhere in the dialog outside the « To » menu folds it (composedPath: a re-render may have dropped the target).
    const fold = (e: Event) => { if (x.menu && !e.composedPath().some(n => (n as Element).classList?.contains('sec-to-wrap'))) { x.menu = false; render(); } };
    return h('div', { class: 'pal-wrap', 'data-k': 'secret' },
      h('div', { class: 'scrim', onclick: close }),
      h('div', { class: 'dlg sec-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sec-t', onkeydown: keys, onclick: fold },
        h('div', { class: 'sec-hd' }, h('span', { class: 'sec-ic' }, icon('key', 20)),
          h('div', {}, h('h2', { id: 'sec-t' }, t('secret_dlg', { agent })), h('div', { class: 'sec-sub' }, t('secret_sub')))),
        h('div', { class: 'sec-bd' },
          h('div', { class: 'sp-field' }, h('label', { class: 'label', for: 'sec-to' }, t('secret_to')), picker(x)),
          h('div', { class: 'sp-field' }, h('span', { class: 'label', id: 'sec-kind-l' }, t('secret_kind')),
            h('div', { class: 'sec-kinds', role: 'radiogroup', 'aria-labelledby': 'sec-kind-l' },
              ...SECRET_KINDS.map(kd => h('button', { class: `sec-kind${kd === x.kind ? ' on' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(kd === x.kind), 'data-kind': kd,
                onclick: () => { x.kind = kd; x.show = false; render(); } }, icon(KIND_ICON[kd], 14), t(`secret_kind_${kd}` as Key))))),
          field('sec-name', t('secret_name'), h('input', { id: 'sec-name', class: 'sec-mono', value: x.name, maxlength: 64, placeholder: 'DB_PASSWORD', autocomplete: 'off', spellcheck: 'false', onkeydown: keys, oninput: set(v => { x.name = v; }) })),
          field('sec-value', t('secret_value'), h('div', { class: 'sec-val-wrap' }, value, eye)),
          h('div', { class: 'sec-note' }, icon('shield', 15), h('span', {}, t(x.kind === 'totp' ? 'secret_hint_totp' : 'secret_hint', { agent }))),
          x.err ? h('div', { class: 'err dlg-err', role: 'alert' }, x.err) : null),
        h('div', { class: 'dlg-btns sec-ft' },
          h('button', { class: 'btn ghost', type: 'button', onclick: close }, t('cancel')),
          h('button', { class: 'btn pri', type: 'button', disabled: x.busy, onclick: () => void send() }, x.busy ? t('secret_sending') : t('secret_send')))));
  }
  return { open, dialog };
}
