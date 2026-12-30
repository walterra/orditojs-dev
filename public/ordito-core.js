// Keep one Ordito kernel, with the website's SVG template compatibility
// facade in front of its html runtime. All other exports are the original
// pinned core module.
export * from "@orditojs/core-original";
export { html } from "./ordito-svg.js";
