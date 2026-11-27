// Layout sweep, run inside the page (page.evaluate(sweep, opts)). Returns a list of human-readable problems:
//   PAGE  the document scrolls horizontally
//   OUT   a visible element sticks out of the viewport (left/right) and no ancestor clips or scrolls it
//   CLIP  a text leaf is wider than its own box and is cut without an ellipsis
//   CUT   a text leaf sticks out of an ancestor that hides overflow (text cut off by the container)
//   SCROLLX a container (e.g. #main) scrolls sideways; opts.scrollX lists selectors where that is intended
// Intended cases are allowed: ellipsis, horizontal scroll containers (overflow-x auto/scroll),
// form controls, and anything inside opts.ignore selectors.
// eslint-disable-next-line no-unused-vars
function sweep(opts = {}) {
  const root = opts.root ? document.querySelector(opts.root) : document.body;
  const ignore = ['.ptr', ...(opts.ignore || [])].join(',');
  const allowX = (opts.scrollX || []).join(',');
  const vw = document.documentElement.clientWidth;
  const out = [];
  const seen = new Set();
  const SKIP_TAGS = new Set(['INPUT', 'SELECT', 'TEXTAREA', 'CANVAS', 'IMG', 'VIDEO', 'svg', 'path', 'OPTION', 'BR', 'STYLE', 'SCRIPT']);
  const name = (e) => {
    const cls = typeof e.className === 'string' ? e.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
    return e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (cls ? '.' + cls : '');
  };
  const path = (e) => { const p = []; for (let x = e; x && x !== document.body && p.length < 4; x = x.parentElement) p.unshift(name(x)); return p.join(' > '); };
  const txt = (e) => (e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const add = (kind, e, extra) => { const k = kind + ' ' + path(e); if (seen.has(k)) return; seen.add(k); out.push(`${kind} ${path(e)}${extra ? ' ' + extra : ''} "${txt(e)}"`); };
  const shown = (e) => { for (let x = e; x; x = x.parentElement) { const cs = getComputedStyle(x); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false; } return true; };
  const clipsX = (cs) => ['hidden', 'clip', 'auto', 'scroll'].includes(cs.overflowX);
  const ellipsis = (e) => { for (let x = e, i = 0; x && i < 3; x = x.parentElement, i++) if (getComputedStyle(x).textOverflow === 'ellipsis') return true; return false; };

  if (document.documentElement.scrollWidth > vw + 1) out.push(`PAGE scrolls horizontally: content ${document.documentElement.scrollWidth}px in a ${vw}px viewport`);
  for (const e of root.querySelectorAll('*')) {
    if (SKIP_TAGS.has(e.tagName) || (ignore && e.closest(ignore))) continue;
    const r = e.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (!shown(e)) continue;
    // OUT: no ancestor clips or scrolls it, so it is really outside the screen
    if (r.right > vw + 1 || r.left < -1) {
      let clipped = false;
      for (let x = e.parentElement; x && x !== document.documentElement; x = x.parentElement) if (clipsX(getComputedStyle(x))) { clipped = true; break; }
      if (!clipped) add('OUT', e, `[${Math.round(r.left)}..${Math.round(r.right)} of ${vw}]`);
    }
    const cs = getComputedStyle(e);
    // SCROLLX: a container that scrolls sideways although it is not meant to (opts.scrollX lists the ones that are)
    if (['auto', 'scroll'].includes(cs.overflowX) && e.scrollWidth > e.clientWidth + 1 && !(allowX && e.matches(allowX))) add('SCROLLX', e, `[${e.scrollWidth}px content in ${e.clientWidth}px]`);
    const leafText = e.children.length === 0 && txt(e);
    if (!leafText) continue;
    if (e.scrollWidth > e.clientWidth + 1 && cs.overflowX !== 'visible' && !ellipsis(e) && !['auto', 'scroll'].includes(cs.overflowX)) add('CLIP', e, `[${e.scrollWidth}px text in ${e.clientWidth}px]`);
    // CUT: text sticking out of the nearest ancestor that hides overflow (a scroll container is fine)
    for (let x = e.parentElement; x && x !== document.body; x = x.parentElement) {
      const xs = getComputedStyle(x);
      if (['auto', 'scroll'].includes(xs.overflowX)) break;
      if (['hidden', 'clip'].includes(xs.overflowX)) {
        const pr = x.getBoundingClientRect();
        if ((r.left < pr.left - 1 || r.right > pr.right + 1) && !ellipsis(e)) add('CUT', e, `[text ${Math.round(r.left)}..${Math.round(r.right)}, box ${Math.round(pr.left)}..${Math.round(pr.right)} (${name(x)})]`);
        break;
      }
    }
  }
  return out;
}
module.exports = { sweep };
