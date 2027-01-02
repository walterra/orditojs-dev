import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DEFAULT_ORDITO_DIR,
	docsRouteFromRelative,
	parseSyncArgs,
	rewriteMarkdownLinks,
	syncOrditoDocs,
	syncMillionRows,
} from "./sync-ordito-docs.mjs";
import { createImportMap } from "../src/import-map.ts";
import { groupDocsEntries } from "../src/docs-utils.ts";

async function fixture(t) {
	const root = await mkdtemp(join(tmpdir(), "ordito-sync-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	return {
		root,
		sourceDir: join(root, "ordito"),
		outputDir: join(root, "site", "src", "content", "docs"),
		packagesOutput: join(root, "site", "src", "data", "packages.json"),
		examplesOutput: join(root, "site", "public", "examples", "million-rows"),
	};
}

async function putFiles(root, files) {
	for (const [name, content] of Object.entries(files)) {
		const path = join(root, name);
		await mkdir(join(path, ".."), { recursive: true });
		await writeFile(path, content);
	}
}

test("builds one import map for landing and docs from synced manifests", () => {
	const importMap = createImportMap({
		packages: [
			{ name: "@orditojs/core", version: "0.11.4" },
			{ name: "@orditojs/charts", version: "0.2.0" },
			{ name: "@orditojs/animation", version: "0.1.0" },
		],
	});
	assert.equal(importMap.imports["@orditojs/core"], "/ordito-core.js");
	assert.equal(importMap.imports["@orditojs/core-original"], "https://esm.sh/@orditojs/core@0.11.4");
	assert.equal(importMap.imports["@orditojs/charts"], "https://esm.sh/@orditojs/charts@0.2.0?deps=@orditojs/core@0.11.4&external=@orditojs/core");
	assert.equal(importMap.imports["@orditojs/animation"], "https://esm.sh/@orditojs/animation@0.1.0?deps=@orditojs/core@0.11.4&external=@orditojs/core");
});

test("import map rejects missing demo packages", () => {
	assert.throws(() => createImportMap({
		packages: [{ name: "@orditojs/core", version: "0.11.4" }],
	}), /@orditojs\/charts/);
});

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
	assert.match(home, /\]\(\/docs\)/);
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

	assert.equal(docsRouteFromRelative("index.md"), "/docs");
	assert.equal(docsRouteFromRelative("guide/index.md"), "/docs/guide");
	assert.equal(docsRouteFromRelative("guide/start.md"), "/docs/guide/start");
	await syncOrditoDocs(paths);
	const home = await readFile(join(paths.outputDir, "index.md"), "utf8");
	const guide = await readFile(join(paths.outputDir, "guide/index.md"), "utf8");
	assert.ok(home.includes("[Guide](/docs/guide)"));
	assert.ok(guide.includes("[Home](/docs#top)"));
});

test("syncs host theming and host recipe routes", async (t) => {
	const paths = await fixture(t);
	await putFiles(paths.sourceDir, {
		"docs/index.md": "[Host theming](host-theming.md)\n[Pi Roam](recipes/pi-roam.md)",
		"docs/host-theming.md": "# Host theming",
		"docs/agent-host-integration.md": "[Host theming](host-theming.md)",
		"docs/recipes/pi-roam.md": "# Pi Roam",
		"docs/recipes/kibana-eui.md": "# Kibana/EUI",
	});

	await syncOrditoDocs(paths);
	const home = await readFile(join(paths.outputDir, "index.md"), "utf8");
	assert.match(home, /\]\(\/docs\/host-theming\)/);
	assert.match(home, /\]\(\/docs\/recipes\/pi-roam\)/);
	const agent = await readFile(join(paths.outputDir, "agent-host-integration.md"), "utf8");
	assert.match(agent, /\]\(\/docs\/host-theming\)/);
	assert.match(await readFile(join(paths.outputDir, "recipes/kibana-eui.md"), "utf8"), /# Kibana\/EUI/);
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
		packagesOutput: undefined,
		ref: "main",
	});
});

test("generates package metadata and a versions table from package manifests", async (t) => {
	const paths = await fixture(t);
	await putFiles(paths.sourceDir, {
		"docs/index.md": "# Home",
		"docs/packages.md": "# Packages\n\n| Package | Purpose |\n| --- | --- |",
		"packages/core/package.json": JSON.stringify({
			name: "@orditojs/core",
			version: "0.11.3",
			description: "The framework",
		}),
		"packages/arrow/package.json": JSON.stringify({
			name: "@orditojs/arrow",
			version: "0.1.4",
			description: "Arrow IPC",
		}),
		"packages/not-a-package/readme.md": "Not a package",
	});

	const result = await syncOrditoDocs({ ...paths, ref: "abc123" });
	const metadata = JSON.parse(await readFile(paths.packagesOutput, "utf8"));
	assert.equal(metadata.ref, "abc123");
	assert.deepEqual(metadata.packages.map((pkg) => [pkg.name, pkg.version]), [
		["@orditojs/core", "0.11.3"],
		["@orditojs/arrow", "0.1.4"],
	]);
	assert.equal(metadata.packages[0].npmUrl, "https://www.npmjs.com/package/@orditojs/core");
	assert.equal(result.packages.length, 2);

	const packagesDoc = await readFile(join(paths.outputDir, "packages.md"), "utf8");
	assert.ok(packagesDoc.includes("## Package versions"));
	assert.ok(packagesDoc.includes("| `@orditojs/core` | `0.11.3` |"));
	assert.ok(packagesDoc.includes("| `@orditojs/arrow` | `0.1.4` |"));
	assert.ok(packagesDoc.includes("[npm](https://www.npmjs.com/package/@orditojs/core)"));
});

test("groups general guides and nests host recipes without dropping entries", () => {
	const entries = [
		{ id: "examples" },
		{ id: "recipes/pi-roam" },
		{ id: "host-theming" },
		{ id: "getting-started" },
		{ id: "agent-host-integration" },
		{ id: "recipes/kibana-eui" },
		{ id: "api" },
		{ id: "core-concepts" },
		{ id: "packages" },
		{ id: "" },
		{ id: "future-guide" },
	];
	const groups = groupDocsEntries(entries);
	assert.deepEqual(groups.map((group) => group.label), [
		"Guides",
		"Theming & host integration",
		"Other",
	]);
	assert.deepEqual(groups[0].entries.map((entry) => entry.id), [
		"",
		"getting-started",
		"core-concepts",
		"packages",
		"api",
		"examples",
	]);
	assert.deepEqual(groups[1].entries.map((entry) => entry.id), [
		"host-theming",
		"agent-host-integration",
	]);
	assert.deepEqual(groups[1].nested?.[0].entries.map((entry) => entry.id), [
		"recipes/pi-roam",
		"recipes/kibana-eui",
	]);
	assert.deepEqual(groups[2].entries.map((entry) => entry.id), ["future-guide"]);
});

test("accepts source, output, and ref through CLI/environment options", () => {
	assert.deepEqual(parseSyncArgs(["/tmp/ordito", "--ref=deadbeef"], {}), {
		sourceDir: "/tmp/ordito",
		outputDir: undefined,
		packagesOutput: undefined,
		ref: "deadbeef",
	});
	assert.deepEqual(parseSyncArgs([], { ORDITO_DIR: "/tmp/other", ORDITO_REF: "v1" }), {
		sourceDir: "/tmp/other",
		outputDir: undefined,
		packagesOutput: undefined,
		ref: "v1",
	});
	assert.deepEqual(
		parseSyncArgs(["/tmp/ordito", "--packages-output=/tmp/packages.json"], {}),
		{
			sourceDir: "/tmp/ordito",
			outputDir: undefined,
			packagesOutput: "/tmp/packages.json",
			ref: "main",
		},
	);
	assert.deepEqual(parseSyncArgs([], { ORDITO_PACKAGES_OUTPUT: "/tmp/env-packages.json" }), {
		sourceDir: undefined,
		outputDir: undefined,
		packagesOutput: "/tmp/env-packages.json",
		ref: "main",
	});
});

test("skips the million-rows demo when the ordito checkout does not contain it", async (t) => {
	const paths = await fixture(t);
	const result = await syncMillionRows({
		sourceDir: paths.sourceDir,
		outputDir: paths.examplesOutput,
		ensureReady: false,
	});
	assert.equal(result.skipped, true);
	assert.equal(existsSync(paths.examplesOutput), false);
});

test("prepares million-rows assets without a standalone HTML shell", async (t) => {
	const paths = await fixture(t);
	await putFiles(paths.sourceDir, {
		"examples/million-rows/scripts/prepare-static.mjs": `
			import { mkdir, writeFile } from "node:fs/promises";
			export async function prepareStatic({ destination }) {
				await mkdir(destination + "/src", { recursive: true });
				await writeFile(destination + "/index.html", "standalone shell");
				await writeFile(destination + "/src/app.js", "export {};");
				return { destination, data: destination + "/data/telemetry.bin" };
			}
		`,
	});
	const result = await syncMillionRows({
		sourceDir: paths.sourceDir,
		outputDir: paths.examplesOutput,
		ensureReady: false,
	});
	assert.equal(result.skipped, false);
	assert.equal(result.destination, paths.examplesOutput);
	assert.equal(existsSync(join(paths.examplesOutput, "index.html")), false);
	assert.equal(
		await readFile(join(paths.examplesOutput, "src", "app.js"), "utf8"),
		"export {};",
	);
});

test("shared navigation uses global docs and examples routes", async () => {
	for (const path of ["../public/nav.js", "../src/shared-header.html"]) {
		const text = await readFile(new URL(path, import.meta.url), "utf8");
		assert.match(text, /docs/);
		assert.match(text, /examples/);
		assert.doesNotMatch(text, /1M rows/);
		assert.doesNotMatch(text, /examples\/million-rows/);
	}
	const landing = await readFile(new URL("../src/templates/site.html", import.meta.url), "utf8");
	assert.match(landing, /{{SHARED_HEADER}}/);
	assert.doesNotMatch(landing, /1M rows/);
});

test("adds the interactive gallery and demo links to the docs examples page", async (t) => {
	const paths = await fixture(t);
	await putFiles(paths.sourceDir, {
		"docs/examples.md": "# Repository examples",
	});
	await syncOrditoDocs({ ...paths, ref: "main" });
	const markdown = await readFile(join(paths.outputDir, "examples.md"), "utf8");
	assert.match(markdown, /\[examples gallery\]\(\/examples\)/);
	assert.match(markdown, /\[1M-row typed-array explorer\]\(\/examples\/million-rows\)/);
});
