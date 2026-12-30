import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDeployArtifacts } from "./check-deploy-artifacts.mjs";

async function fixture(t, files) {
	const root = await mkdtemp(join(tmpdir(), "deploy-artifacts-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const [name, content] of Object.entries(files)) {
		const path = join(root, name);
		await mkdir(join(path, ".."), { recursive: true });
		await writeFile(path, content);
	}
	return root;
}

test("allows site files, public downloads, licenses and host configuration", async (t) => {
	const root = await fixture(t, {
		"index.html": "<h1>Public</h1>",
		".htaccess": "Options -Indexes",
		".well-known/atproto-did": "did:plc:example",
		"assets/main.js": "console.log('public')",
		"data.geojson": "{}",
		"README.md": "Public reproduction notes",
		LICENSE: "MIT",
	});
	assert.deepEqual((await checkDeployArtifacts(root, { env: {} })).errors, []);
});

test("removes only macOS metadata when explicitly requested", async (t) => {
	const root = await fixture(t, {
		"images/.DS_Store": "metadata",
		"images/._photo.jpg": "metadata",
		"images/photo.jpg": "image",
	});
	assert.equal((await checkDeployArtifacts(root, { env: {} })).errors.length, 2);
	const result = await checkDeployArtifacts(root, { env: {}, clean: true });
	assert.equal(result.removed.length, 2);
	assert.deepEqual(result.errors, []);
	await access(join(root, "images/photo.jpg"));
});

test("rejects development artifacts and symlinks", async (t) => {
	const root = await fixture(t, {
		".env.production": "x",
		"bundle.js.map": "{}",
		"debug.log": "x",
		".pi/session.json": "{}",
		"private.pem": "x",
	});
	await symlink(join(root, "debug.log"), join(root, "linked.log"));
	const result = await checkDeployArtifacts(root, { env: {}, clean: true });
	assert.equal(result.errors.length, 6);
	assert.ok(result.errors.some((error) => error.includes("symbolic links")));
	await access(join(root, ".env.production"));
});

test("detects injected environment secrets without printing their values", async (t) => {
	const value = "test-secret-value-not-for-deployment";
	const root = await fixture(t, { "index.html": `prefix ${value} suffix` });
	const result = await checkDeployArtifacts(root, {
		env: { GEOAPIFY_API_KEY: value, PUBLIC_URL: "https://example.com" },
	});
	assert.equal(result.errors.length, 1);
	assert.ok(result.errors[0].includes("GEOAPIFY_API_KEY"));
	assert.ok(!JSON.stringify(result).includes(value));
});

test("detects private key material without an environment value", async (t) => {
	const root = await fixture(t, { "asset.txt": "-----BEGIN OPENSSH PRIVATE KEY-----\nexample" });
	assert.equal((await checkDeployArtifacts(root, { env: {} })).errors.length, 1);
});

test("fails when build output is missing", async () => {
	await assert.rejects(
		checkDeployArtifacts(join(tmpdir(), "missing-deploy-output", "dist"), { env: {} }),
	);
});
