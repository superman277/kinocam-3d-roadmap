/**
 * The marker of the chosen tab, button or tool glides from one to the next instead of jumping.
 * Works for every group whose chosen button carries .is-active.
 */
export function glideMarkers(root = document, groups = '.win-nav, .phase-seg, .seg, .leica-rail__top') {
  for (const box of root.querySelectorAll(groups)) {
    if (box.classList.contains('has-ink')) continue;
    const ink = document.createElement('i');
    ink.className = 'ink';
    ink.setAttribute('aria-hidden', 'true');
    box.append(ink);
    box.classList.add('has-ink');
    let hidden = true;
    const place = () => {
      const a = box.querySelector('.is-active');
      if (!a || !a.offsetWidth) { ink.style.opacity = '0'; hidden = true; return; }
      if (hidden) ink.style.transition = 'none';             // appears in place, moves from then on
      ink.style.transform = `translate(${a.offsetLeft}px,${a.offsetTop}px)`;
      ink.style.width = a.offsetWidth + 'px';
      ink.style.height = a.offsetHeight + 'px';
      if (hidden) { void ink.offsetWidth; ink.style.transition = ''; hidden = false; }
      ink.style.opacity = '1';
    };
    new MutationObserver(place).observe(box, {subtree: true, attributes: true, attributeFilter: ['class', 'hidden']});
    new ResizeObserver(place).observe(box);
    document.fonts?.ready.then(place);
    place();
  }
}
