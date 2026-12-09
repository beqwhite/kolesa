(() => {
  const key = 'beqwhite:kolesa:appearance';
  const defaults = { theme: 'dark', accent: 'mint' };
  const themes = ['system', 'light', 'dark', 'oled'];
  const accents = ['mint', 'lavender', 'blue', 'pink', 'peach', 'mono'];
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const colors = { light: '#f4f6f7', dark: '#101113', oled: '#000000' };

  function read() {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return themes.includes(value?.theme) && accents.includes(value?.accent) ? value : defaults;
    } catch {
      return defaults;
    }
  }

  let preferences = read();

  function apply() {
    const theme = preferences.theme === 'system' ? (scheme.matches ? 'dark' : 'light') : preferences.theme;
    root.dataset.theme = theme;
    root.dataset.accent = preferences.accent;
    document.querySelector('meta[name="theme-color"]').content = colors[theme];
  }

  apply();
  if (scheme.addEventListener) scheme.addEventListener('change', apply);
  else scheme.addListener?.(apply);

  document.addEventListener('DOMContentLoaded', () => {
    const theme = document.getElementById('theme');
    const status = document.getElementById('appearanceStatus');
    const preview = document.getElementById('previewMark');

    function syncControls() {
      theme.value = preferences.theme;
      document.querySelector(`input[name="accent"][value="${preferences.accent}"]`).checked = true;
    }

    function save(value) {
      preferences = value;
      apply();
      syncControls();
      try {
        localStorage.setItem(key, JSON.stringify(value));
        status.textContent = '';
      } catch {
        status.textContent = 'Оформление применено до закрытия страницы. Сохранить выбор не удалось.';
      }
    }

    syncControls();
    theme.addEventListener('change', () => save({ ...preferences, theme: theme.value }));
    for (const radio of document.querySelectorAll('input[name="accent"]')) {
      radio.addEventListener('change', () => save({ ...preferences, accent: radio.value }));
    }
    preview.addEventListener('click', () => {
      const marked = preview.classList.toggle('marked');
      preview.textContent = marked ? '✓' : '●';
      preview.setAttribute('aria-pressed', marked);
    });
    document.getElementById('resetAppearance').addEventListener('click', () => save(defaults));
    window.addEventListener('storage', (event) => {
      if (event.key !== key && event.key !== null) return;
      preferences = read();
      apply();
      syncControls();
    });
  });
})();
