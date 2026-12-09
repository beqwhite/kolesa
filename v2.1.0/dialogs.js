export function setupDialogs(dialogs) {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  const triggers = new Map();
  let scrollY = 0;

  function resize() {
    if (!viewport || Math.abs(viewport.scale - 1) > .05) {
      root.style.removeProperty('--visual-height');
      root.style.removeProperty('--keyboard-offset');
      return;
    }
    root.style.setProperty('--visual-height', `${viewport.height}px`);
    root.style.setProperty('--keyboard-offset',
      `${Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)}px`);
  }

  function show(dialog, trigger = document.activeElement) {
    if (dialog.open) return;
    const first = !document.querySelector('dialog[open]');
    triggers.set(dialog, trigger);
    if (first) scrollY = window.scrollY;
    dialog.showModal();
    if (first) {
      root.style.setProperty('--scroll-y', `${-scrollY}px`);
      root.classList.add('sheet-open');
      viewport?.addEventListener('resize', resize);
      viewport?.addEventListener('scroll', resize);
      resize();
    }
  }

  function close(dialog) {
    if (!dialog.open || dialog.classList.contains('closing')) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !dialog.animate) {
      dialog.close();
      return;
    }
    dialog.classList.add('closing');
    const animation = dialog.animate([
      { opacity: 1, transform: 'translateY(0)' },
      { opacity: 0, transform: 'translateY(12px)' },
    ], { duration: 110, easing: 'ease-in', fill: 'forwards' });
    animation.finished.then(() => {
      dialog.close();
      animation.cancel();
    }, () => dialog.close());
  }

  for (const dialog of dialogs) {
    dialog.querySelector('[data-close]').addEventListener('click', () => close(dialog));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      close(dialog);
    });
    dialog.addEventListener('close', () => {
      dialog.classList.remove('closing');
      if (!document.querySelector('dialog[open]')) {
        root.classList.remove('sheet-open');
        viewport?.removeEventListener('resize', resize);
        viewport?.removeEventListener('scroll', resize);
        root.style.removeProperty('--keyboard-offset');
        root.style.removeProperty('--visual-height');
        window.scrollTo(0, scrollY);
      }
      const trigger = triggers.get(dialog);
      triggers.delete(dialog);
      if (trigger?.isConnected && !trigger.closest('[hidden]') && !trigger.disabled) {
        trigger.focus({ preventScroll: true });
      }
    });
  }
  return { show, close };
}
