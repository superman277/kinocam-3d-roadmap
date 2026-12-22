/**
 * Brings a panel to new HTML by changing only what differs. Bars glide to their new length, a pulsing dot goes on pulsing and an
 * open section stays open, which they would not if the panel was written again.
 */
export function morph(el, html) {
  const next = document.createElement('template');
  next.innerHTML = html;
  walk(el, next.content);
}
function walk(a, b) {
  const x = [...a.childNodes], y = [...b.childNodes];
  if (x.length !== y.length || x.some((n, i) => n.nodeType !== y[i].nodeType || n.nodeName !== y[i].nodeName)) { a.replaceChildren(...y); return; }
  x.forEach((n, i) => {
    const m = y[i];
    if (n.nodeType !== Node.ELEMENT_NODE) { if (n.data !== m.data) n.data = m.data; return; }
    for (const {name, value} of [...m.attributes]) if (n.getAttribute(name) !== value) n.setAttribute(name, value);
    for (const {name} of [...n.attributes]) if (!m.hasAttribute(name)) n.removeAttribute(name);
    if (n.type === 'checkbox') n.checked = m.hasAttribute('checked');
    walk(n, m);
  });
}
