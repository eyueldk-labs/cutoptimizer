/**
 * Links every place a piece appears: its rows in the job and the result, its legend entry and its
 * shapes on the diagram. Pointing at or focusing any of them marks all of them, so a person can see
 * which numbers belong to which shapes. Plain DOM work, so hovering never re-renders the app.
 */
let current: string | null = null;

function mark(id: string | null) {
  if (id === current) return;
  current = id;
  const root = document.documentElement;
  if (id === null) delete root.dataset.highlight;
  else root.dataset.highlight = '';
  for (const el of document.querySelectorAll<HTMLElement | SVGElement>('[data-part]')) {
    if (id === null) delete el.dataset.lit;
    else el.dataset.lit = el.dataset.part === id ? 'on' : 'off';
  }
}

const partAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement | SVGElement>('[data-part]')?.dataset.part ?? null : null);

export function startHighlight() {
  document.addEventListener('pointerover', (e) => mark(partAt(e.target)));
  document.addEventListener('focusin', (e) => mark(partAt(e.target)));
  document.documentElement.addEventListener('pointerleave', () => mark(null));
  document.addEventListener('focusout', (e) => {
    if (!partAt(e.relatedTarget)) mark(null);
  });
}
