import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";

// Keep ids in step with scripts/sync-ordito-docs.mjs. Astro's default
// slugger would otherwise change spaces and capitalization in filenames.
function docsEntryId(entry: string): string {
	const segments = entry.replace(/\.md$/i, "").split("/").filter(Boolean);
	if (segments.at(-1) === "index") segments.pop();
	return segments.join("/") || "index";
}

const docs = defineCollection({
	loader: glob({
		base: "./src/content/docs",
		pattern: "**/*.md",
		generateId: ({ entry }) => docsEntryId(entry),
	}),
});

export const collections = { docs };
