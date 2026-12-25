#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(scriptDir, "..");
const MAX_CATALOG_ENTRY_BYTES = 256 * 1024;
const MAX_ARTIFACT_BYTES = 64 * 1024 * 1024;
const semverPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
const pluginIdPattern = /^it\.aspirin\.[A-Za-z0-9._-]+$/;
const tagPattern = /^([a-z0-9][a-z0-9-]*)-v(.+)$/;

function fail(message) {
  throw new Error(message);
}

function parseArgs(argv) {
  const options = {
    root: defaultRoot,
    repository: process.env.STEWARD_REPOSITORY || "iFence/steward",
    tag: process.env.RELEASE_TAG || "",
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!["--root", "--repository", "--tag"].includes(argument)) {
      fail(`unknown argument ${argument}`);
    }
    const value = argv[index + 1];
    if (!value) fail(`${argument} requires a value`);
    index += 1;
    if (argument === "--root") options.root = path.resolve(value);
    if (argument === "--repository") options.repository = value;
    if (argument === "--tag") options.tag = value;
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(options.repository)) {
    fail("repository must use OWNER/NAME");
  }
  return options;
}

function readJson(file, label) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    fail(`${label} is not valid JSON: ${error.message}`);
  }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function validateUrl(value, label) {
  if (value == null) return;
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`${label} is not a URL`);
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) {
    fail(`${label} must be a credential-free HTTP(S) URL`);
  }
}

function validateCatalogEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    fail("catalog entry must be an object");
  }
  if (typeof entry.id !== "string" || !pluginIdPattern.test(entry.id)) {
    fail("catalog entry is not an official Steward plugin");
  }
  if (typeof entry.name !== "string" || !entry.name.trim() || entry.name.length > 128) {
    fail("catalog entry name is invalid");
  }
  if (typeof entry.version !== "string" || !semverPattern.test(entry.version)) {
    fail("catalog entry version is invalid");
  }
  if (!Number.isSafeInteger(entry.build) || entry.build < 1) {
    fail("catalog entry build is invalid");
  }
  if (
    typeof entry.description !== "string" ||
    !entry.description.trim() ||
    entry.description.length > 4096
  ) {
    fail("catalog entry description is invalid");
  }
  if (
    !Array.isArray(entry.categories) ||
    entry.categories.length < 1 ||
    entry.categories.length > 8 ||
    entry.categories.some(
      (category) => typeof category !== "string" || !category.trim() || category.length > 64,
    ) ||
    new Set(entry.categories).size !== entry.categories.length
  ) {
    fail("catalog entry categories are invalid");
  }
  for (const field of ["artifactSha256", "packageSha256"]) {
    if (typeof entry[field] !== "string" || !/^[0-9a-f]{64}$/i.test(entry[field])) {
      fail(`catalog entry ${field} is invalid`);
    }
  }
  if (
    !Number.isSafeInteger(entry.artifactSize) ||
    entry.artifactSize < 1 ||
    entry.artifactSize > MAX_ARTIFACT_BYTES
  ) {
    fail("catalog entry artifactSize is invalid");
  }
  if (typeof entry.minHostVersion !== "string" || !semverPattern.test(entry.minHostVersion)) {
    fail("catalog entry minHostVersion is invalid");
  }
  if (
    typeof entry.publisherKeyId !== "string" ||
    !entry.publisherKeyId.trim() ||
    entry.publisherKeyId.length > 256
  ) {
    fail("catalog entry publisherKeyId is invalid");
  }
  if (!["stable", "preview"].includes(entry.channel)) {
    fail("catalog entry channel is invalid");
  }
  if (typeof entry.publishedAt !== "string" || !Number.isFinite(Date.parse(entry.publishedAt))) {
    fail("catalog entry publishedAt is invalid");
  }
  for (const field of ["sourceUrl", "homepage", "changelogUrl"]) {
    validateUrl(entry[field], `catalog entry ${field}`);
  }
}

function validateAdmission(admission, entry) {
  if (!admission || admission.policyVersion !== 1 || admission.accepted !== true) {
    fail("release admission report is not accepted policy version 1");
  }
  for (const field of ["pluginId", "version", "packageSha256", "publisherKeyId"]) {
    const expected =
      field === "pluginId"
        ? entry.id
        : field === "packageSha256"
          ? entry.packageSha256
          : entry[field];
    if (String(admission[field]).toLowerCase() !== String(expected).toLowerCase()) {
      fail(`release admission ${field} does not match catalog entry`);
    }
  }
  if (admission.build !== entry.build) {
    fail("release admission build does not match catalog entry");
  }
  if (admission.requiredHostApi !== entry.minHostVersion) {
    fail("release admission host API does not match catalog entry");
  }
}

async function githubJson(url) {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "steward-marketplace-ingest",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  const response = await fetch(url, {
    headers,
  });
  if (!response.ok) {
    fail(`GitHub API returned HTTP ${response.status} for ${url}`);
  }
  return response.json();
}

async function downloadAsset(asset, maximumBytes) {
  if (!asset.browser_download_url) fail(`release asset ${asset.name} has no download URL`);
  validateUrl(asset.browser_download_url, asset.name);
  const response = await fetch(asset.browser_download_url, {
    headers: { "User-Agent": "steward-marketplace-ingest" },
  });
  if (!response.ok) {
    fail(`downloading ${asset.name} returned HTTP ${response.status}`);
  }
  const length = Number(response.headers.get("content-length") || 0);
  if (length > maximumBytes) fail(`${asset.name} exceeds its size limit`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length > maximumBytes) fail(`${asset.name} exceeds its size limit`);
  return bytes;
}

async function listReleases(repository, tag) {
  const base = `https://api.github.com/repos/${repository}`;
  if (tag) {
    return [await githubJson(`${base}/releases/tags/${encodeURIComponent(tag)}`)];
  }
  const releases = [];
  for (let page = 1; page <= 10; page += 1) {
    const batch = await githubJson(`${base}/releases?per_page=100&page=${page}`);
    releases.push(...batch);
    if (batch.length < 100) break;
  }
  return releases;
}

function releaseCandidate(release) {
  if (release.draft) return false;
  const tag = tagPattern.exec(release.tag_name || "");
  if (!tag || tag[1] === "host-api") return false;
  const assets = release.assets || [];
  return assets.some((asset) => asset.name === "catalog-entry.json");
}

function optional(value, key) {
  return value == null || value === "" ? {} : { [key]: value };
}

async function ingestRelease(root, release) {
  const assets = release.assets || [];
  const entryAsset = assets.find((asset) => asset.name === "catalog-entry.json");
  const archiveAssets = assets.filter(
    (asset) => asset.name.startsWith("steward-plugin-") && asset.name.endsWith(".zip"),
  );
  const admissionAssets = assets.filter(
    (asset) => asset.name.startsWith("steward-plugin-") && asset.name.endsWith(".json"),
  );
  if (!entryAsset || archiveAssets.length !== 1 || admissionAssets.length !== 1) {
    fail(
      `${release.tag_name}: expected catalog entry, one plugin archive, and one admission report`,
    );
  }

  const [entryBytes, archive, admissionBytes] = await Promise.all([
    downloadAsset(entryAsset, MAX_CATALOG_ENTRY_BYTES),
    downloadAsset(archiveAssets[0], MAX_ARTIFACT_BYTES),
    downloadAsset(admissionAssets[0], MAX_CATALOG_ENTRY_BYTES),
  ]);
  let entry;
  let admission;
  try {
    entry = JSON.parse(entryBytes.toString("utf8"));
    admission = JSON.parse(admissionBytes.toString("utf8"));
  } catch (error) {
    fail(`${release.tag_name}: release metadata is invalid JSON: ${error.message}`);
  }
  validateCatalogEntry(entry);
  validateAdmission(admission, entry);
  if (!release.tag_name.endsWith(`-v${entry.version}`)) {
    fail(`${release.tag_name}: release tag does not match catalog entry version ${entry.version}`);
  }
  const archiveSha256 = sha256(archive);
  if (archive.length !== entry.artifactSize) {
    fail(`${entry.id}: archive size does not match catalog entry`);
  }
  if (archiveSha256 !== entry.artifactSha256.toLowerCase()) {
    fail(`${entry.id}: archive SHA-256 does not match catalog entry`);
  }

  const registryRelative = path.posix.join(
    "registry",
    entry.channel === "preview" ? "preview" : "plugins",
    `${entry.id}.json`,
  );
  const registryFile = path.join(root, ...registryRelative.split("/"));
  const existing = fs.existsSync(registryFile) ? readJson(registryFile, registryRelative) : null;
  const artifactRelative = `packages/${entry.id}/${entry.version}/${entry.id}-${entry.version}.zip`;
  const artifactFile = path.join(root, ...artifactRelative.split("/"));
  if (existing?.artifact === artifactRelative) {
    if (fs.existsSync(artifactFile) && sha256(fs.readFileSync(artifactFile)) !== archiveSha256) {
      fail(`${entry.id}: existing immutable artifact has different bytes`);
    }
    return { action: "unchanged", id: entry.id, version: entry.version };
  }
  if (fs.existsSync(artifactFile)) {
    if (sha256(fs.readFileSync(artifactFile)) !== archiveSha256) {
      fail(`${entry.id}: ${artifactRelative} already exists with different bytes`);
    }
  } else {
    fs.mkdirSync(path.dirname(artifactFile), { recursive: true });
    fs.writeFileSync(artifactFile, archive);
  }

  const description = entry.description || existing?.description;
  const categories = entry.categories || existing?.categories;
  if (!description || !Array.isArray(categories) || !categories.length) {
    fail(`${entry.id}: catalog entry has no marketplace description or categories`);
  }
  const metadata = {
    schemaVersion: 1,
    id: entry.id,
    artifact: artifactRelative,
    description,
    categories,
    ...optional(entry.publisherId ?? existing?.publisherId, "publisherId"),
    publishedAt: entry.publishedAt,
    channel: entry.channel,
    ...optional(entry.sourceUrl ?? existing?.sourceUrl, "sourceUrl"),
    ...optional(entry.homepage ?? existing?.homepage, "homepage"),
    ...optional(entry.changelogUrl ?? existing?.changelogUrl, "changelogUrl"),
    ...optional(entry.license ?? existing?.license, "license"),
    previousArtifact: existing?.artifact ?? null,
    revoked: existing?.revoked ?? false,
    revokedReason: existing?.revokedReason ?? null,
  };
  writeJson(registryFile, metadata);
  return {
    action: "updated",
    id: entry.id,
    version: entry.version,
    channel: entry.channel,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const releases = (await listReleases(options.repository, options.tag))
    .filter(releaseCandidate)
    .sort((left, right) =>
      String(left.published_at || "").localeCompare(String(right.published_at || "")),
    );
  if (!releases.length) {
    console.log("No official plugin releases were found.");
    return;
  }
  for (const release of releases) {
    const result = await ingestRelease(options.root, release);
    console.log(
      `${result.action}: ${result.id} ${result.version} (${result.channel || "existing"})`,
    );
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`official plugin ingestion failed: ${error.message}`);
    process.exitCode = 1;
  });
}

export { validateAdmission, validateCatalogEntry };
