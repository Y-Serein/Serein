import { useEffect, useRef, useState, type ReactNode } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { ChevronDown, Cloud, CloudOff, FolderOpen, Plus, RefreshCw, Settings2, MoreHorizontal, X } from "lucide-react";
import { Button, IconButton, menuKeyboard } from "../../shared/ui";
import { AccountDialog, CloudFolders, CloudLogoutNotice, Login } from "./CloudSettings";
import { cloudApi, type CloudWorkspace, type LocalWorkspace } from "./cloudApi";
import { useCloudState, workspaceStatus, workspaceDisplayPath, workspacePathKey, workspaceBinding, linkedWorkspace, connectCloudFolder, bindingStatus, workspaceDestination } from "./workspaceState";
import "./workspaces.css";
import {openTeamTasks} from "../tasks/TaskHub";

const announce = () => window.dispatchEvent(new Event("serein-cloud-changed"));
export const openWorkspaces = () => window.dispatchEvent(new Event("serein-open-workspaces"));

export function WorkspaceButton({ root, english, renderRoot, onOpen }: {
  root: string | null; english: boolean; renderRoot: (name?: string) => ReactNode;
  onOpen: (root: string) => Promise<boolean>;
}) {
  const { snapshot } = useCloudState();
  const [openError, setOpenError] = useState<string | null>(null);
  const switcher = useRef<HTMLDetailsElement>(null);
  const switching = useRef(false);
  useEffect(() => {
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && switcher.current?.contains(event.target)) return;
      switcher.current?.removeAttribute("open");
    };
    const dismissMenu = (event: Event) => { if ((event as CustomEvent).detail !== "workspace") switcher.current?.removeAttribute("open"); };
    window.addEventListener("serein-menu-open", dismissMenu);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("serein-menu-open", dismissMenu);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, []);
  const workspace = snapshot.workspaces.find(w => workspacePathKey(w.root) === workspacePathKey(root ?? ""));
  const name = workspace?.name ?? root?.split(/[\\/]/).filter(Boolean).pop();
  const status = workspace ? workspaceStatus(workspace, snapshot, english) : "";
  const title = [root ? workspaceDisplayPath(root) : "", status].filter(Boolean).join(" · ");
  return <div className="workspace-root workspace-heading">
    {renderRoot(name)}
      <details className="workspace-switcher" ref={switcher} onToggle={event => {
        if (!event.currentTarget.open) return;
        window.dispatchEvent(new CustomEvent("serein-menu-open", { detail: "workspace" }));
        const panel = event.currentTarget.querySelector<HTMLDivElement>(".workspace-switcher-menu");
        const rail = event.currentTarget.closest(".left-rail")?.getBoundingClientRect();
        const rect = event.currentTarget.getBoundingClientRect();
        if (panel) {
          panel.style.left = `${Math.max(8, Math.min(rail?.left ?? rect.left, window.innerWidth - 251))}px`;
          panel.style.top = `${Math.max(8, Math.min(rect.bottom + 5, window.innerHeight - panel.offsetHeight - 8))}px`;
        }
      }} onKeyDown={event => {
        if (event.key === "Escape") { event.stopPropagation(); event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); }
      }}>
        <summary className="workspace-picker workspace-sync-badge" aria-label={english ? "Switch workspace" : "切换工作区"} title={title || (english ? "Switch workspace" : "切换工作区")}>
          {workspace?.sync_enabled && <Cloud size={12} aria-hidden="true" />}
          <span>{workspace ? workspace.sync_enabled ? (english ? "Cloud" : "云端") : (english ? "Local" : "本地")
            : root ? (english ? "Pending" : "待确认") : (english ? "Add" : "添加")}</span>
          <ChevronDown size={12} aria-hidden="true" />
        </summary>
        <div className="workspace-switcher-menu" role="menu" onKeyDown={event => menuKeyboard(event, () => {
          switcher.current?.removeAttribute('open'); switcher.current?.querySelector('summary')?.focus();
        })}>
          {snapshot.workspaces.map(w => <button type="button" role="menuitem" key={w.id} title={workspaceDisplayPath(w.root)}
            onClick={async event => {
              if (switching.current) return;
              switching.current = true;
              const menu = event.currentTarget.closest("details");
              setOpenError(null);
              try { if (await onOpen(w.root) && menu) menu.open = false; }
              catch (error) { setOpenError(String(error)); }
              finally { switching.current = false; }
            }}><FolderOpen size={14} /><span>{w.name}</span>{workspacePathKey(w.root) === workspacePathKey(root ?? "") && <span aria-label={english ? "Current" : "当前"}>✓</span>}</button>)}
          {openError && <p className="cloud-error" role="alert">{openError}</p>}
          <button type="button" role="menuitem" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); openWorkspaces(); }}>{english ? "Manage workspaces…" : "管理工作区…"}</button>
        </div>
      </details>

  </div>;
}

type Props = {
  root: string | null; english: boolean;
  onOpen: (root: string) => Promise<boolean>;
  onCloseWorkspace: () => Promise<boolean>;
};

export function WorkspaceHub({ root, english, onOpen, onCloseWorkspace }: Props) {
  const { snapshot, error: readError } = useCloudState();
  const accountApi = cloudApi.forSession(snapshot.context);
  const [visible, setVisible] = useState(false);
  const [login, setLogin] = useState(false);
  const [details, setDetails] = useState<string | null>(null);
  const [task, setTask] = useState<"new" | "existing" | "remote" | "download" | null>(null);
  const [remoteTarget, setRemoteTarget] = useState<CloudWorkspace | null>(null);
  const [useExisting, setUseExisting] = useState(false);
  const form = task === "download" ? (useExisting ? "existing" : "new") : task === "new" || task === "existing" ? task : null;
  const previousLocation = remoteTarget && linkedWorkspace(snapshot, remoteTarget.id);
  const [name, setName] = useState("");
  const [location, setLocation] = useState("");
  const [syncEnabled, setSyncEnabled] = useState(true);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [note, setNote] = useState<string | null>(null);
  const [remote, setRemote] = useState<CloudWorkspace[] | null>(null);
  const [remoteFor, setRemoteFor] = useState<string | null>(null);
  const showRemote = task === "remote";
  const [remove, setRemove] = useState<LocalWorkspace | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const pending = useRef(new Map<string, symbol>());
  const returnTask = useRef<string | null>(null);
  const alive = useRef(true);
  const formGeneration = useRef(0);
  const currentSubject = useRef(snapshot.account?.subject);
  currentSubject.current = snapshot.account?.subject;
  useEffect(() => {
    setRemote(null);
    pending.current.delete("remote");
    setBusy(v => ({ ...v, remote: false }));
  }, [snapshot.account?.subject]);
  const clearTask = () => {
    formGeneration.current++;
    for (const key of ["remote", "location"]) pending.current.delete(key);
    setBusy(v => ({ ...v, remote: false, location: false }));
    setTask(null);
  };
  const close = () => { clearTask(); setVisible(false); };
  useEffect(() => {
    if (!visible || task || !returnTask.current) return;
    const target = returnTask.current;
    const frame = requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-workspace-task="${target}"]`)?.focus());
    return () => cancelAnimationFrame(frame);
  }, [visible, task]);
  const text = (zh: string, en: string) => english ? en : zh;
  useEffect(() => {
    alive.current = true;
    const show = () => { formGeneration.current++; setVisible(true); setTask(null); setLogin(false); setDetails(null); setNote(null); };
    window.addEventListener("serein-open-workspaces", show);
    return () => { alive.current = false; window.removeEventListener("serein-open-workspaces", show); };
  }, []);

  const perform = async (key: string, task: () => Promise<void>) => {
    if (pending.current.has(key)) return;
    const token = Symbol(key);
    const generation = formGeneration.current;
    pending.current.set(key, token);
    setBusy(v => ({ ...v, [key]: true }));
    setErrors(v => ({ ...v, [key]: "" }));
    try { await task(); }
    catch (e) {
      const current = generation === formGeneration.current || !["remote", "location", "create"].includes(key);
      if (alive.current && current) setErrors(v => ({ ...v, [key]: String(e) }));
    }
    finally {
      if (pending.current.get(key) === token) {
        pending.current.delete(key);
        if (alive.current) setBusy(v => ({ ...v, [key]: false }));
      }
      if (alive.current) announce();
    }
  };

  const sync = async (id: string | null = null) => {
    const result = await accountApi.sync(id);
    announce();
    const workspace = result.workspaces.find(w => w.id === id);
    const binding = workspace && workspaceBinding(workspace, result);
    if (alive.current) setNote(binding ? `${workspace.name} · ${bindingStatus(binding, english)}`
      : text("同步检查已结束，可查看各工作区的结果。", "Sync check ended. See each workspace for its result."));
  };
  const setMode = (online: boolean) => void perform("mode", async () => {
    if (!online) setErrors(v => ({ ...v, "auto-sync": "" }));
    await cloudApi.online(online);
    if (online && snapshot.account) void perform("auto-sync", () => sync());
  });
  const showForm = (kind: "new" | "existing") => {
    formGeneration.current++;
    returnTask.current = kind;
    setErrors(v => ({ ...v, create: "", location: "" }));
    setTask(kind); setName(""); setLocation(""); setSyncEnabled(true); setNote(null);
  };
  const chooseLocation = () => void perform("location", async () => {
    const generation = formGeneration.current;
    const value = await open({ directory: true, multiple: false,
      title: text(form === "new" ? "选择工作区的上级文件夹" : "选择本地工作区文件夹",
        form === "new" ? "Choose a parent folder" : "Choose a workspace folder") });
    if (typeof value === "string" && generation === formGeneration.current) {
      setLocation(value);
      if (!name && form === "existing") setName(value.split(/[\\/]/).filter(Boolean).pop() ?? "");
    }
  });
  const createWorkspace = () => void perform("create", async () => {
    const generation = formGeneration.current;
    const result = await cloudApi.addWorkspace(location, name, form === "new", syncEnabled);
    if (generation !== formGeneration.current) {
      setNote(text("工作区已保存在本地，可从列表打开。", "Workspace saved locally. Open it from the list."));
      return;
    }
    const workspace = form === "new"
      ? result.workspaces.find(w => w.name === name.trim() && !snapshot.workspaces.some(old => old.id === w.id))
      : result.workspaces.find(w => workspacePathKey(w.root) === workspacePathKey(location));
    if (!workspace) throw text("工作区已保存，请从列表打开", "Workspace saved. Open it from the list.");
    setTask(null);
    setNote(text("工作区已保存在本地。", "Workspace saved locally."));
    await perform(`open:${workspace.id}`, async () => {
      try {
        const opened = await onOpen(workspace.root);
        if (opened && generation === formGeneration.current) close();
      } catch (e) {
        throw text("工作区已保存，但打开失败：", "Workspace saved, but could not open: ") + String(e);
      }
    });
    if (syncEnabled && result.online && result.account && !workspace.remote_id) {
      void perform(workspace.id, async () => { await accountApi.connectWorkspace(workspace.id); await sync(workspace.id); });
    }
  });
  const fetchRemote = () => void perform("remote", async () => {
    const subject = currentSubject.current;
    const generation = formGeneration.current;
    const value = await accountApi.workspaces();
    if (currentSubject.current === subject && generation === formGeneration.current) setRemote(value.workspaces);
  });
  const browseRemote = (id: string | null = null) => {
    formGeneration.current++;
    returnTask.current = "remote";
    setRemoteFor(id); setTask("remote"); setRemove(null);
    setErrors(v => ({ ...v, remote: "" }));
  };
  useEffect(() => {
    if (visible && task === "remote" && snapshot.account) fetchRemote();
  }, [visible, task, snapshot.account?.subject]);
  const attachRemote = (item: CloudWorkspace) => void perform(`remote:${item.id}`, async () => {
    if (!snapshot.account) { setLogin(true); return; }
    const subject = snapshot.account.subject;
    const generation = formGeneration.current;
    const existing = linkedWorkspace(snapshot, item.id);
    if (existing && !remoteFor && task !== "download") {
      if (await onOpen(existing.root) && generation === formGeneration.current) close();
      return;
    }
    const selectedWorkspace = snapshot.workspaces.find(w => w.id === remoteFor);
    const selected = task === "download" ? location : selectedWorkspace?.root;
    if (!selected) throw text("请选择本地位置", "Choose a local location");
    if (typeof selected !== "string" || generation !== formGeneration.current) return;
    const current = () => alive.current && generation === formGeneration.current && currentSubject.current === subject;
    const connected = await connectCloudFolder(item, selected, current, {
      context:snapshot.context,
      create: task === "download" && !useExisting,
      name: task === "download" ? name : selectedWorkspace?.name,
      replace: existing,
    });
    announce();
    if (!connected) {
      setNote(text("本地位置已保存，请从工作区列表核对连接状态。", "Local location saved. Check its connection in the workspace list."));
      return;
    }
    if (!current()) {
      setNote(text("云端连接已保存，可从工作区列表打开。", "Cloud link saved. Open it from the workspace list."));
      return;
    }
    const { workspace } = connected;
    clearTask();
    setNote(text("已连接云端，正在同步；本地文件可继续使用。", "Connected and syncing. Local files remain available."));
    void perform(workspace.id, () => sync(workspace.id));
    await perform(`open:${workspace.id}`, async () => {
      // Keep the manager visible so the user can see the sync result.
      await onOpen(workspace.root);
    });
  });

  const chooseRemoteLocation = (item: CloudWorkspace) => {
    const previous = linkedWorkspace(snapshot, item.id);
    const selected = snapshot.workspaces.find(w => w.id === remoteFor);
    formGeneration.current++;
    setRemoteTarget(item); setUseExisting(!!selected); setName(selected?.name ?? item.name); setNote(null);
    const path = previous ? workspaceDisplayPath(previous.root) : "";
    const last = path.split(/[\\/]/).filter(Boolean).pop();
    setLocation(selected ? workspaceDisplayPath(selected.root) : last === item.name ? path.replace(/[\\/][^\\/]+[\\/]?$/, "") : path);
    setErrors(v => ({ ...v, [`remote:${item.id}`]: "", location: "" }));
    setTask("download");
  };

  if (!visible) return null;
  if (login) return <Login english={english} close={() => setLogin(false)} success={() => { announce(); setLogin(false); }} />;
  if (details) return <CloudFolders snapshot={snapshot} update={announce} english={english}
    workspaceId={details} close={() => { setDetails(null); announce(); }} />;

  const taskTitle = task === "download" ? `${previousLocation ? text("更换本地位置", "Change local location") : text("加载到本地", "Load locally")} · ${remoteTarget?.name}` : form === "new" ? text("新建工作区", "New workspace")
    : form === "existing" ? text("打开工作区", "Open workspace")
    : showRemote ? text("从云端加载", "Load from cloud") : text("工作区", "Workspaces");
  return <AccountDialog key={task ?? "hub"} title={taskTitle} close={task ? clearTask : close}>
    <div className="cloud-dialog-content workspace-hub">
      {!task && <>
      <div className="workspace-mode-row">
        <div><strong>{text("云服务连接", "Cloud connection")}</strong></div>
        <div className="workspace-modes" role="group" aria-label={text("云服务连接", "Cloud connection")}>
          <button type="button" aria-pressed={!snapshot.online} onClick={() => setMode(false)} disabled={busy.mode}>
            <CloudOff size={14} />{text("暂停", "Pause")}</button>
          <button type="button" aria-pressed={snapshot.online} onClick={() => setMode(true)} disabled={busy.mode}>
            <Cloud size={14} />{text("连接", "Connect")}</button>
        </div>
      </div>
      {(errors.mode || errors["auto-sync"]) && <p className="cloud-error" role="alert">{errors.mode || errors["auto-sync"]}</p>}
      {errors["auto-sync"] && <Button variant="ghost" disabled={busy["auto-sync"]} onClick={() => void perform("auto-sync", () => sync())}>{text("重试同步", "Retry sync")}</Button>}
      <div className="workspace-account">
        <span>{snapshot.account?.email ?? text("未登录", "Signed out")}
          {snapshot.reauthentication_required && <small className="workspace-auth-state">{text("需要重新登录", "Sign in again")}</small>}</span>
        {snapshot.reauthentication_required && <Button onClick={() => setLogin(true)}>{text("重新登录", "Sign in again")}</Button>}
        <Button variant="ghost" onClick={() => {
          if (snapshot.account) void perform("account", async () => { await accountApi.logout(); });
          else setLogin(true);
        }} disabled={busy.account}>{snapshot.account ? text("退出登录", "Sign out") : text("登录", "Sign in")}</Button>
      </div>
      {!snapshot.account && <CloudLogoutNotice status={snapshot.logout_revocation} english={english} />}
      {(readError || errors.account || snapshot.error) && <div className="workspace-account-error">
        <details><summary>{readError ? text("账号信息读取失败", "Could not read account")
          : snapshot.reauthentication_required ? text("登录需要恢复", "Sign-in needs attention") : text("账号连接异常", "Account connection issue")}</summary>
          <p className="cloud-error" role="alert">{readError || errors.account || snapshot.error}</p></details>
        {readError && <Button variant="ghost" onClick={announce}>{text("重试", "Retry")}</Button>}
        {!snapshot.reauthentication_required && snapshot.error && <Button variant="ghost" onClick={() => setLogin(true)}>{text("重新登录", "Sign in again")}</Button>}
      </div>}
      <div className="workspace-create-actions">
        <Button variant="ghost" onClick={() => { close(); requestAnimationFrame(openTeamTasks); }}>{text("团队任务与通知", "Team tasks and notifications")}</Button>
        <Button data-workspace-task="new" variant="primary" onClick={() => showForm("new")}><Plus size={15} />{text("新建工作区", "New workspace")}</Button>
        <Button data-workspace-task="existing" onClick={() => showForm("existing")}><FolderOpen size={15} />{text("打开已有文件夹", "Open folder")}</Button>
        <Button data-workspace-task="remote" variant="ghost" onClick={() => browseRemote()}><Cloud size={15} />{text("从云端加载", "Load from cloud")}</Button>
      </div>
      <div className="workspace-section-title"><h3>{text("本机工作区", "On this device")}</h3><span>{snapshot.workspaces.length}</span></div>
      <div className="workspace-list">
        {snapshot.workspaces.length === 0 && <p className="cloud-help">{text("新建或选择一个本地文件夹，即可开始写作。", "Create or choose a local folder to begin writing.")}</p>}
        {snapshot.workspaces.map(w => {
          const current = workspacePathKey(w.root) === workspacePathKey(root ?? "");
          const binding = workspaceBinding(w, snapshot);
          return <article className="workspace-hub-item" key={w.id} data-current={current}>
            <div className="workspace-hub-item-main"><FolderOpen size={18} /><div><strong>{w.name}{current && <small>{text("当前", "Current")}</small>}</strong>
              <span className="cloud-path" title={workspaceDisplayPath(w.root)}>{workspaceDisplayPath(w.root)}</span>
              {w.sync_enabled && <span className="workspace-state" role="status">{busy[w.id] ? text("正在同步…", "Syncing…") : workspaceStatus(w, snapshot, english)}{binding?.last_sync ? ` · ${new Date(binding.last_sync * 1000).toLocaleTimeString()}` : ""}</span>}</div>
              <Button variant="ghost" onClick={() => void perform(`open:${w.id}`, async () => { if (await onOpen(w.root)) close(); })} disabled={busy[`open:${w.id}`]}>{text("打开", "Open")}</Button></div>
            <div className="workspace-hub-item-actions">
              <label>{text("同步", "Sync")}<select aria-label={`${w.name} ${text("同步方式", "sync preference")}`} value={w.sync_enabled ? "sync" : "local"}
                onChange={e => { const action = e.target.value as "sync" | "local"; void perform(`setting:${w.id}`, async () => {
                  await cloudApi.workspaceSetting(w.id, action);
                  if (action === "sync" && snapshot.online && snapshot.account) void perform(w.id, async () => {
                    if (!binding) await accountApi.connectWorkspace(w.id); await sync(w.id);
                  });
                }); }} disabled={busy[`setting:${w.id}`]}>
                <option value="sync">{text("云同步", "Cloud sync")}</option><option value="local">{text("仅本地", "Local only")}</option></select></label>
              {w.sync_enabled && w.subject && w.subject !== snapshot.account?.subject && snapshot.account && <Button variant="ghost" onClick={() => setLogin(true)}>{text("切换账号", "Switch account")}</Button>}
              {w.sync_enabled && <Button variant="ghost" onClick={() => void perform(w.id, async () => {
                if (!snapshot.account) { setLogin(true); return; }
                if (!snapshot.online) await cloudApi.online(true);
                if (!binding) await accountApi.connectWorkspace(w.id); await sync(w.id);
              })} disabled={busy[w.id]}>{busy[w.id] ? text("正在处理…", "Working…")
                : !snapshot.account ? text("登录后同步", "Sign in to sync")
                : !snapshot.online ? text("上线并同步", "Go online and sync")
                : binding ? text("立即同步", "Sync now") : text("连接云端", "Connect")}</Button>}
              {w.sync_enabled && !binding && <Button variant="ghost" onClick={() => browseRemote(w.id)}>{text("选择云端", "Choose cloud")}</Button>}
              {binding && <Button variant="ghost" onClick={() => setDetails(binding.id)}><Settings2 size={14} />{text("同步与共享", "Sync and sharing")}{Object.keys(binding.issues ?? {}).length + Object.keys(binding.conflicts).length > 0 ? ` (${Object.keys(binding.issues ?? {}).length + Object.keys(binding.conflicts).length})` : ""}</Button>}
              <details className="workspace-more" onKeyDown={event => {
                if (event.key === "Escape") { event.stopPropagation(); event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); }
              }}><summary aria-label={`${w.name} ${text("更多操作", "more actions")}`} title={text("更多操作", "More actions")}><MoreHorizontal size={16} /></summary>
                <div><Button variant="ghost" onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); setRemove(w); }}>{text("移出列表", "Remove from list")}</Button></div>
              </details>
            </div>
            {(errors[w.id] || errors[`open:${w.id}`] || errors[`setting:${w.id}`] || w.error || binding?.error) && <p className="cloud-error" role="alert">{errors[w.id] || errors[`open:${w.id}`] || errors[`setting:${w.id}`] || w.error || binding?.error}</p>}
          </article>;
        })}
      </div>
      {remove && <section className="workspace-form"><h3>{text("移出列表", "Remove from list")} · {remove.name}</h3>
        <p className="cloud-help">{text("仅移除此设备的工作区记录并停止该目录同步。本地文件、云端文件和共享权限均保留，可再次添加。", "Remove this device's workspace entry and stop syncing its folder. Local files, cloud files and sharing permissions remain. You can add it again.")}</p>
        <div className="cloud-actions"><Button onClick={() => setRemove(null)}>{text("取消", "Cancel")}</Button>
          <Button onClick={() => void perform("remove", async () => {
            if (workspacePathKey(remove.root) === workspacePathKey(root ?? "") && !await onCloseWorkspace()) return;
            await cloudApi.workspaceSetting(remove.id, "remove"); setRemove(null);
          })} disabled={busy.remove}>{text("确认移出", "Remove")}</Button></div>
        {errors.remove && <p className="cloud-error" role="alert">{errors.remove}</p>}</section>}
      {note && <p className="cloud-help" role="status">{note}</p>}
      </>}
      {form && <form className="workspace-form" onSubmit={event => { event.preventDefault(); if (task === "download" && remoteTarget) void attachRemote(remoteTarget); else createWorkspace(); }}>

        {task === "download" && <>
          {previousLocation && <p className="cloud-help">{text("原位置", "Previous location")}：{workspaceDisplayPath(previousLocation.root)}<br />{text("更换后，原目录停止同步，文件保留原位；云端文件将加载到新位置。", "The previous folder stops syncing and keeps its files. Cloud files load into the new location.")}</p>}
          <fieldset className="workspace-sync-choice"><legend>{text("本地位置", "Local location")}</legend>
            <label><input type="radio" name="cloud-location" checked={!useExisting} onChange={() => { setUseExisting(false); setLocation(""); }} />{text("新建独立文件夹", "Create a separate folder")}</label>
            <label><input type="radio" name="cloud-location" checked={useExisting} onChange={() => { setUseExisting(true); setLocation(""); }} />{text("使用现有文件夹", "Use an existing folder")}</label>
          </fieldset>
        </>}
        <label className="cloud-field">{task === "download" && !useExisting ? text("本地文件夹名称", "Local folder name") : text("名称", "Name")}<input value={name} required onChange={e => setName(e.target.value)} autoFocus /></label>
        <label className="cloud-field">{form === "new" ? text("上级文件夹", "Parent folder") : text("本地文件夹", "Local folder")}
          <div className="workspace-location"><input value={location} required onChange={e => setLocation(e.target.value)} placeholder={text("选择或输入本地路径", "Choose or enter a local path")} />
            <Button onClick={chooseLocation} disabled={busy.location}>{text("浏览…", "Browse…")}</Button></div></label>
        {form === "new" && location && name && <p className="cloud-path">{task === "download" && <strong>{text("本地工作区", "Local workspace")} · </strong>}{workspaceDestination(location, name)}</p>}
        {task !== "download" && <fieldset className="workspace-sync-choice"><legend>{text("同步方式", "Sync preference")}</legend>
          <label><input type="radio" name="workspace-sync" checked={syncEnabled} onChange={() => setSyncEnabled(true)} />{text("云同步", "Cloud sync")}</label>
          <label><input type="radio" name="workspace-sync" checked={!syncEnabled} onChange={() => setSyncEnabled(false)} />{text("仅本地", "Local only")}</label></fieldset>}
        <p className="cloud-help">{task === "download" ? text(useExisting ? "所选文件夹就是工作区目录，其中已有文件会参与双向同步；不同内容保留为冲突。" : "仅新建的独立文件夹参与同步，上级文件夹里的其他项目不会加入。加载时将使用在线模式。", useExisting ? "The selected folder is the workspace; existing files participate in sync and differing content remains a conflict." : "Only the new folder syncs. Other projects in its parent stay separate. Loading uses online mode.") : !syncEnabled ? text("文件仅保存在所选目录，之后可随时开启同步。", "Files stay in this folder. You can enable sync later.")
          : !snapshot.online ? text("当前为离线模式：先创建本地工作区，切换在线后连接云端。", "Offline: create locally now, connect after switching online.")
          : !snapshot.account ? text("先创建本地工作区，登录后可连接云端。", "Create locally now; sign in later to connect.")
          : text("所选目录内的文件与附件将双向同步；内容冲突保留给你选择。", "Files and attachments in this folder sync both ways. You choose how to resolve conflicts.")}</p>
        {errors.location && <p className="cloud-error" role="alert">{errors.location}</p>}
        {errors.create && task !== "download" && <p className="cloud-error" role="alert">{errors.create}</p>}
        {task === "download" && remoteTarget && errors[`remote:${remoteTarget.id}`] && <p className="cloud-error" role="alert">{errors[`remote:${remoteTarget.id}`]}</p>}
        <div className="cloud-actions"><Button onClick={clearTask}>{text("取消", "Cancel")}</Button>
          <button className="ui-button ui-button-primary" type="submit" disabled={task === "download" ? busy[`remote:${remoteTarget?.id}`] : busy.create}>{task === "download" ? busy[`remote:${remoteTarget?.id}`] ? text("正在连接…", "Connecting…") : previousLocation ? text("更换并加载", "Change and load") : text("加载并打开", "Load and open") : busy.create ? text("正在保存…", "Saving…") : form === "new" ? text("创建并打开", "Create and open") : text("打开工作区", "Open workspace")}</button></div>
      </form>}
      {showRemote && <section className="workspace-form" aria-label={text("云端工作区", "Cloud workspaces")}>
        <div className="cloud-line"><h3>{text("云端工作区", "Cloud workspaces")}</h3>
          <IconButton icon={<RefreshCw size={15} />} label={text("刷新云端列表", "Refresh cloud list")} onClick={fetchRemote} disabled={busy.remote} />
</div>
        {!snapshot.account && <><p className="cloud-help">{text("登录后可读取云端列表，本地工作区可继续使用。", "Sign in to read the cloud list. Local workspaces remain available.")}</p><Button onClick={() => setLogin(true)}>{text("登录", "Sign in")}</Button></>}
        {!snapshot.online && <p className="cloud-help">{text("可以查看云端列表；切换在线后执行文件关联与同步。", "You can view this list. Switch online to link and sync files.")}</p>}
        {remote?.some(item => !linkedWorkspace(snapshot, item.id)) && <p className="cloud-help">{text("默认在所选上级位置新建独立文件夹，也可选择使用现有文件夹。", "Create a separate folder under the chosen parent, or use an existing folder.")}</p>}
        {busy.remote && <p role="status">{text("正在读取…", "Loading…")}</p>}
        {errors.remote && <p className="cloud-error" role="alert">{errors.remote}</p>}
        {remote?.length === 0 && <p className="cloud-help">{text("账号下还没有云端工作区。", "No cloud workspaces for this account.")}</p>}
        {remote?.map(item => {
          const linked = linkedWorkspace(snapshot, item.id);
          const reuse = linked && (!remoteFor || remoteFor === linked.id);
          return <div className="workspace-remote-row" key={item.id}>
            <span><strong>{item.name}</strong><small>{item.owner ? text("我的工作区", "Owned by you") : text("共享给我", "Shared with you")}</small>
              {linked && <small className="cloud-path">{text("已连接本机", "Connected on this device")} · {workspaceDisplayPath(linked.root)}</small>}
            </span>
            {reuse ? <Button onClick={() => void perform(`remote:${item.id}`, async () => {
              if (await onOpen(linked.root)) close();
            })} disabled={busy[`remote:${item.id}`]}>{text("打开本地工作区", "Open local workspace")}</Button>
              : <Button onClick={() => { if (remoteFor && !linked) void attachRemote(item); else chooseRemoteLocation(item); }} disabled={busy[`remote:${item.id}`]}>
                {busy[`remote:${item.id}`] ? text("正在连接…", "Connecting…")
                  : remoteFor ? text("连接此工作区", "Connect workspace")
                  : text("加载到本地", "Load locally")}
              </Button>}
            {reuse && <Button variant="ghost" onClick={() => chooseRemoteLocation(item)}>{text("更换本地位置", "Change local location")}</Button>}
            {errors[`remote:${item.id}`] && <p className="cloud-error" role="alert">{errors[`remote:${item.id}`]}</p>}
          </div>;
        })}
        <div className="cloud-actions"><Button onClick={clearTask}>{text("返回工作区", "Back to workspaces")}</Button></div>
      </section>}
    </div>
    {!task && <footer className="cloud-dialog-footer">
      <Button onClick={close}>{text("完成", "Done")}</Button></footer>}
  </AccountDialog>;
}
