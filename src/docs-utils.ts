export interface DocsEntryLike {
	id: string;
	slug?: string;
	body?: string;
	data?: Record<string, unknown>;
}

/** Astro content-layer ids are slugs; legacy entries may still include .md. */
export function docsSlug(entry: DocsEntryLike): string {
	const raw = entry.id || entry.slug || "";
	const withoutExtension = raw.replace(/\.md$/i, "");
	const segments = withoutExtension.split("/").filter(Boolean);
	if (segments.at(-1) === "index") segments.pop();
	return segments.join("/");
}

export function docsPath(slug: string): string {
	const route = slug
		.split("/")
		.filter(Boolean)
		.map((segment) => encodeURIComponent(segment))
		.join("/");
	return route ? `/docs/${route}` : "/docs";
}

export function docsTitle(entry: DocsEntryLike): string {
	const frontmatterTitle = entry.data?.title;
	if (typeof frontmatterTitle === "string" && frontmatterTitle.trim()) {
		return frontmatterTitle;
	}
	const heading = entry.body?.match(/^#\s+(.+?)\s*$/m)?.[1];
	return heading || docsSlug(entry) || "ordito documentation";
}

const navigationOrder = [
	"",
	"getting-started",
	"core-concepts",
	"packages",
	"host-theming",
	"agent-host-integration",
	"recipes/pi-roam",
	"recipes/kibana-eui",
	"api",
	"examples",
];

export function sortDocsEntries<T extends DocsEntryLike>(entries: T[]): T[] {
	return [...entries].sort((a, b) => {
		const aSlug = docsSlug(a);
		const bSlug = docsSlug(b);
		const aOrder = navigationOrder.indexOf(aSlug);
		const bOrder = navigationOrder.indexOf(bSlug);
		if (aOrder !== -1 || bOrder !== -1) {
			return (aOrder === -1 ? navigationOrder.length : aOrder) -
				(bOrder === -1 ? navigationOrder.length : bOrder);
		}
		return aSlug.localeCompare(bSlug);
	});
}
