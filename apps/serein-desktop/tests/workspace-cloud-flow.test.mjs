import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const context = { manager: "fixture-manager", epoch: 7, subject: "owner" };
function state(api = {}) {
  const cloudApi = { ...api, forSession: api.forSession ?? (expected => { assert.deepEqual(expected, context); return api; }) };
  const module = { exports: {} };
  const source = readFileSync(new URL("../src/features/cloud/workspaceState.ts", import.meta.url), "utf8");
  vm.runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { module, exports: module.exports, require: name => name === "react" ? {} : { cloudApi } });
  return module.exports;
}
const root = "\\\\?\\E:\\Notes\\TF001";
const workspace = { id: "local-1", root, name: "TF001", remote_id: "119", subject: "owner", sync_enabled: true };
const binding = { id: "119", root: "E:\\Notes\\TF001", subject: "owner", paused: false, error: null, last_sync: 100, conflicts: {}, issues: {} };
const snapshot = () => ({ account: { subject: "owner" }, online: true, workspaces: [{ ...workspace }], bindings: [{ ...binding }] });

test("Windows canonical prefixes, UNC paths and casing identify the same local folder", () => {
  const { workspacePathKey: key } = state();
  assert.equal(key(root), key("e:/notes/TF001/"));
  assert.equal(key("\\\\?\\UNC\\server\\share\\Notes"), key("\\\\SERVER\\share\\notes"));
  assert.notEqual(key("/notes/A"), key("/notes/a"));
});

test("a cloud workspace reuses only this account's actual local association", () => {
  const { linkedWorkspace } = state();
  const s = snapshot();
  assert.equal(linkedWorkspace(s, "119")?.id, "local-1");
  s.account.subject = "someone-else";
  assert.equal(linkedWorkspace(s, "119"), undefined);
  s.account.subject = "owner";
  s.bindings[0].root = "E:\\Unrelated";
  assert.equal(linkedWorkspace(s, "119"), undefined);
});

test("loading into a Windows picker path registers once and connects the canonical workspace", async () => {
  const calls = [], s = snapshot();
  s.online = false; s.workspaces[0].sync_enabled = false;
  const api = {
    addWorkspace: async (...args) => { calls.push(["add", ...args]); return s; },
    online: async value => { calls.push(["online", value]); return s; },
    workspaceSetting: async (...args) => { calls.push(["setting", ...args]); return s; },
    connectWorkspace: async (...args) => { calls.push(["connect", ...args]); return s; },
  };
  const result = await state(api).connectCloudFolder({ id: "119", name: "TF001" }, "E:\\Notes\\TF001", () => true, { context });
  assert.equal(result.workspace.id, "local-1");
  assert.deepEqual(calls, [
    ["add", "E:\\Notes\\TF001", "TF001", false, false],
    ["online", true], ["connect", "local-1", "119"],
  ]);
});

test("canceling or changing accounts after directory registration never starts a late connection", async () => {
  let finish, active = true;
  const calls = [];
  const api = {
    addWorkspace: () => new Promise(resolve => { finish = resolve; }),
    online: async () => calls.push("online"),
    connectWorkspace: async () => calls.push("connect"),
  };
  const promise = state(api).connectCloudFolder({ id: "119", name: "TF001" }, root, () => active, { context });
  active = false;
  finish(snapshot());
  assert.equal(await promise, null);
  assert.deepEqual(calls, []);
});

test("a failed cloud connection keeps the saved local workspace available for retry", async () => {
  let saved = null;
  const api = {
    addWorkspace: async () => { saved = snapshot(); return saved; },
    connectWorkspace: async () => { throw new Error("network timeout"); },
  };
  await assert.rejects(state(api).connectCloudFolder({ id: "119", name: "TF001" }, root, () => true, { context }), /network timeout/);
  assert.equal(saved.workspaces[0].id, "local-1");
});

test("status distinguishes a saved association, interrupted transfer and per-item exceptions", () => {
  const { bindingStatus } = state();
  assert.match(bindingStatus({ ...binding, last_sync: null }, false), /已连接云端.*等待首次同步/);
  assert.match(bindingStatus({ ...binding, error: "offline" }, false), /已连接云端.*同步中断/);
  assert.match(bindingStatus({ ...binding, issues: { linked: "skipped" } }, false), /同步检查完成.*1 项未同步/);
  assert.match(bindingStatus({ ...binding, conflicts: { "a.md": "changed" } }, false), /1 个文件冲突/);
});

test("cloud loading creates TF001 below the chosen parent instead of syncing the parent", async () => {
  const calls = [], s = snapshot();
  s.workspaces[0].root = "\\\\?\\E:\\Project\\TF001";
  const api = {
    addWorkspace: async (...args) => { calls.push(["add", ...args]); return s; },
    connectWorkspace: async (...args) => { calls.push(["connect", ...args]); return s; },
  };
  const result = await state(api).connectCloudFolder({ id: "119", name: "TF001" }, "E:\\Project", () => true, { context, create: true });
  assert.equal(result.workspace.root, "\\\\?\\E:\\Project\\TF001");
  assert.deepEqual(calls, [["add", "E:\\Project", "TF001", true, false], ["connect", "local-1", "119"]]);
});

test("changing location prepares the new folder before stopping the previous association", async () => {
  const calls = [], s = snapshot();
  s.workspaces[0].root = "E:\\Project\\TF001";
  const api = {
    addWorkspace: async () => { calls.push("create folder"); return s; },
    binding: async (...args) => { calls.push(args); return s; },
    connectWorkspace: async (...args) => { calls.push(args); return s; },
  };
  await state(api).connectCloudFolder({ id: "119", name: "TF001" }, "E:\\Project", () => true,
    { context, create: true, replace: { ...workspace, root: "E:\\Project" } });
  assert.deepEqual(calls, ["create folder", ["119", "detach"], ["local-1", "119"]]);
});

test("a new-folder failure preserves the old association; a later connection failure explains partial completion", async () => {
  const calls = [], s = snapshot();
  s.workspaces[0].root = "E:\\Project\\TF001";
  let failCreate = true;
  const api = {
    addWorkspace: async () => { if (failCreate) throw "folder already exists"; return s; },
    binding: async () => { calls.push("detached"); return s; },
    connectWorkspace: async () => { throw "request timeout"; },
  };
  const options = { context, create: true, replace: { ...workspace, root: "E:\\Project" } };
  await assert.rejects(Promise.resolve().then(() => state(api).connectCloudFolder({ id: "119", name: "TF001" }, "E:\\Project", () => true, options)), reason => reason === "folder already exists");
  assert.deepEqual(calls, []);
  failCreate = false;
  await assert.rejects(Promise.resolve().then(() => state(api).connectCloudFolder({ id: "119", name: "TF001" }, "E:\\Project", () => true, options)), reason => String(reason).includes("原目录已停止同步") && String(reason).includes("均保留"));
  assert.deepEqual(calls, ["detached"]);
});


test("a delayed local registration keeps the initiating account for the remote command", async () => {
  let finish, current = context;
  const sent = [];
  const api = {
    addWorkspace: () => new Promise(resolve => { finish = resolve; }),
    forSession: expected => ({ connectWorkspace: async () => {
      assert.equal(expected, context);
      if (expected !== current) throw new Error("account changed");
      sent.push(expected.subject);
    } }),
  };
  const promise = state(api).connectCloudFolder({ id: "119", name: "TF001" }, root, () => true, { context });
  current = { manager: "fixture-manager", epoch: 8, subject: "someone-else" };
  finish(snapshot());
  await assert.rejects(promise, /account changed/);
  assert.deepEqual(sent, []);
});
