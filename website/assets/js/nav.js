/** Accessible mobile navigation + sticky header shadow. */
const DESKTOP_QUERY = '(min-width: 1120px)';

export function initNav() {
  const header = document.querySelector('.site-header');
  const toggle = document.querySelector('.nav-toggle');
  const nav = document.getElementById('site-nav');
  document.documentElement.classList.remove('js-off');

  if (header) {
    const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }
  if (!toggle || !nav) return;

  const mq = window.matchMedia(DESKTOP_QUERY);
  const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';

  function setOpen(open, { focusToggle = false } = {}) {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    nav.classList.toggle('is-open', open);
    document.documentElement.classList.toggle('nav-locked', open && !mq.matches);
    if (open) {
      const first = nav.querySelector('a, button');
      if (first) first.focus();
    } else if (focusToggle) {
      toggle.focus();
    }
  }

  toggle.addEventListener('click', () => setOpen(!isOpen()));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen() && !mq.matches) setOpen(false, { focusToggle: true });
  });

  document.addEventListener('click', (e) => {
    if (!isOpen() || mq.matches) return;
    if (!nav.contains(e.target) && !toggle.contains(e.target)) setOpen(false);
  });

  nav.addEventListener('click', (e) => {
    if (e.target.closest('a') && !mq.matches) setOpen(false);
  });

  // Keep focus inside the open mobile menu when tabbing past the last item.
  nav.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || !isOpen() || mq.matches) return;
    const items = [...nav.querySelectorAll('a, button')];
    const last = items[items.length - 1];
    if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      toggle.focus();
    }
  });

  mq.addEventListener('change', () => { if (mq.matches) setOpen(false); });
}
