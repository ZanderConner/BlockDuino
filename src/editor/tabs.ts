// Accessible tabs: buttons with role=tab switch which panel is shown.

export function setupTabs(tabs: HTMLButtonElement[], onChange?: (id: string) => void) {
  const panels = tabs.map((t) => document.getElementById(t.getAttribute('aria-controls')!)!);

  function select(i: number) {
    tabs.forEach((t, j) => {
      const on = i === j;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      panels[j]!.hidden = !on;
    });
    onChange?.(tabs[i]!.id);
  }

  tabs.forEach((t, i) => {
    t.addEventListener('click', () => select(i));
    t.addEventListener('keydown', (e) => {
      const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -2;
      if (next === -2) return;
      const j = (next + tabs.length) % tabs.length;
      select(j);
      tabs[j]!.focus();
    });
  });
  select(0);
  return { select: (id: string) => select(tabs.findIndex((t) => t.id === id)) };
}
