import { useEffect, useState } from "react";
import { cloudApi, type SessionContext, type CloudBinding, type CloudSnapshot, type CloudWorkspace, type LocalWorkspace } from "./cloudApi";

export const emptyCloudState: CloudSnapshot = {
  context: null, revision: 0, login_pending: false, login_generation: null, login_completed_generation: null, login_error: null,
  account: null, bindings: [], workspaces: [], online: false, error: null,
};

export function workspacePathKey(path: string) {
  const value = workspaceDisplayPath(path).replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[a-z]:\//i.test(value) || value.startsWith("//") ? value.toLowerCase() : value;
}

export function workspaceBinding(w: LocalWorkspace, s: CloudSnapshot) {
  return s.bindings.find(b => b.id === w.remote_id && b.subject === s.account?.subject
    && workspacePathKey(b.root) === workspacePathKey(w.root));
}

export function linkedWorkspace(s: CloudSnapshot, remoteId: string) {
  return s.workspaces.find(w => w.remote_id === remoteId && w.subject === s.account?.subject
    && workspaceBinding(w, s));
}

// Both cloud entry points use the local workspace catalog. Directory selection
// registers once, then connecting reuses the existing association if present.
export function workspaceDestination(parent: string, name: string) {
  return parent.replace(/[\\/]+$/, "") + (parent.includes("\\") ? "\\" : "/") + name.trim();
}

export async function connectCloudFolder(item: CloudWorkspace, root: string, current: () => boolean,
  options: { context: SessionContext | null; create?: boolean; name?: string; replace?: LocalWorkspace }) {
  const accountApi = cloudApi.forSession(options.context);
  const name = options.name ?? item.name;
  const destination = options.create ? workspaceDestination(root, name) : root;
  const added = await cloudApi.addWorkspace(root, name, options.create ?? false, false);
  const workspace = added.workspaces.find(w => workspacePathKey(w.root) === workspacePathKey(destination));
  if (!workspace) throw "本地工作区已保存，请从工作区列表核对后重试";
  if (!current()) return null;
  if (!added.online) await cloudApi.online(true);
  if (!current()) return null;
  const replacing = options.replace && workspacePathKey(options.replace.root) !== workspacePathKey(workspace.root);
  // Change only the association. Never move/delete either local folder or reuse
  // the old baseline for a newly selected directory.
  if (replacing) await accountApi.binding(item.id, "detach");
  if (!current()) return null;
  let snapshot: CloudSnapshot;
  try { snapshot = await accountApi.connectWorkspace(workspace.id, item.id); }
  catch (error) {
    if (replacing) throw `原目录已停止同步，新位置的连接未完成，请在列表核对后重试。两处本地文件和云端内容均保留。${String(error)}`;
    throw error;
  }
  return { workspace, snapshot };
}

export function bindingStatus(b: CloudBinding, en: boolean) {
  const text = (zh: string, english: string) => en ? english : zh;
  if (b.paused) return text("已连接云端 · 同步已暂停", "Connected · sync paused");
  if (b.error) return text("已连接云端 · 本次同步中断", "Connected · sync interrupted");
  const conflicts = Object.keys(b.conflicts).length;
  if (conflicts) return text(`${conflicts} 个文件冲突待处理`, `${conflicts} file conflicts`);
  const issues = Object.keys(b.issues ?? {}).length;
  if (issues) return text(`同步检查完成 · ${issues} 项未同步`, `Sync checked · ${issues} items not synced`);
  return b.last_sync ? text("同步检查完成", "Sync check complete")
    : text("已连接云端 · 等待首次同步", "Connected · waiting for first sync");
}

export function useCloudState() {
  const [snapshot, setSnapshot] = useState(emptyCloudState);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true, generation = 0, revision: number | undefined;
    const refresh = async () => {
      const current = ++generation;
      try {
        const value = await cloudApi.snapshot();
        if (active && generation === current) { setSnapshot(value); setError(null); if (revision !== undefined && revision !== value.revision) window.dispatchEvent(new Event("serein-cloud-session-updated")); revision = value.revision; }
      } catch (e) {
        if (active && generation === current) setError(String(e));
      }
    };
    void refresh();
    window.addEventListener("serein-cloud-changed", refresh);
    const timer = window.setInterval(refresh, 3000);
    return () => { active = false; clearInterval(timer); window.removeEventListener("serein-cloud-changed", refresh); };
  }, []);
  return { snapshot, setSnapshot, error };
}

export function workspaceStatus(w: LocalWorkspace, s: CloudSnapshot, en: boolean) {
  const text = (zh: string, english: string) => en ? english : zh;
  if (!w.sync_enabled) return text("仅本地", "Local only");
  if (!s.online) return text("离线 · 等待上线", "Offline · waiting");
  if (!s.account) return text("等待登录", "Sign in to sync");
  if (w.subject && w.subject !== s.account.subject) return text("关联其他账号", "Linked to another account");
  if (w.error) return text("连接需要处理", "Connection needs attention");
  const b = workspaceBinding(w, s);
  if (!b) return w.creation_pending ? text("创建结果待核对", "Creation unconfirmed") : text("等待连接云端", "Waiting to connect");
  return bindingStatus(b, en);
}

// Windows extended-length prefixes are an IO detail; preserve them on disk.
export function workspaceDisplayPath(path: string) {
  if (path.startsWith("\\\\?\\UNC\\")) return "\\\\" + path.slice(8);
  return path.startsWith("\\\\?\\") ? path.slice(4) : path;
}
