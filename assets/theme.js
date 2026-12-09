(() => {
  const key = 'contabilpulse.theme';
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let preference;
  try {
    preference = localStorage.getItem(key);
  } catch {
    // Alguns navegadores restringem o armazenamento ao abrir arquivos locais.
  }

  function applyTheme() {
    const dark = preference === 'dark' || (preference !== 'light' && system.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').content = dark ? '#081612' : '#004331';
    const control = document.getElementById('night-mode');
    if (control) control.checked = dark;
  }

  applyTheme();
  system.addEventListener('change', applyTheme);
  document.addEventListener('DOMContentLoaded', () => {
    applyTheme();
    document.getElementById('night-mode').addEventListener('change', event => {
      preference = event.target.checked ? 'dark' : 'light';
      applyTheme();
      try {
        localStorage.setItem(key, preference);
      } catch {
        // A escolha continua ativa durante esta sessão.
      }
    });
  });
})();
