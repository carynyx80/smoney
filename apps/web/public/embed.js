/*! Okxmoney tip button embed. Usage:
 * <script src="https://www.okxmoney.ink/embed.js" data-okxmoney-button data-to="x:jordanlee" data-amount="5"></script>
 */
(function () {
  'use strict';
  var STYLE_ID = 'okxmoney-embed-style';
  var CSS =
    '.okxmoney-tip{display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 18px 0 6px;border-radius:999px;' +
    'background:#000;color:#fff;border:1px solid rgba(255,255,255,.14);font:600 14px/1 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;' +
    'text-decoration:none;cursor:pointer;transition:border-color .2s cubic-bezier(.2,.8,.2,1),transform .15s;box-shadow:0 4px 18px rgba(0,0,0,.25)}' +
    '.okxmoney-tip:hover{border-color:rgba(255,255,255,.3)}.okxmoney-tip:active{transform:scale(.97)}' +
    '.okxmoney-tip:focus-visible{outline:none;box-shadow:0 0 0 3px rgba(155,92,255,.45)}' +
    '.okxmoney-tip__mark{display:inline-grid;place-items:center;width:28px;height:28px;border-radius:999px;background:linear-gradient(135deg,#9b5cff,#19f0a0)}';

  function originFrom(script) {
    try { return new URL(script.src, window.location.href).origin; } catch (e) { return 'https://www.okxmoney.ink'; }
  }

  function parseTo(to) {
    var raw = String(to || '').trim().replace(/^@/, '');
    var i = raw.indexOf(':');
    var platform = i > -1 ? raw.slice(0, i) : 'okxmoney';
    var handle = (i > -1 ? raw.slice(i + 1) : raw).replace(/^@/, '');
    return { platform: platform.toLowerCase(), handle: handle };
  }

  function mark() {
    return '<span class="okxmoney-tip__mark" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 32 32" fill="none">' +
      '<path d="M26.2 22.4A12 12 0 1 1 28 16v1.6c0 2-1.4 3.4-3.2 3.4-1.4 0-2.4-.8-2.8-2" stroke="#000" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M19.6 11.6c-.8-1.1-2.1-1.7-3.6-1.7-2.1 0-3.6 1.1-3.6 2.7 0 3.7 7.4 2.2 7.4 6 0 1.7-1.6 2.9-3.8 2.9-1.7 0-3.1-.7-3.9-1.9" stroke="#000" stroke-width="3" stroke-linecap="round"/></svg></span>';
  }

  function render(script) {
    if (script.getAttribute('data-okxmoney-rendered')) return;
    script.setAttribute('data-okxmoney-rendered', '1');
    var to = parseTo(script.getAttribute('data-to'));
    if (!to.handle) return;
    var amount = script.getAttribute('data-amount') || '';
    var label = script.getAttribute('data-label') || 'Tip with Okxmoney';
    var url = originFrom(script) + '/tip/' + encodeURIComponent(to.handle) +
      '?amount=' + encodeURIComponent(amount) + '&platform=' + encodeURIComponent(to.platform);
    var a = document.createElement('a');
    a.className = 'okxmoney-tip';
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.setAttribute('aria-label', label + ' to @' + to.handle);
    a.innerHTML = mark();
    var span = document.createElement('span');
    span.textContent = label + (amount ? ' · $' + amount : '');
    a.appendChild(span);
    a.addEventListener('click', function (e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      var w = window.open(url, 'okxmoney-tip', 'width=440,height=720');
      if (w) { try { w.opener = null; } catch (err) { /* noop */ } }
      else window.location.href = url;
    });
    script.parentNode && script.parentNode.insertBefore(a, script.nextSibling);
  }

  function init() {
    if (!document.getElementById(STYLE_ID)) {
      var s = document.createElement('style');
      s.id = STYLE_ID;
      s.textContent = CSS;
      (document.head || document.documentElement).appendChild(s);
    }
    var nodes = document.querySelectorAll('script[data-okxmoney-button]');
    for (var i = 0; i < nodes.length; i++) render(nodes[i]);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
