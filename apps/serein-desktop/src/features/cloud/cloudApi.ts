import { invoke } from "@tauri-apps/api/core";

export type CloudBinding = {
  id: string;
  name: string;
  root: string;
  subject: string;
  paused: boolean;
  last_sync: number | null;
  error: string | null;
  conflicts: Record<string, string>;
  issues: Record<string, string>;
};
export type LocalWorkspace = {
  id: string; name: string; root: string; sync_enabled: boolean;
  remote_id: string | null; subject: string | null; error: string | null;
  creation_pending: boolean;
};
export type SessionContext = { manager: string; epoch: number; subject: string };
export type LogoutRevocation = "pending" | "processed" | "unconfirmed" | "unavailable";
export type CloudSnapshot = {
  logout_revocation?: LogoutRevocation | null;
  context: SessionContext | null;
  revision: number;
  login_pending: boolean;
  login_generation: number | null;
  login_completed_generation: number | null;
  login_error: string | null;
  reauthentication_required?: boolean;
  online: boolean;
  workspaces: LocalWorkspace[];
  account: { subject: string; email: string } | null;
  bindings: CloudBinding[];
  error: string | null;
};
export type CloudWorkspace = {
  id: string;
  name: string;
  owner: boolean | null;
  permissions: string;
};
export type Challenge = {
  image: string;
  prompt: string;
  width: number;
  height: number;
  required: number;
  generation: number;
  expires_in: number;
};
const changed = async (command: string, args: Record<string, unknown>) => {
  try { return await invoke<CloudSnapshot>(command, args); }
  finally { window.dispatchEvent(new Event("serein-cloud-changed")); }
};
export const cloudApi = {
  online: (online: boolean) => changed("workspace_online", { online }),
  addWorkspace: (root: string, name: string, create: boolean, syncEnabled: boolean) =>
    changed("workspace_add", { root, name, create, syncEnabled }),
  workspaceSetting: (id: string, action: "local" | "sync" | "remove") =>
    changed("workspace_setting", { id, action }),
  browser: () => invoke<number>("cloud_browser_login"),
  snapshot: () => invoke<CloudSnapshot>("cloud_snapshot"),
  challenge: () => invoke<Challenge>("cloud_challenge"),
  sendCode: (email: string, points: [number, number][], generation: number) =>
    invoke<{ expires_in: number; resend_after: number }>("cloud_send_code", {
      email,
      points,
      generation,
    }),
  verify: (code: string) =>
    invoke<CloudSnapshot>("cloud_verify_code", { code }),
  cancel: (all = false) => invoke<void>("cloud_cancel_login", { all }),
  retryLogin: () => changed("cloud_retry_login", {}),
  forSession: (expected: SessionContext | null) => {
    const args = { expected };
    const call = <T>(command: string, values: Record<string, unknown> = {}) => expected
      ? invoke<T>(command, { ...values, ...args })
      : Promise.reject<T>(new Error("请先登录后再发起云操作"));
    return {
      retry: () => call<CloudSnapshot>("cloud_retry_session"),
      logout: () => call<CloudSnapshot>("cloud_logout"),
      workspaces: () => call<{ workspaces: CloudWorkspace[] }>("cloud_workspaces"),
      action: (action: string, id = "", value = "", permission = "") =>
        call<unknown>("cloud_workspace_action", { action, id, value, permission }),
      bind: (workspace: CloudWorkspace, root: string) =>
        call<CloudSnapshot>("cloud_bind", { id: workspace.id, name: workspace.name, root }),
      binding: (id: string, action: string) => call<CloudSnapshot>("cloud_binding_action", { id, action }),
      sync: (id: string | null = null) => call<CloudSnapshot>("cloud_sync", { id }),
      resolve: (id: string, path: string, choice: "local" | "remote") =>
        call<CloudSnapshot>("cloud_resolve", { id, path, choice }),
      connectWorkspace: (id: string, remoteId: string | null = null) =>
        call<CloudSnapshot>("workspace_connect", { id, remoteId }),
    };
  },
};
