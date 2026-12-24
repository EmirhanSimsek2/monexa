/** Taller than any status bar, and less than a keyboard or a split screen takes. */
const MAX_STATUS_BAR = 100;

/**
 * An app installed on iOS covers the status bar, but iOS can report its height without it. The page then ends above the
 * bottom of the screen and leaves an empty strip there. Sets `--app-height` to the real height in that case.
 */
export function correctAppHeight(): void {
  if (!(navigator as Navigator & { standalone?: boolean }).standalone) return; // exists only on iOS
  const root = document.documentElement;
  let lastWidth = 0;
  const update = () => {
    const { innerWidth, innerHeight, screen } = window;
    if (innerWidth !== lastWidth) root.style.removeProperty('--app-height'); // turned
    lastWidth = innerWidth;
    // iOS does not swap the two sides of the screen when the device is turned
    const [short, long] = [Math.min(screen.width, screen.height), Math.max(screen.width, screen.height)];
    const height = innerWidth === short ? long : innerWidth === long ? short : 0;
    const missing = height - innerHeight;
    if (missing > 0 && missing <= MAX_STATUS_BAR) root.style.setProperty('--app-height', `${height}px`);
  };
  update();
  window.addEventListener('resize', update);
}
