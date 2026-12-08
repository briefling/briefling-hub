// The Summary is a thin line under the thread's header; a click on it opens its detail over the messages (absolute, it
// pushes nothing). The detail folds again on a click anywhere else, a scroll gesture in the messages or when writing
// starts (main.ts, the composer's focus). Only a human gesture counts as a scroll (wheel, finger), never the `scroll`
// event: the app scrolls by itself (older pages loaded on top, the iPhone loop of topsentinel.ts).

/** Travel (px) of one gesture before the detail folds: a small nudge or a trackpad wobble does not. */
export const FOLD_PX = 40;
/** A wheel pause longer than this starts a new gesture (a trackpad sends many small events per swipe). */
export const WHEEL_GAP_MS = 300;

/** Pixels of a wheel event (`deltaMode` 1 = lines, 2 = pages); negative = up. */
export function wheelPx(deltaY: number, deltaMode: number): number {
  return deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 800 : deltaY;
}

/** Travel of one gesture, either way: `move(px)` adds a step, true once past the threshold. */
export function moveTracker(threshold = FOLD_PX) {
  let acc = 0;
  return {
    move(px: number): boolean {
      acc += Math.abs(px);
      return acc >= threshold;
    },
    reset() { acc = 0; },
  };
}

/** Where a click keeps the detail open: the Summary itself (its line toggles it, its actions and forms live in it) and
 *  the long-press sheet of a « Next » line (nextstepsview.ts), whose action belongs to the open detail. */
export const CLICK_KEEPS = '.sumcard, .sheet-wrap';
/** The details that fold this way, each with where a click keeps it open: the Summary, and the open bar
 *  (client/src/openbar.ts), whose detail lies over the messages the same way. A click on one folds the other. */
export const FOLDABLE: readonly (readonly [string, string])[] = [['.sumcard', CLICK_KEEPS], ['.obar', '.obar']];

/** A click folds the open detail unless it lands in the Summary (or its sheet) or ends a text selection. Nothing
 *  moves when it folds (the detail lies over the messages), so a click on a link or a button folds too. `path` is the
 *  event's composedPath(), fixed at dispatch: the clicked button may be gone from the DOM by the time the click reaches
 *  the document (its handler re-rendered, e.g. « Remind me » turning into its form), and `closest` would then miss the Summary. */
export function clickFolds(path: readonly { matches(selectors: string): boolean }[], selection: string, keeps = CLICK_KEEPS): boolean {
  return path.length > 0 && !path.some(n => n.matches(keeps)) && !selection;
}

/** Wires the gesture listeners once on the document; `fold()` runs on a scroll gesture in a thread's messages, `fold(path)`
 *  on a click that ends no text selection (the caller keeps what the click landed in: clickFolds with its `keeps`).
 *  The click folds on `click`, never on pointerdown: the tap's own action runs first. */
export function installSummaryFold(fold: (path?: readonly Element[]) => void, now: () => number = () => Date.now()): void {
  const tr = moveTracker();
  let lastWheel = 0, touchY: number | null = null, done = false;
  const inMsgs = (t: EventTarget | null) => t instanceof Element && !!t.closest('.conv.work .msgs');
  const step = (px: number) => { if (!done && tr.move(px)) { done = true; fold(); } };
  const start = () => { tr.reset(); done = false; };
  document.addEventListener('wheel', (e: WheelEvent) => {
    if (!inMsgs(e.target) || e.ctrlKey) return; // Ctrl + wheel = pinch zoom
    const t = now();
    if (t - lastWheel > WHEEL_GAP_MS) start();
    lastWheel = t;
    step(wheelPx(e.deltaY, e.deltaMode));
  }, { passive: true, capture: true });
  document.addEventListener('touchstart', (e: TouchEvent) => {
    touchY = e.touches.length === 1 && inMsgs(e.target) ? e.touches[0].clientY : null;
    start();
  }, { passive: true, capture: true });
  document.addEventListener('touchmove', (e: TouchEvent) => {
    if (touchY === null || e.touches.length !== 1) return;
    const y = e.touches[0].clientY;
    step(y - touchY);
    touchY = y;
  }, { passive: true, capture: true });
  document.addEventListener('touchend', () => { touchY = null; }, { passive: true, capture: true });
  document.addEventListener('click', (e: MouseEvent) => {
    const path = e.composedPath().filter((n): n is Element => n instanceof Element);
    if (path.length && !String(window.getSelection() ?? '')) fold(path);
  }, { passive: true });
}

/** « New » on the line: the summary changed since this reader last opened its detail. The first sight of a thread's
 *  summary only records it (not new), so a first visit is not lit everywhere. Kept per device in localStorage, the
 *  `max` most recent threads only. */
export function sumSeen(store: Pick<Storage, 'getItem' | 'setItem'> | null, key = 'briefling.sumSeen', max = 300) {
  let m: Record<string, number> = {};
  try { m = JSON.parse(store?.getItem(key) ?? '{}') ?? {}; } catch { m = {}; }
  const save = () => {
    const ids = Object.keys(m);
    if (ids.length > max) for (const id of ids.sort((a, b) => m[a] - m[b]).slice(0, ids.length - max)) delete m[id];
    try { store?.setItem(key, JSON.stringify(m)); } catch { /* private mode, quota */ }
  };
  return {
    isNew(thread: string, at: number): boolean {
      if (m[thread] === undefined) { m[thread] = at; save(); return false; }
      return at > m[thread];
    },
    seen(thread: string, at: number) { if (!(m[thread] >= at)) { m[thread] = at; save(); } },
  };
}
