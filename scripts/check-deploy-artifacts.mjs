import { readdir, readFile, rm } from "node:fs/promises";
import { resolve, relative } from "node:path";
import { pathToFileURL } from "node:url";

const forbiddenDirectories = new Set([
	".git",
	".github",
	".pi",
	".claude",
	".vscode",
	".astro",
	".cache",
	".data",
	"node_modules",
	"fact-check",
	"fact-check-2",
	"logs",
]);
const secretNames = /(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL)/i;
const secretPatterns = [
	/-----BEGIN (?:RSA |EC |OPENSSH |DSA |ENCRYPTED )?PRIVATE KEY-----/,
	/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
	/\bgh[pousr]_[A-Za-z0-9]{36,}\b/,
	/\bgithub_pat_[A-Za-z0-9_]{40,}\b/,
	/\bsk-ant-[A-Za-z0-9_-]{20,}\b/,
];

export async function checkDeployArtifacts(directory, { env = process.env, clean = false } = {}) {
	const root = resolve(directory);
	const errors = [];
	const removed = [];
	let files = 0;
	const secrets = Object.entries(env)
		.filter(([name, value]) => secretNames.test(name) && value && value.length >= 8)
		.map(([name, value]) => ({ name, value: Buffer.from(value) }));

	async function walk(directory) {
		for (const entry of await readdir(directory, { withFileTypes: true })) {
			const path = resolve(directory, entry.name);
			const name = relative(root, path);
			if (entry.isSymbolicLink()) {
				errors.push(`${name}: symbolic links are not deployable`);
				continue;
			}
			if (entry.name === ".DS_Store" || entry.name.startsWith("._")) {
				if (clean && entry.isFile()) {
					await rm(path);
					removed.push(name);
				} else errors.push(`${name}: macOS metadata`);
				continue;
			}
			if (entry.isDirectory()) {
				if (forbiddenDirectories.has(entry.name)) errors.push(`${name}: development directory`);
				else await walk(path);
				continue;
			}
			if (!entry.isFile()) {
				errors.push(`${name}: unsupported file type`);
				continue;
			}
			files++;
			if (
				/^\.env(?:\.|$)/.test(entry.name) ||
				/\.(?:map|log|pem|key|p12|pfx|ts|tsx|mdx|bak|swp)$/i.test(entry.name)
			)
				errors.push(`${name}: non-public artifact`);
			const data = await readFile(path);
			for (const secret of secrets) {
				if (data.includes(secret.value))
					errors.push(`${name}: contains environment secret ${secret.name}`);
			}
			const text = data.toString("utf8");
			if (secretPatterns.some((pattern) => pattern.test(text)))
				errors.push(`${name}: credential pattern detected`);
		}
	}
	await walk(root);
	return { files, removed, errors };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	try {
		// Local builds use .env; CI-provided values retain precedence.
		const { config } = await import("dotenv");
		config({ quiet: true });
		const args = process.argv.slice(2);
		const root = args.find((arg) => !arg.startsWith("--")) || "dist";
		const result = await checkDeployArtifacts(root, { clean: args.includes("--clean") });
		for (const name of result.removed) console.log(`removed: ${name}`);
		for (const error of result.errors) console.error(`error: ${error}`);
		console.log(`artifacts: ${result.files} checked; ${result.errors.length} violations`);
		process.exitCode = result.errors.length ? 1 : 0;
	} catch {
		console.error(
			"error: deployment artifact inspection failed; verify the output directory exists and is readable",
		);
		process.exitCode = 1;
	}
}
