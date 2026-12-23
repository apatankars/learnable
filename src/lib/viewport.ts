// Mobile browsers lay the on-screen keyboard over the page instead of resizing
// it. Track the visible height so the answer box and the map both stay in view.
export function trackVisibleHeight(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const update = () => {
    if (viewport.scale > 1.01) return; // pinch-zoomed, not a keyboard
    const covered = window.innerHeight - viewport.height > 80;
    if (covered) {
      document.documentElement.style.setProperty('--vvh', `${Math.round(viewport.height)}px`);
      window.scrollTo(0, 0);
    } else {
      document.documentElement.style.removeProperty('--vvh');
    }
  };
  viewport.addEventListener('resize', update);
}
