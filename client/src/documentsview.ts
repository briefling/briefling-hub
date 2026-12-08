// Agents' documents in the client (plan « Documents des agents », protocol/documents.ts, hub/src/documents.ts): the
// card in the conversation (title, format, version) and the pane it opens, at the right of the conversation on a wide
// screen, full screen on a phone (style.css `.docp`). Markdown is drawn by the messages' engine (renderMarkdown); HTML
// runs in a sandboxed frame on the preview origin (isolation and contract: client/preview/docframe.ts), its text posted
// to the frame once it says it is ready; no preview origin configured = no preview, Copy and Download only. Read only (no human edit in v1): a version picker,
// Copy, Download. Texts come from the hub per version (`doc.get`, signed member read) and are cached for the tab.
// « Open in a window » (client/src/popout.ts): the same pane drawn in a popup of the app's origin, the HTML still in its
// sandboxed frame; the window follows the new versions (`Thread.docs`) and lives as long as the tab.
// Plugged in by main.ts through client/src/modules.ts (`ConvPaneModule`); rules in client/src/documents.ts.
import type { Message, PublicThread } from '../../protocol/frames.ts';
import type { DocCard, DocInfo } from '../../protocol/documents.ts';
import type { ConvPaneModule, UiKit } from './modules.ts';
import { docFileName, docKey, docMime, shownVersion } from './documents.ts';
import { previewBase } from './preview.ts';
import { DOC_PATH, DOC_SANDBOX, isDocReady, type DocText } from '../preview/docframe.ts';
import { openPopout, popoutHere } from './popout.ts';
import type { OpenItem } from './openbar.ts';

export interface DocumentsDeps {
  /** Markdown of a space drawn like a message. */
  md(text: string, space: string): DocumentFragment;
  fmtSize(n: number): string;
  iconBtn(name: string, text: string, onclick: (e: Event) => void, extra?: Record<string, any>): HTMLElement;
  /** Config `previewUrl` (origin of the HTML documents' frame), absent = no HTML preview. */
  previewUrl: string | undefined;
}

type Open = { space: string; thread: string; doc: string; card: DocCard; picked: number | null };
type Got = { info: DocInfo; text: string } | { err: string };

export function documentsModule(k: UiKit, d: DocumentsDeps): ConvPaneModule {
  const { h, t, icon, render } = k;
  let open: Open | null = null;
  const texts = new Map<string, Got>();
  const asked = new Set<string>();
  /** Last version list seen per document (the picker keeps it while another version loads). */
  const infos = new Map<string, DocInfo>();
  let copied = '';
  let copiedTimer: number | undefined;
  /** Documents open in their own window, by `<thread> <doc>`; `head`/`body`: what was drawn there last. */
  const wins = new Map<string, { w: Window; o: Open; head: string; body: string }>();
  const redraw = () => { render(); drawWins(); };

  async function load(o: Open, n: number) {
    const key = docKey(o.doc, n);
    if (asked.has(key)) return;
    asked.add(key);
    const r = await k.request({ type: 'doc.get', space: o.space, thread: o.thread, doc: o.doc, version: n }, 10_000, true);
    if (r?.type === 'doc.text') { texts.set(key, { info: r.doc, text: r.text }); infos.set(o.doc, r.doc); }
    else texts.set(key, { err: r?.type === 'error' ? k.errText(r.code) : t('doc_err') }); // shown, not retried on each render
    redraw();
  }
  function show(m: Message, th: PublicThread) {
    open = { space: th.space, thread: th.id, doc: m.doc!.id, card: m.doc!, picked: null };
    // A version that failed (offline, timeout) is asked again on the next opening.
    for (const [key, g] of texts) if ('err' in g) { texts.delete(key); asked.delete(key); }
    render();
  }
  /** `refocus`: closed from the keyboard (Esc), the focus goes back to the card's button. */
  function close(refocus = false) {
    if (!open) return;
    const doc = open.doc; open = null; render();
    if (refocus) (document.querySelector(`.conv [data-doc="${CSS.escape(doc)}"] .docc-open`) as HTMLElement | null)?.focus({ preventScroll: true });
  }
  const PV_BASE = previewBase(d.previewUrl);
  // The frame (opaque origin, so `e.origin` is 'null') says it is ready: answer it with the text of the version it shows
  // (its `data-key`), and only if it is one of ours. A new version = a new `src`, so a new load and a new ready.
  // A frame in a document's window posts to that window: the same listener is put on each one (popOut).
  function onReady(e: MessageEvent) {
    if (e.origin !== 'null' || !isDocReady(e.data)) return;
    const docs = [document, ...Array.from(wins.values(), x => x.w).filter(w => !w.closed).map(w => w.document)];
    const f = docs.flatMap(d => Array.from(d.querySelectorAll<HTMLIFrameElement>('.docp-frame'))).find(x => x.contentWindow === e.source);
    const got = f?.dataset.key ? texts.get(f.dataset.key) : undefined;
    if (!f?.contentWindow || !got || !('text' in got)) return;
    const text: DocText = { bd: 1, type: 'doc.text', html: got.text };
    // On the port the frame sent: in a window, a message posted from here would come from this tab, not from the frame's
    // parent, and the frame takes only its parent's. A frame without a port (page cached from before): to its window.
    if (e.ports[0]) e.ports[0].postMessage(text); else f.contentWindow.postMessage(text, '*');
  }
  window.addEventListener('message', onReady);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && open && !e.defaultPrevented) { e.preventDefault(); close(true); } });

  const fmtLabel = (c: { format: DocCard['format'] }) => t(c.format === 'md' ? 'doc_md' : 'doc_html');

  function card(m: Message, th: PublicThread) {
    const c = m.doc!;
    // The card is redrawn with each new version (same message): the open pane follows it.
    if (open?.doc === c.id && open.thread === th.id) open.card = c;
    const w = wins.get(`${th.id} ${c.id}`); if (w && w.o.card.version < c.version) w.o.card = c;
    const on = open?.doc === c.id && open.thread === th.id;
    // A tap anywhere on the card opens it (the button is its keyboard and screen-reader way in; its click bubbles here).
    return h('div', { class: `propose k-doc docc${on ? ' on' : ''}`, 'data-t': 'doc-card', 'data-doc': c.id, onclick: () => on ? close() : show(m, th) },
      k.cardBand('file', c.title, t('card_by', { agent: k.personName(m.author.id) ?? m.author.id })),
      h('div', { class: 'k-body docc-body' },
        h('span', { class: 'docc-meta' }, `${fmtLabel(c)} · ${t('doc_v', { n: c.version })} · ${d.fmtSize(c.size)}`),
        h('button', { class: 'btn pri docc-open', type: 'button', 'data-t': 'doc-open', 'aria-pressed': String(on) },
          ...k.go(t(on ? 'doc_shown' : 'doc_open')))));
  }

  function download(w: Window, n: number, text: string, format: DocCard['format'], title: string) {
    const href = URL.createObjectURL(new Blob([text], { type: docMime(format) }));
    const a = w.document.createElement('a'); a.href = href; a.download = docFileName(title, format, n); w.document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  }

  function pane(thread: string) {
    const o = open;
    return o && o.thread === thread ? view(o, false) : null;
  }

  /** The pane of `o`: at the right of the conversation, or alone in its window (`win`: no Close nor « Open in a window »). */
  function view(o: Open, win: boolean) {
    const latest = o.card.version, n = shownVersion(o.picked, latest), key = docKey(o.doc, n), got = texts.get(key);
    if (!got) void load(o, n);
    const info = got && 'info' in got ? got.info : infos.get(o.doc);
    const v = info?.versions.find(x => x.n === n);
    const title = v?.title ?? o.card.title, format = v?.format ?? o.card.format;
    const versions = Array.from({ length: latest }, (_, i) => latest - i);
    const text = got && 'text' in got ? got.text : null;
    // The window the button is in (a document's own window: its clipboard, the focused one, and its download).
    const winOf = (e: Event) => (e.currentTarget as Node | null)?.ownerDocument?.defaultView ?? window;
    const copy = (e: Event) => {
      const clip = winOf(e).navigator.clipboard;
      if (text === null || !clip) return;
      void clip.writeText(text).then(() => {
        copied = key; redraw(); window.clearTimeout(copiedTimer);
        copiedTimer = window.setTimeout(() => { copied = ''; redraw(); }, 1500);
      });
    };
    const when = v ? k.since(v.at) : '';
    const body = !got ? h('p', { class: 'det-muted', 'data-t': 'doc-loading' }, t('ex_loading'))
      : 'err' in got ? h('div', { class: 'err', role: 'status', 'data-t': 'doc-err' }, got.err)
      : format === 'html' && !PV_BASE ? h('div', { class: 'docp-soon', 'data-t': 'doc-html-off' }, icon('file', 28) as unknown as Node, h('p', {}, t('doc_html_off')))
      : format === 'html' ? h('iframe', { class: 'docp-frame', 'data-t': 'doc-frame', 'data-key': key, sandbox: DOC_SANDBOX, referrerpolicy: 'no-referrer', title,
        src: `${PV_BASE}${DOC_PATH}?k=${encodeURIComponent(key)}` })
      : h('div', { class: 'md docp-md', 'data-t': 'doc-md' }, d.md(got.text, o.space));
    return h(win ? 'main' : 'aside', { class: `docp${win ? ' docw' : ''}`, 'aria-label': title, 'data-t': 'doc-pane', 'data-doc': o.doc,
      'data-sig': JSON.stringify([key, got ? 'err' in got ? got.err : 'ok' : '']) },
      // One header: the version is a small chip in the grey line (plain text while there is only one),
      // Copy and Download are icons beside Close; their names stay for screen readers and as tooltips.
      h('div', { class: 'docp-head' },
        h('div', { class: 'docp-tit' }, h('div', { class: 'docp-t' }, title),
          h('div', { class: 'docp-s' }, [fmtLabel({ format }), v ? `${k.personName(v.by) ?? v.by} · ${when}` : ''].filter(Boolean).join(' · '),
            versions.length > 1
              // The chip shows « v2 ▾ »; the real select lies on it, transparent, at the touch fields' 16 px (no iOS zoom).
              ? h('label', { class: 'docp-ver' }, h('span', { class: 'vh' }, t('doc_version')), h('span', { class: 'docp-vt', 'aria-hidden': 'true' }, t('doc_vs', { n })),
                h('select', { 'data-t': 'doc-ver', onchange: (e: Event) => { o.picked = Number((e.target as HTMLSelectElement).value); redraw(); } },
                  ...versions.map(x => h('option', { value: String(x), selected: x === n }, x === latest ? t('doc_vs_latest', { n: x }) : t('doc_vs', { n: x })))))
              : h('span', { class: 'docp-v1', 'data-t': 'doc-v' }, ` · ${t('doc_vs', { n })}`))),
        h('button', { class: 'btn ic', type: 'button', 'data-t': 'doc-copy', title: t('doc_copy'), disabled: text === null || !navigator.clipboard, onclick: copy },
          icon(copied === key ? 'check' : 'copy', 16) as unknown as Node, h('span', { class: 'vh' }, t(copied === key ? 'doc_copied' : 'doc_copy'))),
        h('button', { class: 'btn ic', type: 'button', 'data-t': 'doc-dl', title: t('doc_download'), disabled: text === null, onclick: (e: Event) => { if (text !== null) download(winOf(e), n, text, format, title); } },
          icon('download', 16) as unknown as Node, h('span', { class: 'vh' }, t('doc_download'))),
        win || !popoutHere() ? null : d.iconBtn('popout', t('popout'), () => popOut(o), { class: 'btn ic', 'data-t': 'doc-popout' }),
        win ? null : d.iconBtn('x', t('doc_close'), () => close(), { class: 'btn ic docp-x', 'data-t': 'doc-close' })),
      h('div', { class: `docp-body${format === 'html' && PV_BASE && got && 'text' in got ? ' docp-hbody' : ''}` }, body));
  }

  /** The open pane goes to its own window (the one already open for that document comes to the front). */
  function popOut(o: Open) {
    const id = `${o.thread} ${o.doc}`, had = wins.get(id);
    if (had && !had.w.closed) { had.w.focus(); open = null; redraw(); return; }
    let w: Window | null = null;
    void openPopout(o.card.title, () => { if (wins.get(id)?.w === w) wins.delete(id); }).then(x => {
      if (!x) return; // blocked by the browser: the pane stays
      w = x;
      w.addEventListener('message', onReady);
      wins.set(id, { w, o: { ...o }, head: '', body: '' });
      if (open?.doc === o.doc && open.thread === o.thread) open = null;
      redraw();
    });
  }
  /** Draws each document window again where it changed: the head (version, Copy…) on its own, the body (and the HTML
   *  frame, which a move would reload) only for another version or its text arriving. A new version of the document
   *  (`Thread.docs`, even with its conversation closed here) moves a window showing the latest to it. */
  function drawWins() {
    for (const [id, x] of wins) {
      if (x.w.closed) { wins.delete(id); continue; }
      const ld = k.thread(x.o.thread)?.docs?.find(d => d.id === x.o.doc);
      if (ld && ld.version > x.o.card.version) { const { msg: _, at: _at, ...dc } = ld; x.o.card = dc; }
      const el = view(x.o, true), head = el.querySelector('.docp-head')!, body = el.dataset.sig!;
      const sig = head.textContent + (head.querySelector('select') as HTMLSelectElement | null)?.value + head.querySelectorAll(':disabled').length;
      const d = x.w.document, cur = d.querySelector('.docp');
      if (!cur || x.body !== body) { d.body.replaceChildren(el); x.body = body; x.head = sig; }
      else if (x.head !== sig) { cur.querySelector('.docp-head')!.replaceWith(head); x.head = sig; }
      d.title = el.querySelector('.docp-t')!.textContent ?? '';
    }
  }

  // The conversation's documents in the open bar (`Thread.docs`, client/src/openbar.ts): their cards may be far up or
  // out of the loaded window. Open for every member, as the card (reading is a member's right); a tap again closes it.
  function openItems(th: PublicThread): OpenItem[] {
    return (th.docs ?? []).map(c => {
      const { msg, at, ...dc } = c, on = open?.doc === c.id && open.thread === th.id;
      if (on && open!.card.version < dc.version) open!.card = dc; // a new version while open, card not loaded
      const m = { id: msg, thread: th.id, author: { kind: 'agent', id: '' }, type: 'document', text: '', at: 0, doc: dc } as Message;
      return { key: `doc:${c.id}`, kind: 'doc' as const, at: at ?? 0, label: c.title, detail: `${fmtLabel(c)} · ${t('doc_vs', { n: c.version })}`, on,
        toggle: () => on ? close() : show(m, th) };
    });
  }

  return {
    openItems,
    card: { type: 'document', el: (m, th) => m.doc ? card(m, th) : null },
    pane,
    isOpen: thread => !!open && (thread === undefined || open.thread === thread),
    afterRender: drawWins,
    close: () => { if (open) { open = null; render(); } },
  };
}
