import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DEFAULT_ORDITO_DIR,
	docsRouteFromRelative,
	parseSyncArgs,
	rewriteMarkdownLinks,
	syncOrditoDocs,
} from "./sync-ordito-docs.mjs";

async function fixture(t) {
	const root = await mkdtemp(join(tmpdir(), "ordito-sync-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	return {
		root,
		sourceDir: join(root, "ordito"),
		outputDir: join(root, "site", "src", "content", "docs"),
	};
}

async function putFiles(root, files) {
	for (const [name, content] of Object.entries(files)) {
		const path = join(root, name);
		await mkdir(join(path, ".."), { recursive: true });
		await writeFile(path, content);
	}
}

test("rewrites docs links to Astro routes and preserves anchors and external links", async (t) => {
	const paths = await fixture(t);
	await putFiles(paths.sourceDir, {
		"docs/index.md": [
			"# Home",
			"[Guide](guide/getting-started.md#install)",
			"[Home](index.md)",
			"[External](https://example.com/readme.md#top)",
			"[Local anchor](#home)",
		].join("\n"),
		"docs/guide/getting-started.md": "# Guide\n[Concepts](../core-concepts.md#forms)",
		"docs/core-concepts.md": "# Concepts",
	});

	await syncOrditoDocs({ ...paths, ref: "main" });
	const home = await readFile(join(paths.outputDir, "index.md"), "utf8");
	const guide = await readFile(join(paths.outputDir, "guide/getting-started.md"), "utf8");
	assert.match(home, /\]\(\/docs\/guide\/getting-started#install\)/);
	assert.match(home, /\]\(\/docs\/\)/);
	assert.match(home, /\]\(https:\/\/example\.com\/readme\.md#top\)/);
	assert.match(home, /\]\(#home\)/);
	assert.match(guide, /\]\(\/docs\/core-concepts#forms\)/);
	assert.doesNotMatch(home, /\]\([^)]*getting-started\.md/);
});

test("rewrites repository files and package links to the configured GitHub ref", async (t) => {
	const paths = await fixture(t);
	await putFiles(paths.sourceDir, {
		"docs/index.md": [
			"# Home",
			"[README](../README.md#overview)",
			"[Agents](../AGENTS.md)",
			"[License](../LICENSE)",
			"[Core README](../packages/core/README.md)",
			"[Core source](../packages/core/src/index.ts)",
		].join("\n"),
	});

	await syncOrditoDocs({ ...paths, ref: "abc123" });
	const home = await readFile(join(paths.outputDir, "index.md"), "utf8");
	const base = "https://github.com/walterra/ordito/blob/abc123/";
	assert.ok(home.includes(`[README](${base}README.md#overview)`));
	assert.ok(home.includes(`[Agents](${base}AGENTS.md)`));
	assert.ok(home.includes(`[License](${base}LICENSE)`));
	assert.ok(home.includes(`[Core README](${base}packages/core/README.md)`));
	assert.ok(home.includes(`[Core source](${base}packages/core/src/index.ts)`));
});

test("maps index files to docs home and nested index routes", async (t) => {
	const paths = await fixture(t);
	await putFiles(paths.sourceDir, {
		"docs/index.md": "# Home\n[Guide](guide/index.md)",
		"docs/guide/index.md": "# Guide\n[Home](../index.md#top)",
		"docs/guide/start.md": "# Start",
	});

	assert.equal(docsRouteFromRelative("index.md"), "/docs/");
	assert.equal(docsRouteFromRelative("guide/index.md"), "/docs/guide");
	assert.equal(docsRouteFromRelative("guide/start.md"), "/docs/guide/start");
	await syncOrditoDocs(paths);
	const home = await readFile(join(paths.outputDir, "index.md"), "utf8");
	const guide = await readFile(join(paths.outputDir, "guide/index.md"), "utf8");
	assert.ok(home.includes("[Guide](/docs/guide)"));
	assert.ok(guide.includes("[Home](/docs/#top)"));
});

test("supports reference links and leaves code examples untouched", () => {
	const markdown = [
		"[README][repo]",
		"[`code label`](../README.md)",
		"",
		"[repo]: ../README.md",
		"",
		"`[inline](../README.md)`",
		"```md",
		"[fenced](../README.md)",
		"```",
	].join("\n");
	const result = rewriteMarkdownLinks(markdown, {
		filePath: "/tmp/ordito/docs/index.md",
		docsDir: "/tmp/ordito/docs",
		sourceDir: "/tmp/ordito",
		ref: "main",
	});
	assert.ok(result.includes("[repo]: https://github.com/walterra/ordito/blob/main/README.md"));
	assert.ok(result.includes("[`code label`](https://github.com/walterra/ordito/blob/main/README.md)"));
	assert.ok(result.includes("`[inline](../README.md)`"));
	assert.ok(result.includes("[fenced](../README.md)"));
});

test("defaults to the sibling ordito clone and accepts the docs worktree override", () => {
	assert.equal(DEFAULT_ORDITO_DIR, "../ordito");
	assert.deepEqual(parseSyncArgs([], { ORDITO_DIR: "../ordito-docs" }), {
		sourceDir: "../ordito-docs",
		outputDir: undefined,
		ref: "main",
	});
});

test("accepts source, output, and ref through CLI/environment options", () => {
	assert.deepEqual(parseSyncArgs(["/tmp/ordito", "--ref=deadbeef"], {}), {
		sourceDir: "/tmp/ordito",
		outputDir: undefined,
		ref: "deadbeef",
	});
	assert.deepEqual(parseSyncArgs([], { ORDITO_DIR: "/tmp/other", ORDITO_REF: "v1" }), {
		sourceDir: "/tmp/other",
		outputDir: undefined,
		ref: "v1",
	});
});
