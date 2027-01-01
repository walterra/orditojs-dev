(() => {
  const STORAGE_KEY = "ordito-theme";
  const root = document.documentElement;

  const read = () => {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  };

  const write = (theme) => {
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // The visual toggle still works when storage is unavailable.
    }
  };

  // This script is loaded synchronously in <head>, before the stylesheet, so
  // a saved theme is applied without a dark/light flash on navigation/reload.
  const stored = read();
  if (stored === "light" || stored === "dark") root.dataset.theme = stored;

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== "function") return;
    const button = target.closest(".theme-toggle");
    if (!button) return;
    event.preventDefault();
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    write(next);
  });

  // Keep other open tabs on the same choice without reloading them.
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    if (event.newValue === "light" || event.newValue === "dark") {
      root.dataset.theme = event.newValue;
    }
  });
})();
