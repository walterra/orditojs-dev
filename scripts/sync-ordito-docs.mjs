import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const DEFAULT_ORDITO_DIR = "../ordito";
export const DEFAULT_ORDITO_REF = "main";
export const DEFAULT_OUTPUT_DIR = "src/content/docs";
export const DEFAULT_PACKAGES_OUTPUT = "src/data/packages.json";
export const DEFAULT_MILLION_ROWS_OUTPUT = "public/examples/million-rows";
export const ORDITO_REPOSITORY = "walterra/ordito";

const SITE_ROOT = fileURLToPath(new URL("../", import.meta.url));

function isWithin(parent, child) {
	const path = relative(parent, child);
	return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function posix(path) {
	return path.split(sep).join("/");
}

function isMarkdownFile(path) {
	return path.toLowerCase().endsWith(".md");
}

function decodePath(path) {
	try {
		return decodeURIComponent(path);
	} catch {
		return path;
	}
}

function splitSuffix(destination) {
	const match = destination.match(/^([^?#]*)([?#][\s\S]*)?$/);
	return { path: match?.[1] ?? destination, suffix: match?.[2] ?? "" };
}

function isExternalOrAbsolute(destination) {
	return (
		destination.startsWith("#") ||
		destination.startsWith("//") ||
		destination.startsWith("/") ||
		/^[a-z][a-z\d+.-]*:/i.test(destination)
	);
}

function encodePath(path) {
	return path
		.split("/")
		.filter((segment) => segment.length > 0)
		.map((segment) => encodeURIComponent(segment))
		.join("/");
}

export function githubFileUrl(repoPath, ref = DEFAULT_ORDITO_REF) {
	return `https://github.com/${ORDITO_REPOSITORY}/blob/${encodePath(ref)}/${encodePath(repoPath)}`;
}

/** Convert a docs-relative Markdown filename to its public Astro route. */
export function docsRouteFromRelative(relativePath) {
	const withoutExtension = posix(relativePath).replace(/^\.\//, "").replace(/\.md$/i, "");
	const segments = withoutExtension.split("/").filter(Boolean);
	if (segments.at(-1) === "index") segments.pop();
	const route = segments.map((segment) => encodeURIComponent(segment)).join("/");
	return route ? `/docs/${route}` : "/docs";
}

function rewriteDestination(destination, context) {
	if (!destination || isExternalOrAbsolute(destination)) return destination;

	const { path: rawPath, suffix } = splitSuffix(destination);
	if (!rawPath) return destination;

	const target = resolve(dirname(context.filePath), decodePath(rawPath));
	let rewritten;

	if (isWithin(context.docsDir, target)) {
		const docsPath = posix(relative(context.docsDir, target));
		rewritten = isMarkdownFile(target)
			? docsRouteFromRelative(docsPath)
			: githubFileUrl(posix(relative(context.sourceDir, target)), context.ref);
	} else if (isWithin(context.sourceDir, target)) {
		// README, AGENTS, LICENSE, package READMEs, source files, and other
		// repository files cannot be served from the generated docs directory.
		rewritten = githubFileUrl(posix(relative(context.sourceDir, target)), context.ref);
	} else {
		// Do not turn a link outside the ordito checkout into a misleading
		// GitHub URL. The source docs should keep repository links inside it.
		return destination;
	}

	return `${rewritten}${suffix}`;
}

function rewriteDestinationToken(token, context) {
	if (token.startsWith("<") && token.endsWith(">")) {
		return `<${rewriteDestination(token.slice(1, -1), context)}>`;
	}
	return rewriteDestination(token, context);
}

function findLinkClose(text, start) {
	let parentheses = 0;
	let quote;
	let angle = false;

	for (let index = start; index < text.length; index++) {
		const character = text[index];
		if (character === "\\") {
			index++;
			continue;
		}
		if (quote) {
			if (character === quote) quote = undefined;
			continue;
		}
		if (angle) {
			if (character === ">") angle = false;
			continue;
		}
		if (character === "<" && text.slice(start, index).trim() === "") {
			angle = true;
			continue;
		}
		if (
			(character === '"' || character === "'") &&
			index > start &&
			/\s/.test(text[index - 1])
		) {
			quote = character;
			continue;
		}
		if (character === "(") parentheses++;
		if (character === ")") {
			if (parentheses === 0) return index;
			parentheses--;
		}
	}
	return -1;
}

function findDestination(text, start, end) {
	let destinationStart = start;
	while (destinationStart < end && /\s/.test(text[destinationStart])) destinationStart++;
	if (destinationStart >= end) return undefined;

	// An empty destination with a title, as in [label]( "title"), is not a
	// repository link and should be left alone.
	if (
		(destinationStart > start && (text[destinationStart] === '"' || text[destinationStart] === "'"))
	) {
		return undefined;
	}

	if (text[destinationStart] === "<") {
		const angleEnd = text.indexOf(">", destinationStart + 1);
		if (angleEnd === -1 || angleEnd >= end) return undefined;
		return { start: destinationStart, end: angleEnd + 1 };
	}

	let destinationEnd = destinationStart;
	let parentheses = 0;
	while (destinationEnd < end) {
		const character = text[destinationEnd];
		if (character === "\\") {
			destinationEnd += 2;
			continue;
		}
		if (/\s/.test(character) && parentheses === 0) break;
		if (character === "(") parentheses++;
		if (character === ")") {
			if (parentheses === 0) break;
			parentheses--;
		}
		destinationEnd++;
	}
	if (destinationEnd === destinationStart) return undefined;
	return { start: destinationStart, end: destinationEnd };
}

function applyReplacements(text, replacements) {
	let result = "";
	let cursor = 0;
	for (const replacement of replacements) {
		result += text.slice(cursor, replacement.start) + replacement.value;
		cursor = replacement.end;
	}
	return result + text.slice(cursor);
}

function isEscaped(text, index) {
	let backslashes = 0;
	for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor--) backslashes++;
	return backslashes % 2 === 1;
}

function hasLinkLabel(text, closeBracket) {
	let nested = 0;
	for (let index = closeBracket - 1; index >= 0; index--) {
		if (text[index] === "]") nested++;
		if (text[index] === "[") {
			if (nested === 0) return !isEscaped(text, index);
			nested--;
		}
	}
	return false;
}

function rewriteInlineLinks(text, context) {
	const replacements = [];
	for (let index = 0; index < text.length - 1; index++) {
		if (text[index] !== "]" || text[index + 1] !== "(" || !hasLinkLabel(text, index)) continue;
		const close = findLinkClose(text, index + 2);
		if (close === -1) continue;
		const destination = findDestination(text, index + 2, close);
		if (!destination) continue;
		const token = text.slice(destination.start, destination.end);
		replacements.push({
			...destination,
			value: rewriteDestinationToken(token, context),
		});
		index = close;
	}
	return applyReplacements(text, replacements);
}

function rewriteReferenceDefinitions(text, context) {
	return text.replace(
		/^([ \t]{0,3}\[[^\]\n]+\]:[ \t]*)(<[^>\n]*>|[^ \t\r\n]+)(.*)$/gm,
		(match, prefix, destination, suffix) =>
			`${prefix}${rewriteDestinationToken(destination, context)}${suffix}`,
	);
}

function rewriteHtmlAttributes(text, context) {
	return text.replace(
		/(\b(?:href|src)\s*=\s*)(["'])(.*?)\2/gi,
		(match, prefix, quote, destination) =>
			`${prefix}${quote}${rewriteDestination(destination, context)}${quote}`,
	);
}

function transformText(text, context) {
	return rewriteHtmlAttributes(
		rewriteReferenceDefinitions(rewriteInlineLinks(text, context), context),
		context,
	);
}

/** Return fenced and inline code ranges so examples are not rewritten. */
function codeRanges(markdown) {
	const ranges = [];
	const lines = markdown.match(/[^\n]*(?:\n|$)/g) ?? [];
	let offset = 0;
	let fence;

	for (const line of lines) {
		const content = line.replace(/\n$/, "");
		if (!fence) {
			const opening = content.match(/^ {0,3}(`{3,}|~{3,})/);
			if (opening) {
				fence = { character: opening[1][0], length: opening[1].length, start: offset };
			}
		} else {
			const closing = content.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
			if (
				closing &&
				closing[1][0] === fence.character &&
				closing[1].length >= fence.length
			) {
				ranges.push({ start: fence.start, end: offset + line.length });
				fence = undefined;
			}
		}
		offset += line.length;
	}
	if (fence) ranges.push({ start: fence.start, end: markdown.length });

	// Inline code spans are handled only in the gaps between fenced blocks.
	const gaps = [];
	let cursor = 0;
	for (const range of ranges) {
		if (range.start > cursor) gaps.push({ start: cursor, end: range.start });
		cursor = range.end;
	}
	if (cursor < markdown.length) gaps.push({ start: cursor, end: markdown.length });

	for (const gap of gaps) {
		let index = gap.start;
		while (index < gap.end) {
			if (markdown[index] !== "`") {
				index++;
				continue;
			}
			let runEnd = index + 1;
			while (markdown[runEnd] === "`") runEnd++;
			const runLength = runEnd - index;
			const delimiter = "`".repeat(runLength);
			const closing = markdown.indexOf(delimiter, runEnd);
			if (closing === -1 || closing >= gap.end) {
				index = runEnd;
				continue;
			}
			ranges.push({ start: index, end: closing + runLength });
			index = closing + runLength;
		}
	}

	return ranges.sort((a, b) => a.start - b.start);
}

function transformOutsideCode(markdown, context) {
	const ranges = codeRanges(markdown);
	if (ranges.length === 0) return transformText(markdown, context);

	// Mask code with placeholders rather than splitting the Markdown. A link
	// label may itself contain an inline code span, and its ](destination)
	// must still be visible to the link rewriter.
	const startSentinel = String.fromCharCode(0xe000);
	const endSentinel = String.fromCharCode(0xe001);
	const code = [];
	let masked = "";
	let cursor = 0;
	for (const range of ranges) {
		masked += markdown.slice(cursor, range.start);
		const placeholder = `${startSentinel}${code.length}${endSentinel}`;
		code.push(markdown.slice(range.start, range.end));
		masked += placeholder;
		cursor = range.end;
	}
	masked += markdown.slice(cursor);

	let result = transformText(masked, context);
	for (let index = 0; index < code.length; index++) {
		const placeholder = `${startSentinel}${index}${endSentinel}`;
		result = result.split(placeholder).join(code[index]);
	}
	return result;
}

/**
 * Rewrite Markdown links for the generated Astro docs collection.
 * `filePath` is the source file, while `docsDir` and `sourceDir` are the
 * ordito docs directory and repository root respectively.
 */
export function rewriteMarkdownLinks(markdown, context) {
	const docsDir = resolve(context.docsDir);
	const options = {
		...context,
		filePath: resolve(context.filePath),
		docsDir,
		sourceDir: resolve(context.sourceDir ?? resolve(docsDir, "..")),
		ref: context.ref ?? DEFAULT_ORDITO_REF,
	};
	return transformOutsideCode(markdown, options);
}

async function listMarkdownFiles(directory, base = directory) {
	const files = [];
	const entries = await readdir(directory, { withFileTypes: true });
	entries.sort((a, b) => a.name.localeCompare(b.name));
	for (const entry of entries) {
		const path = resolve(directory, entry.name);
		if (entry.isDirectory()) {
			if (entry.name !== ".git" && entry.name !== "node_modules") {
				files.push(...(await listMarkdownFiles(path, base)));
			}
		} else if (entry.isFile() && isMarkdownFile(entry.name)) {
			files.push({ path, relativePath: posix(relative(base, path)) });
		}
	}
	return files;
}

/** Read the canonical package names, versions, and descriptions. */
export async function readPackageManifests(repositoryRoot) {
	const packagesDir = resolve(repositoryRoot, "packages");
	let entries;
	try {
		entries = await readdir(packagesDir, { withFileTypes: true });
	} catch (error) {
		if (error.code === "ENOENT") return [];
		throw error;
	}

	const packages = [];
	const names = new Set();
	for (const entry of entries) {
		if (!entry.isDirectory()) continue;
		const manifestPath = resolve(packagesDir, entry.name, "package.json");
		let manifest;
		try {
			manifest = JSON.parse(await readFile(manifestPath, "utf8"));
		} catch (error) {
			if (error.code === "ENOENT") continue;
			throw new Error(`Could not read package manifest ${manifestPath}: ${error.message}`);
		}
		if (
			typeof manifest.name !== "string" ||
			!manifest.name ||
			typeof manifest.version !== "string" ||
			!manifest.version
		) {
			throw new Error(`Package manifest ${manifestPath} must contain a name and version`);
		}
		if (names.has(manifest.name)) {
			throw new Error(`Duplicate package name in ${manifestPath}: ${manifest.name}`);
		}
		names.add(manifest.name);
		packages.push({
			name: manifest.name,
			version: manifest.version,
			description: typeof manifest.description === "string" ? manifest.description : "",
			npmUrl: `https://www.npmjs.com/package/${manifest.name}`,
		});
	}

	// Keep the framework first, then use a stable alphabetical companion order.
	return packages.sort((a, b) => {
		if (a.name === "@orditojs/core") return -1;
		if (b.name === "@orditojs/core") return 1;
		return a.name.localeCompare(b.name);
	});
}

export function packageVersionsMarkdown(packages) {
	if (packages.length === 0) return "";
	const rows = packages.map(
		(pkg) =>
			`| \`${pkg.name}\` | \`${pkg.version}\` | [npm](${pkg.npmUrl}) |`,
	);
	return [
		"## Package versions",
		"",
		"Versions are read from the package manifests in the synced ordito checkout.",
		"",
		"| Package | Version | npm |",
		"| --- | --- | --- |",
		...rows,
	].join("\n");
}

async function run(command, args, cwd) {
	await new Promise((resolve, reject) => {
		const child = spawn(command, args, { cwd, stdio: "inherit" });
		child.once("error", reject);
		child.once("exit", (code, signal) => {
			if (code === 0) {
				resolve();
				return;
			}
			reject(new Error(
				`${command} ${args.join(" ")} failed${signal ? ` (${signal})` : ` with exit code ${code}`}`,
			));
		});
	});
}

async function runPnpm(args, cwd) {
	const manifest = JSON.parse(await readFile(join(cwd, "package.json"), "utf8"));
	const version = manifest.packageManager?.split("@").at(-1);
	if (!version) throw new Error(`No packageManager version in ${cwd}/package.json`);
	const npx = process.platform === "win32" ? "npx.cmd" : "npx";
	await run(npx, ["--yes", `pnpm@${version}`, ...args], cwd);
}

async function ensureMillionRowsReady(sourceDir) {
	const coreDist = join(sourceDir, "packages", "core", "dist", "index.js");
	const exampleCore = join(
		sourceDir,
		"examples",
		"million-rows",
		"node_modules",
		"@orditojs",
		"core",
		"package.json",
	);
	if (!existsSync(exampleCore)) {
		await runPnpm(["install", "--frozen-lockfile"], sourceDir);
	}
	if (!existsSync(coreDist)) {
		await runPnpm(["--filter", "@orditojs/core", "build"], sourceDir);
	}
}

async function addSharedHeader(destination) {
	const path = join(destination, "index.html");
	let html = await readFile(path, "utf8");
	const header = await readFile(join(SITE_ROOT, "src", "shared-header.html"), "utf8");
	const appStyles = /<link rel="stylesheet" href="[^"]*src\/style\.css" \/>/;
	const stylesMatch = html.match(appStyles);
	if (stylesMatch === null) throw new Error("Could not find the demo stylesheet in index.html");
	html = html.replace(
		stylesMatch[0],
		`<link rel="stylesheet" href="/styles.css" />\n  <style>#app [data-testid="theme-toggle"]{display:none}</style>\n  ${stylesMatch[0]}`,
	);
	const body = /<body[^>]*>/;
	const bodyMatch = html.match(body);
	if (bodyMatch === null) throw new Error("Could not find the demo body in index.html");
	html = html.replace(
		bodyMatch[0],
		`${bodyMatch[0]}\n<div class="scrim" aria-hidden="true"></div>\n${header}\n  <script type="module" src="/nav.js"></script>`,
	);
	await writeFile(path, html);
}

/**
 * Prepare the million-rows example as a static public demo. The ordito
 * checkout is allowed to be unbuilt (as it is in the website CI), so install
 * and build only the core artifacts needed by its deterministic generator.
 */
export async function syncMillionRows({
	sourceDir = resolve(SITE_ROOT, DEFAULT_ORDITO_DIR),
	outputDir = resolve(SITE_ROOT, DEFAULT_MILLION_ROWS_OUTPUT),
	ensureReady = true,
} = {}) {
	const repositoryRoot = resolve(sourceDir);
	const script = join(
		repositoryRoot,
		"examples",
		"million-rows",
		"scripts",
		"prepare-static.mjs",
	);
	if (!existsSync(script)) {
		return { skipped: true, reason: "example not present", sourceDir: repositoryRoot };
	}
	if (ensureReady) await ensureMillionRowsReady(repositoryRoot);
	const { prepareStatic } = await import(pathToFileURL(script).href);
	const result = await prepareStatic({
		destination: resolve(outputDir),
		basePath: "/examples/million-rows",
	});
	await addSharedHeader(result.destination);
	return { skipped: false, sourceDir: repositoryRoot, ...result };
}

/** Copy and rewrite the ordito docs into the generated Astro collection. */
export async function syncOrditoDocs({
	sourceDir = resolve(SITE_ROOT, DEFAULT_ORDITO_DIR),
	outputDir = resolve(SITE_ROOT, DEFAULT_OUTPUT_DIR),
	packagesOutput = resolve(SITE_ROOT, DEFAULT_PACKAGES_OUTPUT),
	ref = process.env.ORDITO_REF || DEFAULT_ORDITO_REF,
} = {}) {
	const repositoryRoot = resolve(sourceDir);
	const docsDir = resolve(repositoryRoot, "docs");
	const destination = resolve(outputDir);
	const packagesDestination = resolve(packagesOutput);
	if (!ref) throw new Error("The ordito ref must not be empty");
	if (isWithin(docsDir, destination) || isWithin(destination, docsDir)) {
		throw new Error("The generated docs directory must not overlap the ordito source docs");
	}
	if (isWithin(repositoryRoot, packagesDestination)) {
		throw new Error("The generated package metadata must be outside the ordito source checkout");
	}
	if (
		isWithin(destination, packagesDestination) ||
		isWithin(packagesDestination, destination)
	) {
		throw new Error("The generated package metadata must not overlap the generated docs");
	}

	const [sourceFiles, packages] = await Promise.all([
		listMarkdownFiles(docsDir),
		readPackageManifests(repositoryRoot),
	]);
	if (sourceFiles.length === 0) {
		throw new Error(`No Markdown documentation found in ${docsDir}`);
	}

	const generated = [];
	const routes = new Map();
	for (const file of sourceFiles) {
		const route = docsRouteFromRelative(file.relativePath);
		if (routes.has(route)) {
			throw new Error(`Docs route collision: ${routes.get(route)} and ${file.relativePath}`);
		}
		routes.set(route, file.relativePath);
		const markdown = await readFile(file.path, "utf8");
		const rewritten = rewriteMarkdownLinks(markdown, {
			filePath: file.path,
			docsDir,
			sourceDir: repositoryRoot,
			ref,
		});
		const versionSection = route === "/docs/packages"
			? packageVersionsMarkdown(packages)
			: "";
		generated.push({
			relativePath: file.relativePath,
			route,
			content: versionSection
				? `${rewritten.trimEnd()}\n\n${versionSection}\n`
				: rewritten,
		});
	}

	await rm(destination, { recursive: true, force: true });
	await mkdir(destination, { recursive: true });
	for (const file of generated) {
		const path = resolve(destination, file.relativePath);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(path, file.content);
	}
	await mkdir(dirname(packagesDestination), { recursive: true });
	await writeFile(
		packagesDestination,
		`${JSON.stringify({ ref, packages }, null, 2)}\n`,
	);

	return {
		sourceDir: repositoryRoot,
		docsDir,
		outputDir: destination,
		packagesOutput: packagesDestination,
		ref,
		packages,
		files: generated.map(({ relativePath, route }) => ({ relativePath, route })),
	};
}

export function parseSyncArgs(argv, env = process.env) {
	const options = {
		sourceDir: env.ORDITO_DIR,
		outputDir: env.ORDITO_OUTPUT_DIR,
		packagesOutput: env.ORDITO_PACKAGES_OUTPUT,
		ref: env.ORDITO_REF || env.ORDITO_SHA || DEFAULT_ORDITO_REF,
	};
	const positional = [];

	for (let index = 0; index < argv.length; index++) {
		const argument = argv[index];
		const [name, inlineValue] = argument.split(/=(.*)/s, 2);
		const takesValue = (value) => {
			if (value !== undefined) return value;
			index++;
			if (index >= argv.length) throw new Error(`${name} requires a value`);
			return argv[index];
		};

		if (name === "--ref" || name === "--ordito-ref") options.ref = takesValue(inlineValue);
		else if (name === "--output" || name === "--output-dir") options.outputDir = takesValue(inlineValue);
		else if (name === "--packages-output" || name === "--packages-output-file") options.packagesOutput = takesValue(inlineValue);
		else if (name === "--ordito-dir") options.sourceDir = takesValue(inlineValue);
		else if (argument.startsWith("-")) throw new Error(`Unknown option: ${argument}`);
		else positional.push(argument);
	}
	if (positional.length > 1) throw new Error("Expected at most one ordito source directory");
	if (positional[0]) options.sourceDir = positional[0];
	return options;
}

const USAGE = `Usage: node scripts/sync-ordito-docs.mjs [ordito-dir] [--ref <ref>] [--output <dir>]

Environment: ORDITO_DIR (default: ../ordito), ORDITO_REF (default: main),
ORDITO_OUTPUT_DIR (default: src/content/docs), and ORDITO_PACKAGES_OUTPUT
(default: src/data/packages.json). ORDITO_SHA is accepted as an alias for
ORDITO_REF when a commit SHA is supplied.`;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	try {
		if (process.argv.includes("--help") || process.argv.includes("-h")) {
			console.log(USAGE);
		} else {
			const options = parseSyncArgs(process.argv.slice(2));
			const result = await syncOrditoDocs({
				...options,
				sourceDir: options.sourceDir ? resolve(options.sourceDir) : undefined,
				outputDir: options.outputDir ? resolve(options.outputDir) : undefined,
				packagesOutput: options.packagesOutput ? resolve(options.packagesOutput) : undefined,
			});
			console.log(
				`Synced ${result.files.length} docs files and ${result.packages.length} package manifests from ${result.docsDir} (ref: ${result.ref})`,
			);
			const millionRows = await syncMillionRows({ sourceDir: result.sourceDir });
			if (millionRows.skipped) {
				console.log("Million-rows example not present; skipped static demo");
			} else {
				console.log(`Prepared million-rows static demo at ${millionRows.destination}`);
			}
		}
	} catch (error) {
		console.error(`error: ${error.message}`);
		console.error(USAGE);
		process.exitCode = 1;
	}
}
