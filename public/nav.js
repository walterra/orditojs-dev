import { computed, effect, effectScope, html, mount, signal } from "@orditojs/core";

const root = document.querySelector("[data-ordito-header]");
if (root) {
  const isDocs = root.getAttribute("data-ordito-header") === "docs";
  const navId = isDocs ? "docs-nav-links" : "site-nav-links";
  const links = isDocs
    ? [
        { href: "/", label: "home" },
        { href: "/docs", label: "documentation" },
        { href: "/examples/million-rows/", label: "1M rows" },
      ]
    : [
        { href: "/docs", label: "docs" },
        { href: "/examples/million-rows/", label: "1M rows" },
        { href: "#why", label: "why" },
        { href: "#model", label: "model" },
        { href: "#code", label: "code" },
        { href: "#oscillograph", label: "scope" },
        { href: "#forms", label: "forms" },
        { href: "#agents", label: "for agents" },
        { href: "#packages", label: "packages" },
      ];

  const menuOpen = signal(false);
  const navClass = computed(() => menuOpen() ? "nav-links is-open" : "nav-links");
  const expanded = computed(() => String(menuOpen()));
  const menuLabel = computed(() => menuOpen() ? "Close menu" : "Open menu");
  const toggleMenu = () => menuOpen.update((open) => !open);

  const wordmark = isDocs
    ? html`<a class="wordmark" href="/">ordito</a>`
    : html`<span class="wordmark">ordito</span>`;
  const githubLink = html`<a class="github-link" href="https://github.com/walterra/ordito" aria-label="GitHub">
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82A7.42 7.42 0 0 1 8 3.73c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>
    <span>github</span>
  </a>`;
  const themeToggle = html`<button type="button" class="theme-toggle" aria-label="Toggle color theme" title="Toggle color theme">
    <svg class="theme-icon theme-icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41"/></svg>
    <svg class="theme-icon theme-icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z"/></svg>
  </button>`;
  const navToggle = html`<button type="button" class="nav-toggle" aria-expanded=${expanded} aria-controls=${navId} aria-label=${menuLabel} onclick=${toggleMenu} title="Menu">
    <svg class="nav-toggle-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
    <svg class="nav-toggle-close" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
  </button>`;

  const scope = effectScope();
  try {
    scope.run(() => {
      const view = html`<nav aria-label="Main navigation">
        <div class="wrap nav-in">
          ${wordmark}
          <div class=${navClass} id=${navId}>
            ${links.map((link) => html`<a href=${link.href}>${link.label}</a>`)}
          </div>
          ${githubLink}
          ${themeToggle}
          ${navToggle}
        </div>
      </nav>`;

      root.replaceChildren();
      const disposeView = mount(view, root);
      scope.onDispose(disposeView);

      effect((onCleanup) => {
        const onKeydown = (event) => {
          if (event.key !== "Escape" || !menuOpen.peek()) return;
          menuOpen.set(false);
          root.querySelector(".nav-toggle")?.focus();
        };
        const onClick = (event) => {
          const target = event.target;
          if (!target || typeof target.closest !== "function") return;
          const link = target.closest(".nav-links a");
          if (link && root.contains(link)) {
            menuOpen.set(false);
            return;
          }
          const nav = target.closest("nav");
          if (!nav || !root.contains(nav)) menuOpen.set(false);
        };
        const onResize = () => {
          if (!matchMedia("(max-width: 760px)").matches) menuOpen.set(false);
        };

        document.addEventListener("keydown", onKeydown);
        document.addEventListener("click", onClick);
        window.addEventListener("resize", onResize);
        onCleanup(() => {
          document.removeEventListener("keydown", onKeydown);
          document.removeEventListener("click", onClick);
          window.removeEventListener("resize", onResize);
        });
      });
    });
  } catch (error) {
    scope.dispose();
    throw error;
  }

  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) scope.dispose();
  });
}
