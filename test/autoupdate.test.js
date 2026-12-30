import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
import { openDb } from "../server/db/index.js";
import { createApp } from "../server/app.js";

// The page's code is TypeScript: transpile it, without the import that only the browser part needs.
const src = fs.readFileSync(new URL("../web/src/autoUpdate.ts", import.meta.url), "utf8").replace(/^import .*$/m, "");
const js = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { shouldReload, QUIET_MS, QUIET_EDITING_MS, RETRY_MS } = await import(`data:text/javascript,${encodeURIComponent(js)}`);

const ready = { mine: "a", server: "b", quietMs: QUIET_MS, editing: false, dialogOpen: false, lastTry: null };

test("reloads for a different build once the screen is quiet", () => {
  assert.equal(shouldReload(ready), true);
  assert.equal(shouldReload({ ...ready, quietMs: QUIET_MS - 1 }), false);
});

test("stays put on the same build, or when the server doesn't know its build", () => {
  assert.equal(shouldReload({ ...ready, server: "a" }), false);
  assert.equal(shouldReload({ ...ready, server: null }), false);
});

test("waits longer for a half-filled form, and for an open popup to close", () => {
  assert.equal(shouldReload({ ...ready, editing: true }), false);
  assert.equal(shouldReload({ ...ready, editing: true, quietMs: QUIET_EDITING_MS }), true);
  assert.equal(shouldReload({ ...ready, dialogOpen: true, quietMs: QUIET_EDITING_MS }), false);
});

test("a reload that didn't help is not repeated in a loop", () => {
  assert.equal(shouldReload({ ...ready, lastTry: { build: "b", msAgo: 1000 } }), false);
  assert.equal(shouldReload({ ...ready, lastTry: { build: "b", msAgo: RETRY_MS } }), true);
  assert.equal(shouldReload({ ...ready, lastTry: { build: "older", msAgo: 1000 } }), true);
});

test("GET /api/version returns the build id, uncached", async () => {
  const server = createApp(openDb(":memory:"), { build: "abc" }).listen(0);
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/api/version`);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.deepEqual(await res.json(), { build: "abc" });
  } finally {
    server.close();
  }
});
