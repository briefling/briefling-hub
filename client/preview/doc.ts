// Loader of `/__viewer/doc.html` (contract and isolation: ./docframe.ts). Inlined into the page by
// scripts/build-client.ts (DOC_CSP allows inline scripts only, never a file). Says it is ready to its parent, takes the
// first document text the parent posts, and writes it over itself: the document's own scripts then run in this
// sandboxed page, under the same CSP.
import { DOC_READY, isDocText } from './docframe.ts';

export type DocEntry = true; // lets a test `import type` this file so `tsc -p .` checks it

let done = false;
function show(x: unknown) {
  if (done || !isDocText(x)) return;
  done = true;
  document.open(); document.write(x.html); document.close();
}
if (window.parent !== window) {
  // The text comes back on the port sent with DOC_READY (only the parent got it): a page opened in its own window
  // (client/src/popout.ts) answers from the app's tab, not from our parent. A message of the parent itself is still
  // taken (an app from before the port).
  const ch = new MessageChannel();
  ch.port1.onmessage = (e) => { show(e.data); ch.port1.close(); };
  window.addEventListener('message', (e) => { if (e.source === window.parent) show(e.data); });
  window.parent.postMessage(DOC_READY, '*', [ch.port2]); // our origin is opaque and the parent's unknown here: no data in it
}
