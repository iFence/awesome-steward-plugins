import assert from "node:assert/strict";
import test from "node:test";

import { validateAdmission, validateCatalogEntry } from "./ingest-official.mjs";

const entry = {
  id: "it.aspirin.calendar",
  name: "Calendar",
  version: "0.4.0",
  build: 9,
  description: "Holiday-aware calendar.",
  categories: ["productivity"],
  minHostVersion: "0.5.0",
  artifactUrl: "https://github.com/iFence/steward/releases/download/calendar-v0.4.0/plugin.zip",
  artifactSha256: "a".repeat(64),
  artifactSize: 12,
  packageSha256: "b".repeat(64),
  publisherKeyId: "publisher-key",
  channel: "stable",
  publishedAt: "2026-12-25T00:00:00Z",
};

const admission = {
  policyVersion: 1,
  accepted: true,
  pluginId: entry.id,
  version: entry.version,
  build: entry.build,
  packageSha256: entry.packageSha256,
  publisherKeyId: entry.publisherKeyId,
  requiredHostApi: entry.minHostVersion,
};

test("official release metadata accepts a complete stable entry", () => {
  assert.doesNotThrow(() => validateCatalogEntry(entry));
  assert.doesNotThrow(() => validateAdmission(admission, entry));
});

test("official release metadata rejects non-official, unsafe, and mismatched data", () => {
  assert.throws(() => validateCatalogEntry({ ...entry, id: "com.example.plugin" }));
  assert.throws(() => validateCatalogEntry({ ...entry, categories: ["a", "a"] }));
  assert.throws(
    () => validateAdmission({ ...admission, packageSha256: "c".repeat(64) }, entry),
    /packageSha256/,
  );
});
