#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(scriptDir, "..");

function fail(message) {
  throw new Error(message);
}

function parseArgs(argv) {
  const options = {
    check: false,
    root: defaultRoot,
    outputDir: path.join(defaultRoot, "_site"),
    stewardPlugin: process.env.STEWARD_PLUGIN || "steward-plugin",
    baseUrl: process.env.MARKETPLACE_BASE_URL || defaultBaseUrl(),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--check") {
      options.check = true;
      continue;
    }
    if (["--root", "--output-dir", "--steward-plugin", "--base-url"].includes(argument)) {
      const value = argv[index + 1];
      if (!value) fail(`${argument} requires a value`);
      index += 1;
      if (argument === "--root") options.root = path.resolve(value);
      if (argument === "--output-dir") options.outputDir = path.resolve(value);
      if (argument === "--steward-plugin") options.stewardPlugin = value;
      if (argument === "--base-url") options.baseUrl = value;
      continue;
    }
    fail(`unknown argument ${argument}`);
  }
  options.root = path.resolve(options.root);
  options.outputDir = path.resolve(options.outputDir);
  options.baseUrl = normalizeBaseUrl(options.baseUrl);
  if (options.stewardPlugin.includes("/") || options.stewardPlugin.includes("\\")) {
    options.stewardPlugin = path.resolve(options.stewardPlugin);
  }
  if (
    options.outputDir === path.parse(options.outputDir).root ||
    options.outputDir === options.root
  ) {
    fail("output directory must not be the filesystem root or repository root");
  }
  return options;
}

function defaultBaseUrl() {
  const repository = process.env.GITHUB_REPOSITORY;
  if (repository && repository.includes("/")) {
    const [owner, repo] = repository.split("/", 2);
    return `https://${owner.toLowerCase()}.github.io/${repo}`;
  }
  return "https://ifence.github.io/awesome-steward-plugins";
}

function normalizeBaseUrl(value) {
  const url = new URL(value);
  const loopback = ["127.0.0.1", "::1", "localhost"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    fail("marketplace base URL must use HTTPS (HTTP is allowed only for loopback tests)");
  }
  if (url.username || url.password) {
    fail("marketplace base URL must not contain credentials");
  }
  url.pathname = url.pathname.replace(/\/+$/, "");
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function resolveRepositoryFile(root, relativePath, label) {
  if (typeof relativePath !== "string" || relativePath.trim() !== relativePath || !relativePath) {
    fail(`${label} must be a non-empty relative path`);
  }
  if (relativePath.includes("\\") || path.posix.isAbsolute(relativePath)) {
    fail(`${label} must use forward slashes and remain relative`);
  }
  const resolved = path.resolve(root, ...relativePath.split("/"));
  if (!inside(root, resolved)) fail(`${label} escapes the repository`);
  return resolved;
}

function loadJson(file, label) {
  let value;
  try {
    value = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    fail(`${label} is not valid JSON: ${error.message}`);
  }
  return value;
}

function validateInfoUrl(value, label) {
  if (value == null) return;
  if (typeof value !== "string" || value.length > 8192) {
    fail(`${label} must be a string no longer than 8192 bytes`);
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`${label} is not a valid URL`);
  }
  if (!["https:", "http:"].includes(url.protocol)) {
    fail(`${label} must use HTTP or HTTPS`);
  }
  if (url.username || url.password) {
    fail(`${label} must not contain credentials`);
  }
}

function validateSubmission(metadata, file) {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    fail(`${file} must contain a JSON object`);
  }
  if (metadata.schemaVersion !== 1) fail(`${file}: schemaVersion must be 1`);
  if (typeof metadata.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$/.test(metadata.id)) {
    fail(`${file}: invalid plugin id`);
  }
  if (path.basename(file, ".json") !== metadata.id) {
    fail(`${file}: filename must match plugin id ${metadata.id}`);
  }
  if (typeof metadata.artifact !== "string") fail(`${file}: artifact is required`);
  if (typeof metadata.description !== "string" || !metadata.description.trim()) {
    fail(`${file}: description is required`);
  }
  if (metadata.description.length > 4096) fail(`${file}: description is too long`);
  if (
    !Array.isArray(metadata.categories) ||
    metadata.categories.length < 1 ||
    metadata.categories.length > 8 ||
    metadata.categories.some(
      (category) => typeof category !== "string" || !category.trim() || category.length > 64,
    )
  ) {
    fail(`${file}: categories must contain 1 through 8 non-empty strings`);
  }
  if (new Set(metadata.categories).size !== metadata.categories.length) {
    fail(`${file}: categories must be unique`);
  }
  if (
    typeof metadata.publishedAt !== "string" ||
    !Number.isFinite(Date.parse(metadata.publishedAt))
  ) {
    fail(`${file}: publishedAt must be a parseable date string`);
  }
  if (metadata.channel !== undefined && !["stable", "preview"].includes(metadata.channel)) {
    fail(`${file}: channel must be stable or preview`);
  }
  if (metadata.revoked !== undefined && typeof metadata.revoked !== "boolean") {
    fail(`${file}: revoked must be a boolean`);
  }
  if (
    metadata.revokedReason != null &&
    (typeof metadata.revokedReason !== "string" || metadata.revokedReason.length > 1024)
  ) {
    fail(`${file}: revokedReason must be a string no longer than 1024 bytes`);
  }
  for (const field of ["sourceUrl", "homepage", "changelogUrl"]) {
    validateInfoUrl(metadata[field], `${file}: ${field}`);
  }
  if (
    metadata.license != null &&
    (typeof metadata.license !== "string" || metadata.license.length > 128)
  ) {
    fail(`${file}: license must be a string no longer than 128 bytes`);
  }
  return metadata;
}

function runSteward(pluginCommand, args, tempRoot) {
  const result = spawnSync(pluginCommand, args, {
    cwd: tempRoot,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    shell: false,
  });
  if (result.error) {
    fail(`could not run ${pluginCommand}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    fail(
      `${pluginCommand} ${args.join(" ")} failed (${result.status}):\n${result.stderr || result.stdout}`,
    );
  }
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    fail(`steward-plugin returned invalid JSON: ${error.message}\n${result.stdout}`);
  }
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function sha256Text(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function catalogSequence() {
  const explicit = process.env.MARKETPLACE_SEQUENCE;
  if (explicit !== undefined) {
    const sequence = Number(explicit);
    if (!Number.isSafeInteger(sequence) || sequence < 1) {
      fail("MARKETPLACE_SEQUENCE must be a positive safe integer");
    }
    return sequence;
  }
  return Date.now();
}

function validateInspection(inspection, metadata, artifact) {
  if (inspection.appId !== metadata.id) {
    fail(`${metadata.id}: signed app id ${inspection.appId} does not match submission`);
  }
  if (!inspection.signatureValid) {
    fail(`${metadata.id}: signature invalid: ${inspection.signatureError}`);
  }
  if (!inspection.trusted) {
    fail(`${metadata.id}: package is not trusted: ${inspection.trustError}`);
  }
  if (!inspection.policy?.passed) {
    fail(`${metadata.id}: release policy failed: ${(inspection.policy?.errors || []).join("; ")}`);
  }
  if (!inspection.publisherKeyId) {
    fail(`${metadata.id}: trusted publisher key id is missing`);
  }
  if (!inspection.minHostVersion) {
    fail(`${metadata.id}: minHostVersion is missing`);
  }
  const expectedDir = path.join("packages", metadata.id, inspection.version);
  const expectedName = `${metadata.id}-${inspection.version}.zip`;
  if (
    path.dirname(metadata.artifact).replace(/\\/g, "/") !== expectedDir.replace(/\\/g, "/") ||
    path.basename(metadata.artifact) !== expectedName
  ) {
    fail(
      `${metadata.id}: artifact must be ${expectedDir.replace(/\\/g, "/")}/${expectedName}, got ${metadata.artifact}`,
    );
  }
  if (!fs.statSync(artifact).isFile()) fail(`${metadata.id}: artifact is not a file`);
}

function optional(value, key) {
  return value == null ? {} : { [key]: value };
}

function writeSitePage(outputDir, root) {
  const source = path.join(root, "site");
  if (fs.existsSync(source)) {
    fs.cpSync(source, outputDir, { recursive: true });
  }
  const schemaSource = path.join(root, "schemas", "catalog-v1.schema.json");
  if (!fs.existsSync(schemaSource)) fail("schemas/catalog-v1.schema.json is missing");
  fs.copyFileSync(schemaSource, path.join(outputDir, "catalog.schema.json"));
  const searchSchemaSource = path.join(root, "schemas", "plugin-search-index-v1.schema.json");
  if (!fs.existsSync(searchSchemaSource)) {
    fail("schemas/plugin-search-index-v1.schema.json is missing");
  }
  fs.copyFileSync(searchSchemaSource, path.join(outputDir, "search-index.schema.json"));
  fs.writeFileSync(path.join(outputDir, ".nojekyll"), "", "utf8");
}

function build(options) {
  const registryDir = path.join(options.root, "registry", "plugins");
  if (!fs.existsSync(registryDir)) fail("registry/plugins directory is missing");

  const files = fs
    .readdirSync(registryDir)
    .filter((name) => name.endsWith(".json"))
    .sort((left, right) => left.localeCompare(right));
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "steward-marketplace-"));
  const cliDataDir = path.join(tempRoot, "data");
  const cliPluginsDir = path.join(cliDataDir, "plugins");
  fs.mkdirSync(cliPluginsDir, { recursive: true });
  fs.rmSync(options.outputDir, { recursive: true, force: true });
  fs.mkdirSync(options.outputDir, { recursive: true });

  const entries = [];
  const seenIds = new Set();
  const outputNames = new Set();
  try {
    for (const fileName of files) {
      const metadataFile = path.join(registryDir, fileName);
      const metadata = validateSubmission(loadJson(metadataFile, fileName), metadataFile);
      if (seenIds.has(metadata.id)) fail(`duplicate plugin id ${metadata.id}`);
      seenIds.add(metadata.id);

      const artifact = resolveRepositoryFile(
        options.root,
        metadata.artifact,
        `${metadata.id}: artifact`,
      );
      if (!fs.existsSync(artifact))
        fail(`${metadata.id}: artifact does not exist: ${metadata.artifact}`);
      const inspection = runSteward(
        options.stewardPlugin,
        ["--data-dir", cliDataDir, "--plugins-dir", cliPluginsDir, "check", artifact, "--json"],
        tempRoot,
      );
      validateInspection(inspection, metadata, artifact);

      const previousArtifact =
        metadata.previousArtifact == null
          ? null
          : resolveRepositoryFile(
              options.root,
              metadata.previousArtifact,
              `${metadata.id}: previousArtifact`,
            );
      if (previousArtifact && !fs.existsSync(previousArtifact)) {
        fail(`${metadata.id}: previousArtifact does not exist`);
      }
      const reviewArgs = [
        "--data-dir",
        cliDataDir,
        "--plugins-dir",
        cliPluginsDir,
        "review",
        artifact,
        "--json",
      ];
      if (previousArtifact) reviewArgs.push("--previous", previousArtifact);
      const review = runSteward(options.stewardPlugin, reviewArgs, tempRoot);
      if (!review.accepted) {
        fail(
          `${metadata.id}: public admission rejected the package: ${review.checks
            .filter((check) => !check.passed)
            .map((check) => `${check.code}: ${check.detail}`)
            .join("; ")}`,
        );
      }

      const revoked = metadata.revoked === true;
      const publishedPackagePath = [
        "packages",
        metadata.id,
        String(inspection.build),
        `${inspection.build}-${inspection.version}.zip`,
      ].join("/");
      if (outputNames.has(publishedPackagePath.toLowerCase())) {
        fail(`duplicate marketplace output path ${publishedPackagePath}`);
      }
      outputNames.add(publishedPackagePath.toLowerCase());
      if (!revoked) {
        const destination = path.join(options.outputDir, ...publishedPackagePath.split("/"));
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.copyFileSync(artifact, destination);
      }

      const artifactUrl = `${options.baseUrl}/${publishedPackagePath.split("/").map(encodeURIComponent).join("/")}`;
      entries.push({
        id: inspection.appId,
        name: inspection.name,
        ...(inspection.manifest.author ? { author: inspection.manifest.author } : {}),
        version: inspection.version,
        build: inspection.build,
        description: metadata.description,
        categories: metadata.categories,
        ...(inspection.manifest.icon ? { icon: inspection.manifest.icon } : {}),
        commandCount: Array.isArray(inspection.manifest.commands)
          ? inspection.manifest.commands.length
          : 0,
        minHostVersion: inspection.minHostVersion,
        ...(!revoked
          ? {
              artifactUrl,
              artifactSha256: sha256(artifact),
              artifactSize: fs.statSync(artifact).size,
            }
          : {}),
        packageSha256: inspection.packageSha256,
        publisherKeyId: inspection.publisherKeyId,
        ...optional(metadata.publisherId, "publisherId"),
        capabilities: inspection.declaredCapabilities,
        ...optional(metadata.sourceUrl, "sourceUrl"),
        ...optional(metadata.homepage, "homepage"),
        ...optional(metadata.changelogUrl, "changelogUrl"),
        ...optional(metadata.license, "license"),
        channel: metadata.channel || "stable",
        publishedAt: metadata.publishedAt,
        revoked,
        ...optional(metadata.revokedReason, "revokedReason"),
      });
    }

    writeSitePage(options.outputDir, options.root);
    const catalog = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      sequence: catalogSequence(),
      channel: "stable",
      entries,
    };
    const catalogJson = `${JSON.stringify(catalog, null, 2)}\n`;
    fs.writeFileSync(path.join(options.outputDir, "catalog.json"), catalogJson, "utf8");
    const searchIndex = {
      schemaVersion: 1,
      generatedAt: catalog.generatedAt,
      catalogSequence: catalog.sequence,
      catalogSha256: sha256Text(catalogJson),
      entries: entries
        .filter((entry) => !entry.revoked)
        .map((entry) => ({
          id: entry.id,
          name: entry.name,
          ...(entry.author ? { author: entry.author } : {}),
          version: entry.version,
          build: entry.build,
          description: entry.description,
          categories: entry.categories,
          minHostVersion: entry.minHostVersion,
          channel: entry.channel,
          publishedAt: entry.publishedAt,
          ...(entry.artifactUrl ? { artifactUrl: entry.artifactUrl } : {}),
          ...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {}),
          ...(entry.homepage ? { homepage: entry.homepage } : {}),
          ...(entry.license ? { license: entry.license } : {}),
        })),
    };
    fs.writeFileSync(
      path.join(options.outputDir, "search-index.json"),
      `${JSON.stringify(searchIndex, null, 2)}\n`,
      "utf8",
    );
    return { catalog, entries, outputDir: options.outputDir };
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

try {
  const options = parseArgs(process.argv.slice(2));
  const result = build(options);
  console.log(
    `${options.check ? "Validated" : "Built"} ${result.entries.length} marketplace entr${
      result.entries.length === 1 ? "y" : "ies"
    } at ${result.outputDir}`,
  );
  console.log(`Catalog: ${path.join(result.outputDir, "catalog.json")}`);
  console.log(`Search index: ${path.join(result.outputDir, "search-index.json")}`);
} catch (error) {
  console.error(`marketplace catalog build failed: ${error.message}`);
  process.exit(1);
}
