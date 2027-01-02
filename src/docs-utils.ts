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

export interface DocsNavigationGroup<T extends DocsEntryLike> {
	label: string;
	entries: T[];
	nested?: { label: string; entries: T[] }[];
}

const guideSlugs = new Set(["", "getting-started", "core-concepts", "packages", "api", "examples"]);
const themingSlugs = new Set(["host-theming", "agent-host-integration"]);
const recipeSlugs = new Set(["recipes/pi-roam", "recipes/kibana-eui"]);

/** Group the sidebar without hiding any entries or collapsing any groups. */
export function groupDocsEntries<T extends DocsEntryLike>(entries: T[]): DocsNavigationGroup<T>[] {
	const sorted = sortDocsEntries(entries);
	const take = (slugs: Set<string>): T[] => sorted.filter((entry) => slugs.has(docsSlug(entry)));
	const guides = take(guideSlugs);
	const theming = take(themingSlugs);
	const recipes = take(recipeSlugs);
	const groupedSlugs = new Set([...guides, ...theming, ...recipes].map((entry) => docsSlug(entry)));
	const other = sorted.filter((entry) => !groupedSlugs.has(docsSlug(entry)));
	const groups: DocsNavigationGroup<T>[] = [];

	if (guides.length > 0) groups.push({ label: "Guides", entries: guides });
	if (theming.length > 0 || recipes.length > 0) {
		groups.push({
			label: "Theming & host integration",
			entries: theming,
			...(recipes.length > 0 ? { nested: [{ label: "Host recipes", entries: recipes }] } : {}),
		});
	}
	if (other.length > 0) groups.push({ label: "Other", entries: other });
	return groups;
}
