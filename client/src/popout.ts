// « Open in a window » (documents and agent previews): a popup of the app's own origin, an empty page with the app's
// stylesheet (client/popout.html; not `about:blank`, whose requests Playwright never routes), that the app fills with
// the same DOM it draws in its pane or overlay. Why not a page of the preview origin: an HTML document opened there at
// the top level could navigate itself to any site (its sandbox ends with its page), and that site
// would hold `window.opener`, the briefling tab (reverse tabnabbing); in our popup the document stays in the same
// sandboxed frame as in the pane (client/preview/docframe.ts), whose sandbox follows every navigation. Same for a
// preview: the overlay's viewer frame moves to the popup, the same session and gates (client/preview/bridge.ts), no
// visitor link minted (it would replace a guest's one). The popup lives as long as the tab: closing or reloading the
// tab closes it. Not offered on a phone nor in the iOS installed app (no windows there). DOM-free rule below, tested
// in client/test/popout.test.ts.
import { phoneOs } from './pinapp.ts';

/** The button shows: a desktop browser (no phone or tablet OS), wide enough for two windows, not iOS's home-screen app. */
export const popoutOk = (os: 'ios' | 'android' | null, width: number, iosApp: boolean) => os === null && !iosApp && width > 700;
/** popoutOk for this browser, now. */
export const popoutHere = () => popoutOk(phoneOs(navigator.userAgent, navigator.maxTouchPoints), innerWidth, document.documentElement.classList.contains('ios-app'));

/** « Open preview » goes straight to its own window (no overlay first) where the button shows; voice stays in the app
 *  (its panel docks in the composer, the microphone runs in this page). */
export const previewInWindow = (p: { voice?: boolean }, here: boolean) => here && !p.voice;

/** The empty page of this origin the popup loads (client/popout.html: the stylesheet, no script). */
export const POPOUT_PATH = '/popout.html';

/** Opens the popup, waits for its page, gives it the app's theme and language, titled `title`; null when the browser
 *  blocked it or it never loaded. `onGone` runs once when it closes (its own close button, or the tab going away). */
export function openPopout(title: string, onGone: () => void, size = { w: 1000, h: 760 }): Promise<Window | null> {
  const w = window.open(POPOUT_PATH, '_blank', `popup,width=${Math.min(size.w, screen.availWidth)},height=${Math.min(size.h, screen.availHeight)}`);
  if (!w) return Promise.resolve(null);
  const t0 = Date.now();
  return new Promise(done => {
    const tick = () => {
      let ready = false;
      try { ready = w.location.pathname === POPOUT_PATH && w.document.readyState === 'complete'; } catch { ready = false; }
      if (ready) { done(fill(w, title, onGone)); return; }
      if (w.closed || Date.now() - t0 > 10_000) { if (!w.closed) w.close(); done(null); return; }
      window.setTimeout(tick, 30);
    };
    tick();
  });
}

function fill(w: Window, title: string, onGone: () => void): Window {
  const d = w.document, root = document.documentElement, r = d.documentElement;
  d.title = title;
  r.lang = root.lang;
  r.className = root.className;
  const theme = root.getAttribute('data-theme'); if (theme !== null) r.setAttribute('data-theme', theme);
  r.style.cssText = root.style.cssText; // CSSOM, not a style attribute: the CSP (style-src 'self') allows it
  r.classList.add('popout');
  let gone = false;
  const bye = () => { if (gone) return; gone = true; window.clearInterval(t); onGone(); };
  w.addEventListener('pagehide', bye);
  window.addEventListener('pagehide', () => { if (!w.closed) w.close(); bye(); });
  // A slow look-out too: pagehide of a popup is not fired by every browser when its window closes.
  const t = window.setInterval(() => { if (w.closed) bye(); }, 1000);
  return w;
}
