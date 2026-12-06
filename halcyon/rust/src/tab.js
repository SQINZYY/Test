// Injected into every tab (and the toolbar) before page scripts run.
// 1. Browser shortcuts: only real key presses are forwarded, together with a per-session token
//    that page scripts cannot read, so a website cannot trigger browser commands by itself.
// 2. Popup guard: window.open only works right after a click or key press (best effort).
(() => {
  if (window.__halcyon) return;
  Object.defineProperty(window, '__halcyon', { value: true });
  const token = '__HALCYON_TOKEN__';
  // Take the native channel now, before page scripts could wrap it and read the token.
  let post = null;
  try {
    const wv = window.chrome && window.chrome.webview;
    const mh = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ipc;
    if (wv && typeof wv.postMessage === 'function') post = wv.postMessage.bind(wv);
    else if (mh) post = mh.postMessage.bind(mh);
    else if (window.ipc) post = window.ipc.postMessage.bind(window.ipc);
  } catch (_) {}

  const open = window.open;
  if (typeof open === 'function' && window.top === window && !location.href.startsWith('about:')) {
    window.open = function () {
      const ua = navigator.userActivation;
      if (ua && !ua.isActive) return null;
      return open.apply(this, arguments);
    };
  }

  if (!post) return;
  window.addEventListener('keydown', (e) => {
    if (!e.isTrusted) return;
    const k = (e.key || '').toLowerCase();
    const c = e.ctrlKey || e.metaKey, s = e.shiftKey, a = e.altKey;
    let cmd = null;
    if (c && !a) {
      if (k === 't') cmd = s ? 'reopenTab' : 'newTab';
      else if (k === 'n' && s) cmd = 'newPrivateTab';
      else if (k === 'w' || k === 'f4') cmd = 'closeTab';
      else if (k === 'tab') cmd = s ? 'prevTab' : 'nextTab';
      else if (k === 'pagedown') cmd = 'nextTab';
      else if (k === 'pageup') cmd = 'prevTab';
      else if (k === 'l') cmd = 'focusAddress';
      else if (k === 'r') cmd = 'reload';
      else if (k === 'd') cmd = 'bookmark';
      else if (k === 'h') cmd = 'history';
      else if (k === 'b' && s) cmd = 'bookmarks';
      else if (k === 'j') cmd = 'downloads';
      else if (k === 'f') cmd = 'find';
      else if (k === 'p') cmd = 'print';
      else if (k === '=' || k === '+') cmd = 'zoomIn';
      else if (k === '-') cmd = 'zoomOut';
      else if (k === '0') cmd = 'zoomReset';
      else if (/^[1-9]$/.test(k)) cmd = 'tab' + k;
    } else if (a && !c) {
      if (k === 'arrowleft') cmd = 'back';
      else if (k === 'arrowright') cmd = 'forward';
      else if (k === 'home') cmd = 'home';
      else if (k === 'd') cmd = 'focusAddress';
    } else if (!c && !a) {
      if (k === 'f5') cmd = 'reload';
      else if (k === 'f6') cmd = 'focusAddress';
      else if (k === 'f11') cmd = 'fullscreen';
      else if (k === 'f3') cmd = s ? 'findPrev' : 'findNext';
      else if (k === 'escape') {
        // the page keeps its own use of Escape; the browser only closes its find bar
        post(JSON.stringify({ key: 'escape', token }));
        return;
      }
    }
    if (!cmd) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    post(JSON.stringify({ key: cmd, token }));
  }, true);
})();
