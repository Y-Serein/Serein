import test from "node:test";
import assert from "node:assert/strict";
import {
  applyTextFileRewriteTransaction,
  FileRewriteTransactionError,
} from "../.test-dist/vault/rewriteTransaction.js";

function operation(path, before, after) {
  return {
    path,
    before,
    after,
    expectedModifiedAtMs: 1,
    expectedSize: before.length,
    replacementCount: 1,
  };
}

test("rolls applied rewrites back in reverse order after a later failure", async () => {
  const contents = new Map([["a.md", "a0"], ["b.md", "b0"], ["c.md", "c0"]]);
  const calls = [];
  let revision = 10;
  const writer = async (path, content) => {
    calls.push(`${path}:${content}`);
    if (path === "c.md" && content === "c1") throw new Error("injected write failure");
    contents.set(path, content);
    revision += 1;
    return { path, content, modifiedAtMs: revision, size: content.length };
  };

  await assert.rejects(
    applyTextFileRewriteTransaction([
      operation("a.md", "a0", "a1"),
      operation("b.md", "b0", "b1"),
      operation("c.md", "c0", "c1"),
    ], writer),
    (error) => {
      assert.ok(error instanceof FileRewriteTransactionError);
      assert.deepEqual(error.appliedPaths, ["a.md", "b.md"]);
      assert.deepEqual(error.rollbackFailures, []);
      return true;
    },
  );

  assert.deepEqual(calls, ["a.md:a1", "b.md:b1", "c.md:c1", "b.md:b0", "a.md:a0"]);
  assert.deepEqual(Object.fromEntries(contents), { "a.md": "a0", "b.md": "b0", "c.md": "c0" });
});

test("reports rollback failures instead of claiming a complete rollback", async () => {
  const writer = async (path, content) => {
    if (path === "b.md" && content === "b1") throw new Error("apply failed");
    if (path === "a.md" && content === "a0") throw new Error("rollback failed");
    return { path, content, modifiedAtMs: 2, size: content.length };
  };

  await assert.rejects(
    applyTextFileRewriteTransaction([
      operation("a.md", "a0", "a1"),
      operation("b.md", "b0", "b1"),
    ], writer),
    (error) => {
      assert.ok(error instanceof FileRewriteTransactionError);
      assert.equal(error.rollbackFailures.length, 1);
      assert.equal(error.rollbackFailures[0].path, "a.md");
      return true;
    },
  );
});
