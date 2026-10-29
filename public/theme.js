(() => {
  const key = 'infographic-theme';
  let theme = 'light';
  try { if (localStorage.getItem(key) === 'dark') theme = 'dark'; } catch {}
  function apply(next) {
    theme = next;
    document.documentElement.dataset.theme = theme;
    const button = document.getElementById('themeToggle');
    if (button) {
      const target = theme === 'dark' ? '白天' : '黑夜';
      button.setAttribute('aria-label', '切换到' + target + '模式');
      button.setAttribute('aria-pressed', String(theme === 'dark'));
      button.title = '切换到' + target + '模式';
      button.innerHTML = '<i class="ph ph-' + (theme === 'dark' ? 'sun' : 'moon') + '" aria-hidden="true"></i><span>' + target + '</span>';
    }
  }
  apply(theme);
  document.addEventListener('DOMContentLoaded', () => {
    apply(theme);
    document.getElementById('themeToggle')?.addEventListener('click', () => {
      apply(theme === 'dark' ? 'light' : 'dark');
      try { localStorage.setItem(key, theme); } catch {}
    });
  });
})();
