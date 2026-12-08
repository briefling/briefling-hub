// Secret an agent offers to a human (tool `secret_offer`, hub/src/secretoffer.ts, scheme in protocol/secret.ts): the
// line « Milan offers DB_PASSWORD to you » with a Reveal button for that human only. The click makes an ephemeral key
// in this tab (client/src/secret.ts revealKey), the agent's plugin seals the value for it and forgets it; the dialog
// shows it masked with Show and Copy. Once closed, the value is gone from the tab too: it was revealed once.
import type { Message } from '../../protocol/frames.ts';
import type { Key } from './i18n.ts';
import type { UiKit } from './modules.ts';
import { openOfferBytes, revealKey } from './secret.ts';

export interface SecretOfferDeps { cap(agent: string): string; fullDate(ts: number): string; hhmm(ts: number): string; size(bytes: number): string }
export interface SecretOfferModule { line(m: Message): HTMLElement; dialog(): HTMLElement | null }

/** Error code of a reveal → its text key (the agent's name goes in as {agent}). */
export const revealErr = (code: string | undefined): Key =>
  code === 'secret_gone' ? 'err_offer_gone' : code === 'not_connected' ? 'err_offer_offline' : code === 'forbidden' ? 'err_offer_forbidden' : 'err_offer_failed';

export function secretOfferModule(k: UiKit, d: SecretOfferDeps): SecretOfferModule {
  const { h, icon, t, render, request, me, personName } = k;
  const busy = new Set<string>(), errs = new Map<string, string>();
  // A text value (shown masked, Copy) or a file's bytes (Download under its name, never shown).
  type Shown = { m: Message; value: string; bytes: Uint8Array | null; show: boolean; copied: boolean; saved: boolean };
  let shown: Shown | null = null;
  const close = () => { shown?.bytes?.fill(0); shown = null; render(); }; // the value goes with the state, nothing else holds it
  if (typeof document !== 'undefined') document.addEventListener('keydown', e => { if (shown && e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); close(); } });

  async function reveal(m: Message) {
    const s = m.secret!, th = k.thread(m.thread);
    if (!th || busy.has(m.id)) return;
    busy.add(m.id); errs.delete(m.id); render();
    const agent = d.cap(s.agent);
    const fail = (code?: string) => { busy.delete(m.id); errs.set(m.id, t(revealErr(code), { agent })); render(); };
    let key;
    try { key = await revealKey(); } catch { return fail(); }
    const r = await request({ type: 'secretoffer.reveal', thread: m.thread, msg: m.id, epk: key.epk }, 30000, true);
    if (r?.type !== 'secretoffer.sealed') return fail(r?.type === 'error' ? r.code : undefined);
    let value = '', bytes: Uint8Array | null = null;
    try {
      const raw = await openOfferBytes(key, r.key, { space: th.space, thread: m.thread, msg: m.id, agent: s.agent, name: s.name, kind: s.kind, file: s.file }, r.iv, r.ct);
      if (s.kind === 'file') bytes = raw; else value = new TextDecoder('utf-8', { fatal: true }).decode(raw);
    } catch { return fail(); }
    busy.delete(m.id); shown = { m, value, bytes, show: false, copied: false, saved: false }; render();
  }

  function line(m: Message) {
    const s = m.secret!, mine = s.to === me(), agent = d.cap(s.agent);
    const to = personName(s.to!) ?? t('member_id', { id: s.to!.slice(0, 6) });
    const name = s.kind === 'file' && s.file ? `${s.name} (${s.file})` : s.name;
    const text = mine ? t('offer_line_me', { agent, name }) : t('offer_line', { agent, name, to });
    const st = s.status === 'offered' ? (mine ? null : h('span', { class: 'sec-st offered' }, t('offer_offered')))
      : h('span', { class: `sec-st ${s.status}` }, t(s.status === 'revealed' ? 'offer_revealed' : 'offer_expired'));
    const btn = mine && s.status === 'offered' ? h('button', { class: 'btn ghost sec-reveal', type: 'button', 'data-k': `sec-reveal:${m.id}`, disabled: busy.has(m.id),
      onclick: () => void reveal(m) }, icon('eye', 14), busy.has(m.id) ? t('offer_revealing') : t('offer_reveal')) : null;
    const err = errs.get(m.id);
    return h('div', { class: 'm system sec-line sec-offer', title: d.fullDate(m.at), 'data-offer': m.id }, h('span', { class: 'm-gut' }, d.hhmm(m.at)),
      h('div', { class: 'md' }, icon('key', 13) as unknown as Node, ' ', text, st ? ' · ' : null, st, btn ? ' ' : null, btn,
        err ? h('div', { class: 'err sec-err', role: 'alert' }, err) : null));
  }

  function dialog() {
    const x = shown;
    if (!x) return null;
    const s = x.m.secret!, agent = d.cap(s.agent), multi = s.kind === 'private_key';
    if (x.bytes) return fileDialog(x, x.bytes, s.file || s.name, agent);
    const val = multi
      ? h('textarea', { id: 'offer-value', class: `sec-val${x.show ? '' : ' masked'}`, readonly: true, rows: 6, spellcheck: 'false' })
      : h('input', { id: 'offer-value', type: x.show ? 'text' : 'password', readonly: true, autocomplete: 'off', spellcheck: 'false', 'data-1p-ignore': 'true', 'data-lpignore': 'true' });
    (val as HTMLInputElement).value = x.value;
    const copy = async () => { try { await navigator.clipboard.writeText(x.value); x.copied = true; } catch { x.copied = false; } render(); };
    return h('div', { class: 'pal-wrap', 'data-k': 'offer' },
      h('div', { class: 'scrim', onclick: close }),
      h('div', { class: 'dlg sec-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'offer-t' },
        h('div', { class: 'sec-hd' }, h('span', { class: 'sec-ic' }, icon('key', 20)),
          h('div', {}, h('h2', { id: 'offer-t' }, t('offer_dlg', { name: s.name, agent })), h('div', { class: 'sec-sub' }, t(`secret_kind_${s.kind}` as Key)))),
        h('div', { class: 'sec-bd' },
          h('div', { class: 'sp-field' }, h('div', { class: 'sec-val-wrap' }, val,
            h('button', { class: 'sec-eye', type: 'button', 'data-k': 'offer-eye', 'aria-pressed': String(x.show), title: t(x.show ? 'secret_hide' : 'secret_show'),
              'aria-label': t(x.show ? 'secret_hide' : 'secret_show'), onclick: () => { x.show = !x.show; render(); } }, icon(x.show ? 'eyeOff' : 'eye', 16)))),
          h('div', { class: 'sec-note' }, icon('shield', 15), h('span', {}, t('offer_once', { agent })))),
        h('div', { class: 'dlg-btns sec-ft' },
          h('button', { class: 'btn ghost', type: 'button', onclick: close }, t('offer_close')),
          h('button', { class: 'btn pri sec-act', type: 'button', 'data-k': 'offer-copy', onclick: () => void copy() }, icon(x.copied ? 'check' : 'copy', 15), x.copied ? t('offer_copied') : t('offer_copy')))));
  }
  function fileDialog(x: Shown, bytes: Uint8Array, file: string, agent: string) {
    const s = x.m.secret!;
    const save = () => { // a Blob link clicked then revoked: the bytes reach the downloads folder, nothing stays in the page
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/octet-stream' }));
      const a = document.createElement('a');
      a.href = url; a.download = file; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      x.saved = true; render();
    };
    return h('div', { class: 'pal-wrap', 'data-k': 'offer' },
      h('div', { class: 'scrim', onclick: close }),
      h('div', { class: 'dlg sec-dlg', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'offer-t' },
        h('div', { class: 'sec-hd' }, h('span', { class: 'sec-ic' }, icon('file', 20)),
          h('div', {}, h('h2', { id: 'offer-t' }, t('offer_dlg', { name: s.name, agent })), h('div', { class: 'sec-sub' }, t('secret_kind_file')))),
        h('div', { class: 'sec-bd' },
          h('div', { class: 'sec-file', 'data-k': 'offer-file' }, icon('file', 16), h('span', { class: 'sec-file-n' }, file), h('span', { class: 'sec-file-s' }, d.size(bytes.length))),
          h('div', { class: 'sec-note' }, icon('shield', 15), h('span', {}, t('offer_file_once', { agent })))),
        h('div', { class: 'dlg-btns sec-ft' },
          h('button', { class: 'btn ghost', type: 'button', onclick: close }, t('offer_close')),
          h('button', { class: 'btn pri sec-act', type: 'button', 'data-k': 'offer-save', onclick: save }, icon(x.saved ? 'check' : 'download', 15), x.saved ? t('offer_saved') : t('offer_save')))));
  }
  return { line, dialog };
}
