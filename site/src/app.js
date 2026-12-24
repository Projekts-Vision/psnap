// Progressive enhancement only; every core link and disclosure works without JS.
const navToggle = document.querySelector('[data-nav-toggle]');
const siteNav = document.querySelector('[data-site-nav]');

if (navToggle && siteNav) {
  navToggle.addEventListener('click', () => {
    const isOpen = siteNav.classList.toggle('is-open');
    navToggle.setAttribute('aria-expanded', String(isOpen));
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && siteNav.classList.contains('is-open')) {
      siteNav.classList.remove('is-open');
      navToggle.setAttribute('aria-expanded', 'false');
      navToggle.focus();
    }
  });
}

// Accessible copy buttons for CLI blocks
const liveStatus = document.querySelector('[data-copy-status]');
document.querySelectorAll('[data-copy-target]').forEach((button) => {
  button.addEventListener('click', async () => {
    const targetId = button.getAttribute('data-copy-target');
    const target = targetId ? document.getElementById(targetId) : null;
    if (!target) return;
    const text = target.textContent || '';
    try {
      await navigator.clipboard.writeText(text.trim());
      const original = button.textContent;
      button.textContent = 'Copied';
      if (liveStatus) liveStatus.textContent = 'Command copied to clipboard.';
      window.setTimeout(() => {
        button.textContent = original;
      }, 1800);
    } catch {
      if (liveStatus) liveStatus.textContent = 'Copy failed. Select and copy the command manually.';
    }
  });
});

// Gallery category filter tabs
const filterButtons = document.querySelectorAll('[data-gallery-filter]');
const galleryItems = document.querySelectorAll('[data-gallery-group]');
if (filterButtons.length > 0 && galleryItems.length > 0) {
  filterButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const group = btn.getAttribute('data-gallery-filter');
      filterButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      galleryItems.forEach((item) => {
        const show = group === 'all' || item.getAttribute('data-gallery-group') === group;
        item.hidden = !show;
      });
    });
  });
}
