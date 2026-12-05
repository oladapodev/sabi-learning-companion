// Page-level motion: the top bar gets one hairline once you scroll. (Headings: Heading.tsx.)

/** The top bar shows one hairline once the page is scrolled. */
export function setupPage(root: HTMLElement) {
  const nav = root.querySelector<HTMLElement>('.nv');
  let ticking = false, stuck = false;
  const paint = () => { ticking = false; const s = root.scrollTop > 8; if (s !== stuck) { stuck = s; nav?.classList.toggle('stuck', s); } };
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(paint); } };
  root.addEventListener('scroll', onScroll, { passive: true });
  return () => root.removeEventListener('scroll', onScroll);
}
