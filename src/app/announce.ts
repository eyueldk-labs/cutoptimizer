/** Speaks a message through the page's polite live region. */
export function announce(message: string) {
  const el = document.getElementById('announcer');
  if (!el) return;
  el.textContent = '';
  requestAnimationFrame(() => {
    el.textContent = message;
  });
}

export function focusLater(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}
