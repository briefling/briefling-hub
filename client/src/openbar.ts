// The open bar: what is open in a conversation (its documents, `Thread.docs`; its active previews, screens and voice
// channel, `Thread.previews`) on one 30 px line above the Summary, a pill per item, the latest first. A tap on a pill
// opens or closes that item; the chevron unfolds one row per item over the messages (like the Summary's detail, fixed
// height, scrolled inside), with Open (always at the right edge) and, for a lead, Stop before it. Stop lives in the rows only: a pill never stops anything.
// The detail folds like the Summary's (client/src/sumfold.ts: a human gesture, never the `scroll` event).
// A module in its own file (rule mwteqht0db76ec3f1d11): documentsview.ts and previewview.ts give the items, main.ts
// places the bar.
import type { PublicThread } from '../../protocol/frames.ts';
import type { UiKit } from './modules.ts';

export type OpenKind = 'doc' | 'web' | 'screen' | 'voice';
/** One thing open in the conversation, as its module describes it. */
export interface OpenItem {
  /** Stable key (data-k): `doc:<id>`, `pv:<msg>`. */
  key: string;
  kind: OpenKind;
  /** When it was written / went on (hub time); 0 = unknown (a row written before Dec 2026). */
  at: number;
  /** The pill's text: the document's title, the preview's label, the agent of the voice channel. */
  label: string;
  /** The row's second part (version, agent, port…). */
  detail: string;
  /** Open here now (the document's pane, the preview's overlay or window). */
  on: boolean;
  /** Opens it, or closes it when on; missing = this person cannot (a preview is a lead's). */
  toggle?: () => void;
  /** A lead's Stop (previews only); `busy` while asked, `err` when refused. */
  stop?: () => void;
  busy?: boolean;
  err?: string;
}

const ICON: Record<OpenKind, string> = { doc: 'file', web: 'monitor', screen: 'smartphone', voice: 'mic' };

/** The latest first; items of unknown date keep their given order after the dated ones (stable sort). Each module
 *  gives its own items latest first. */
export function sortItems(items: readonly OpenItem[]): OpenItem[] {
  return [...items].sort((a, b) => b.at - a.at);
}

/** The bar of `th`, null when nothing is open. */
export function openBar(k: Pick<UiKit, 'h' | 't' | 'icon'>, th: PublicThread, given: readonly OpenItem[]): HTMLElement | null {
  const { h, t, icon } = k;
  if (!given.length) return null;
  const items = sortItems(given);
  const ic = (x: OpenItem, size: number) => icon(ICON[x.kind], size) as unknown as Node;
  const kind = (x: OpenItem) => t(x.kind === 'doc' ? 'ob_doc' : x.kind === 'voice' ? 'ob_voice' : x.kind === 'screen' ? 'ob_screen' : 'ob_web');
  const fold = (e: Event) => { const d = (e.currentTarget as Element).closest('details'); if (d) (d as HTMLDetailsElement).open = false; };
  // A pill sits in the <summary>: its click must not toggle the detail.
  const pill = (x: OpenItem) => h('button', {
    class: `ob-pill k-${x.kind}${x.on ? ' on' : ''}`, type: 'button', 'data-k': `ob-pill:${x.key}`, title: `${kind(x)} · ${x.label}`,
    disabled: !x.toggle, 'aria-pressed': x.toggle ? String(x.on) : undefined,
    onclick: (e: Event) => { e.preventDefault(); e.stopPropagation(); x.toggle?.(); },
  }, ic(x, 14), h('span', {}, x.label));
  const row = (x: OpenItem) => h('div', { class: `ob-row k-${x.kind}${x.on ? ' on' : ''}`, 'data-k': `ob-row:${x.key}` },
    h('span', { class: 'ob-ic', 'aria-hidden': 'true' }, ic(x, 14)),
    h('span', { class: 'ob-t', title: x.err || `${x.label} · ${x.detail}` }, h('b', {}, kind(x)), ' · ', x.label,
      x.detail ? h('span', { class: 'ob-d' }, ` · ${x.detail}`) : null, x.err ? h('span', { class: 'err' }, ` · ${x.err}`) : null),
    x.stop ? h('button', { class: 'btn', type: 'button', 'data-k': `ob-stop:${x.key}`, disabled: !!x.busy, onclick: () => x.stop!() }, t('ob_stop')) : null,
    x.toggle ? h('button', { class: `btn${x.on ? '' : ' pri'}`, type: 'button', 'data-k': `ob-open:${x.key}`, 'aria-pressed': String(x.on),
      onclick: (e: Event) => { const was = x.on; x.toggle!(); if (!was) fold(e); } }, t(x.on ? 'ob_close' : 'ob_open')) : null);
  return h('details', { class: 'obar', 'data-k': 'obar', 'data-th': th.id },
    h('summary', { class: 'ob-line', title: t('ob_title'), 'aria-label': t('ob_title') },
      h('span', { class: 'ob-pills' }, ...items.map(pill)),
      items.length > 1 ? h('span', { class: 'ob-n' }, String(items.length)) : null,
      icon('chevronDown', 14) as unknown as Node),
    h('div', { class: 'ob-body', role: 'list' }, ...items.map(row)));
}
