import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Cloud,
  FolderOpen,
  LogOut,
  Plus,
  RefreshCw,
  Share2,
  UserRound,
  X,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import type { AppLanguage } from "../../app/i18n";
import {
  Button,
  IconButton,
  focusFirstDialogControl,
  keepDialogFocusInside,
  restoreDialogTrigger,
} from "../../shared/ui";
import {
  cloudApi,
  type Challenge,
  type CloudSnapshot,
  type CloudWorkspace,
  type LogoutRevocation,
} from "./cloudApi";
import { useCloudState, bindingStatus, workspaceDisplayPath, linkedWorkspace, connectCloudFolder } from "./workspaceState";
import "./cloud.css";

const empty: CloudSnapshot = { context: null, revision: 0, login_pending: false, login_generation: null, login_completed_generation: null, login_error: null, account: null, bindings: [], error: null, online: false, workspaces: [] };
const message = (error: unknown) =>
  typeof error === "string"
    ? error
    : error instanceof Error
      ? error.message
      : "操作未完成，请重试";

export function AccountDialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const trigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const backdrop = ref.current?.closest(".cloud-dialog-backdrop");
    const background = Array.from(backdrop?.parentElement?.children ?? [])
      .filter(
        (element): element is HTMLElement =>
          element instanceof HTMLElement && element !== backdrop,
      )
      .map((element) => ({ element, inert: element.inert }));
    background.forEach(({ element }) => {
      element.inert = true;
    });
    const frame = requestAnimationFrame(() =>
      focusFirstDialogControl(ref.current),
    );
    return () => {
      cancelAnimationFrame(frame);
      background.forEach(({ element, inert }) => {
        element.inert = inert;
      });
      restoreDialogTrigger(trigger);
    };
  }, []);
  return createPortal(
    <div
      className="cloud-dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <section
        ref={ref}
        className="cloud-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") {
            event.preventDefault();
            close();
          } else keepDialogFocusInside(ref.current, event);
        }}
      >
        <header className="cloud-dialog-header">
          <span className="cloud-account-symbol">
            <UserRound size={20} />
          </span>
          <h2>{title}</h2>
          <IconButton
            icon={<X size={18} />}
            label="关闭 / Close"
            onClick={close}
          />
        </header>
        {children}
      </section>
    </div>,
    document.querySelector(".desktop-shell") ?? document.body,
  );
}

export function Login({
  english,
  success,
  close,
}: {
  english: boolean;
  success: (value: CloudSnapshot) => void;
  close: () => void;
}) {
  const [emailOpen, setEmailOpen] = useState(false);
  const [browserWaiting, setBrowserWaiting] = useState(false);
  const [browserGeneration, setBrowserGeneration] = useState<number | null>(null);
  const [loginPending, setLoginPending] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [points, setPoints] = useState<[number, number][]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [imageReady, setImageReady] = useState(false);
  const [promptReady, setPromptReady] = useState(false);
  const [expiry, setExpiry] = useState(0);
  const [resendAt, setResendAt] = useState(0);
  const [clock, setClock] = useState(Date.now());
  const generation = useRef(0);
  const text = (zh: string, en: string) => (english ? en : zh);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => {
      clearInterval(timer);
      generation.current++;
      void cloudApi.cancel(true).catch(() => window.dispatchEvent(new Event("serein-cloud-changed")));
    };
  }, []);
  useEffect(() => {
    if (!browserWaiting && !loginPending) return;
    let alive = true;
    const timer = window.setInterval(() => {
      void cloudApi
        .snapshot()
        .then((value) => {
          if (!alive) return;
          setLoginPending(value.login_pending);
          if (browserGeneration !== null && value.account && value.login_completed_generation === browserGeneration) success(value);
          else if (value.login_error) {
            setError(value.login_error);
            setBrowserWaiting(false);
          }
        })
        .catch((error) => {
          if (alive) {
            setError(message(error));
            setBrowserWaiting(false);
          }
        });
    }, 750);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [browserWaiting, loginPending, browserGeneration]);
  useEffect(() => {
    let active = true;
    const request = generation.current;
    void cloudApi.snapshot().then(value => { if(active && request === generation.current) { setLoginPending(value.login_pending); if(value.login_pending) setBrowserGeneration(value.login_generation); } }).catch(error => { if(active) setError(message(error)); });
    return () => {active = false;};
  }, []);
  const resumeLogin = async () => {
    if(busy) return;
    const request = ++generation.current;
    setBusy(true); setError(null);
    try { const value=await cloudApi.retryLogin(); if(request===generation.current) success(value); }
    catch(error) { if(request===generation.current) setError(message(error)); }
    finally {if(request===generation.current) setBusy(false);}
  };
  const beginBrowser = async () => {
    if (busy || browserWaiting) return;
    const request = ++generation.current;
    setBusy(true);
    setError(null);
    setChallenge(null);
    setPoints([]);
    setPending(false);
    setCode("");
    setEmailOpen(false);
    setNote("");
    try {
      const started = await cloudApi.browser();
      if (request === generation.current) { setBrowserGeneration(started); setBrowserWaiting(true); }
    } catch (error) {
      if (request === generation.current) setError(message(error));
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };
  const cancelBrowser = () => {
    generation.current++;
    setBrowserWaiting(false);
    setLoginPending(false);
    setBrowserGeneration(null);
    setBusy(false);
    void cloudApi.cancel(true).catch((error) => setError(message(error)));
  };
  const loadChallenge = async () => {
    if (busy) return;
    const request = ++generation.current;
    setBusy(true);
    setError(null);
    setPoints([]);
    setImageReady(false);
    setPromptReady(false);
    try {
      const value = await cloudApi.challenge();
      if (request !== generation.current) return;
      setChallenge(value);
      setBrowserGeneration(value.generation);
      setLoginPending(false);
      setExpiry(Date.now() + value.expires_in * 1000);
    } catch (error) {
      if (request === generation.current) setError(message(error));
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };
  const cancelChallenge = () => {
    generation.current++;
    setChallenge(null);
    setPoints([]);
    setBusy(false);
    void cloudApi.cancel().catch((error) => setError(message(error)));
  };
  const sendCode = async () => {
    if (
      !challenge ||
      busy ||
      points.length !== 3 ||
      clock >= expiry ||
      !imageReady ||
      !promptReady
    )
      return;
    const request = generation.current;
    setBusy(true);
    setError(null);
    try {
      const value = await cloudApi.sendCode(
        email,
        points,
        challenge.generation,
      );
      if (request !== generation.current) return;
      setPending(true);
      setChallenge(null);
      setPoints([]);
      setResendAt(Date.now() + value.resend_after * 1000);
      setNote(
        text(
          "验证码已发送，请输入邮件中的 6 位数字。",
          "Code sent. Enter the six digits from your email.",
        ),
      );
    } catch (error) {
      if (request === generation.current) {
        setError(message(error));
        setImageReady(false);
      }
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };
  const verify = async () => {
    if (busy) return;
    const request = ++generation.current;
    setBusy(true);
    setError(null);
    try {
      const value = await cloudApi.verify(code);
      if (request === generation.current) success(value);
    } catch (error) {
      if (request === generation.current) {
        setError(message(error));
        try { const value=await cloudApi.snapshot(); if(request===generation.current) setLoginPending(value.login_pending); } catch { /* Preserve the verification error. */ }
      }
    } finally {
      if (request === generation.current) setBusy(false);
    }
  };
  return (
    <AccountDialog
      title={text("登录 Serein", "Sign in to Serein")}
      close={close}
    >
      <div className="cloud-dialog-content">
        <p className="cloud-intro">
          {text(
            "登录后同步与共享文件夹。本地写作始终可以直接使用。",
            "Sign in to sync and share folders. Local writing is always available.",
          )}
        </p>
        <div className="cloud-login-methods">
          <Button
            variant="primary"
            disabled={busy || browserWaiting}
            onClick={() => void beginBrowser()}
          >
            {text("浏览器登录", "Sign in with browser")}
          </Button>
          <Button
            disabled={busy || browserWaiting}
            onClick={() => {
              if (emailOpen) {
                generation.current++;
                setPending(false);
                setCode("");
                setChallenge(null);
                setPoints([]);
                setNote("");
                void cloudApi
                  .cancel(true)
                  .catch((error) => setError(message(error)));
              }
              setEmailOpen((value) => !value);
            }}
          >
            {emailOpen
              ? text("收起邮箱登录", "Hide email sign-in")
              : text("账号邮箱登录", "Sign in with email")}
          </Button>
          {loginPending && <button type="button" className="st-button" disabled={busy} onClick={() => void resumeLogin()}>{text("恢复已授权的登录", "Resume authorized sign-in")}</button>}
        {browserWaiting && (
            <Button onClick={cancelBrowser}>{text("取消", "Cancel")}</Button>
          )}
        </div>
        {browserWaiting && (
          <p className="cloud-help" role="status">
            {text(
              "请在 15 分钟内于系统浏览器完成登录和授权。",
              "Complete sign-in and authorization in your browser within 15 minutes.",
            )}
          </p>
        )}
        {challenge ? (
          <section
            className="cloud-captcha"
            aria-label={text("安全验证", "Security verification")}
          >
            <div className="cloud-line">
              <h3>{text("安全验证", "Security verification")}</h3>
              <Button
                variant="ghost"
                onClick={() => void loadChallenge()}
                disabled={busy}
              >
                {text("换一张", "New image")}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setPoints([])}
                disabled={!points.length}
              >
                {text("重选", "Reset")}
              </Button>
            </div>
            <div className="cloud-captcha-prompt">
              <span>{text("请依次点击", "Click in order")}</span>
              <img
                src={challenge.prompt}
                alt={text("待点选文字提示", "Characters to select")}
                onLoad={(event) => {
                  const image = event.currentTarget;
                  const valid =
                    image.naturalWidth > 0 &&
                    image.naturalWidth <= 1024 &&
                    image.naturalHeight > 0 &&
                    image.naturalHeight <= 1024;
                  setPromptReady(valid);
                  if (!valid)
                    setError(
                      text(
                        "安全验证提示无效，请换一张。",
                        "Invalid verification prompt. Request a new image.",
                      ),
                    );
                }}
                onError={() => {
                  setPromptReady(false);
                  setError(
                    text(
                      "验证提示加载失败，请换一张。",
                      "Verification prompt failed to load. Request a new image.",
                    ),
                  );
                }}
              />
            </div>
            <button
              type="button"
              className="cloud-captcha-image"
              aria-label={text(
                "按提示顺序点选三个文字",
                "Select the three characters in order",
              )}
              onClick={(event) => {
                if (
                  !imageReady ||
                  !promptReady ||
                  points.length >= 3 ||
                  busy ||
                  clock >= expiry
                )
                  return;
                const rect = event.currentTarget.getBoundingClientRect();
                const point: [number, number] = [
                  Math.min(
                    299,
                    Math.max(
                      0,
                      Math.floor(
                        ((event.clientX - rect.left) * 300) / rect.width,
                      ),
                    ),
                  ),
                  Math.min(
                    219,
                    Math.max(
                      0,
                      Math.floor(
                        ((event.clientY - rect.top) * 220) / rect.height,
                      ),
                    ),
                  ),
                ];
                setPoints((current) => [...current, point]);
              }}
            >
              <img
                src={challenge.image}
                alt={text("文字点选验证图", "Character verification image")}
                draggable={false}
                onLoad={(event) => {
                  const valid =
                    event.currentTarget.naturalWidth === 300 &&
                    event.currentTarget.naturalHeight === 220;
                  setImageReady(valid);
                  if (!valid)
                    setError(
                      text(
                        "安全验证图片尺寸无效，请换一张。",
                        "Invalid image dimensions. Request a new image.",
                      ),
                    );
                }}
                onError={() => {
                  setImageReady(false);
                  setError(
                    text(
                      "图片加载失败，请换一张。",
                      "Image failed to load. Request a new image.",
                    ),
                  );
                }}
              />
              {points.map(([x, y], index) => (
                <span
                  key={index}
                  className="cloud-captcha-point"
                  style={{ left: `${x / 3}%`, top: `${y / 2.2}%` }}
                >
                  {index + 1}
                </span>
              ))}
            </button>
            <p className="cloud-help">
              {clock >= expiry
                ? text(
                    "安全验证已过期，请换一张。",
                    "Verification expired. Request a new image.",
                  )
                : text(
                    "按上方提示顺序点击图中的三个文字。",
                    "Select the three characters in the order shown above.",
                  )}
            </p>
            <div className="cloud-actions">
              <Button onClick={cancelChallenge}>
                {text("取消", "Cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={
                  busy ||
                  !imageReady ||
                  !promptReady ||
                  points.length !== 3 ||
                  clock >= expiry
                }
                onClick={() => void sendCode()}
              >
                {busy
                  ? text("正在发送…", "Sending…")
                  : text("验证并发送", "Verify and send")}
              </Button>
            </div>
          </section>
        ) : emailOpen && !browserWaiting ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void (pending ? verify() : loadChallenge());
            }}
          >
            <label className="cloud-field">
              <span>{text("邮箱地址", "Email address")}</span>
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                readOnly={pending}
              />
            </label>
            {pending && (
              <label className="cloud-field">
                <span>{text("邮箱验证码", "Email code")}</span>
                <input
                  autoFocus
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(event) =>
                    setCode(event.target.value.replace(/\D/g, ""))
                  }
                />
              </label>
            )}
            <div className="cloud-actions">
              {pending && (
                <>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      generation.current++;
                      setBusy(false);
                      setPending(false);
                      setCode("");
                      setNote("");
                      void cloudApi
                        .cancel(true)
                        .catch((error) => setError(message(error)));
                    }}
                  >
                    {text("更换邮箱", "Change email")}
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={busy || clock < resendAt}
                    onClick={() => void loadChallenge()}
                  >
                    {clock < resendAt
                      ? `${Math.ceil((resendAt - clock) / 1000)} s`
                      : text("重新获取", "Resend code")}
                  </Button>
                </>
              )}
              <button
                type="submit"
                className="ui-button ui-button-primary"
                disabled={busy}
              >
                {busy
                  ? text("正在核验…", "Checking…")
                  : pending
                    ? text("验证并登录", "Verify and sign in")
                    : text("发送验证码", "Send code")}
              </button>
            </div>
          </form>
        ) : null}
        {error && (
          <p className="cloud-error" role="alert">
            {error}
          </p>
        )}
        {note && !challenge && (
          <p className="cloud-help" role="status">
            {note}
          </p>
        )}
      </div>
      <footer className="cloud-dialog-footer">
        <span>
          {text("使用现有 YSerein 账号", "Use your existing YSerein account")}
        </span>
        <Button variant="ghost" onClick={close}>
          {text("返回设置", "Back to settings")}
        </Button>
      </footer>
    </AccountDialog>
  );
}

export function CloudFolders({
  snapshot,
  update,
  english,
  close,
  workspaceId,
}: {
  workspaceId?: string;
  snapshot: CloudSnapshot;
  update: (value: CloudSnapshot) => void;
  english: boolean;
  close: () => void;
}) {
  const accountApi = cloudApi.forSession(snapshot.context);
  const [workspaces, setWorkspaces] = useState<CloudWorkspace[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [localBusy, setLocalBusy] = useState(false);
  const [observed, setObserved] = useState<number | null>(null);
  const [share, setShare] = useState<CloudWorkspace | null>(null);
  const [email, setEmail] = useState("");
  const [permission, setPermission] = useState("read");
  const [members, setMembers] = useState<
    { id: string; recipient: string; permission: string }[]
  >([]);
  const alive = useRef(true);
  const subject = useRef(snapshot.account?.subject);
  subject.current = snapshot.account?.subject;
  const text = (zh: string, en: string) => (english ? en : zh);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const refresh = async () => {
    const value = await accountApi.workspaces();
    if (alive.current) {
      setWorkspaces(value.workspaces);
      setObserved(Date.now());
    }
  };
  const perform = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await operation();
    } catch (error) {
      if (alive.current) setError(message(error));
    } finally {
      if (alive.current) setBusy(false);
    }
  };
  useEffect(() => {
    void perform(refresh);
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => {
      void cloudApi
        .snapshot()
        .then((value) => {
          if (alive.current) update(value);
        })
        .catch(() => undefined);
    }, 5000);
    return () => clearInterval(timer);
  }, []);
  const performLocal = async (operation: () => Promise<unknown>) => {
    if (localBusy) return;
    setLocalBusy(true);
    setError(null);
    try {
      await operation();
    } catch (error) {
      if (alive.current) setError(message(error));
    } finally {
      if (alive.current) setLocalBusy(false);
    }
  };
  const syncWorkspace = async (remoteId: string) => {
    const workspace = linkedWorkspace(snapshot, remoteId);
    if (!workspace) throw text("未找到本地工作区，请刷新列表后重试", "Local workspace missing. Refresh and retry.");
    if (!snapshot.online) update(await cloudApi.online(true));
    update(await accountApi.sync(workspace.id));
  };
  const linkFolder = async (workspace: CloudWorkspace) => {
    const account = subject.current;
    const local = snapshot.workspaces.find(w => w.remote_id === workspace.id && w.subject === account);
    const root = local?.root ?? await open({ directory: true, multiple: false,
      title: text("选择本地文件夹并开始同步", "Choose a local folder and start syncing") });
    if (typeof root !== "string" || !alive.current || subject.current !== account) return;
    const connected = await connectCloudFolder(workspace, root, () => alive.current && subject.current === account, {context:snapshot.context});
    if (!connected || !alive.current || subject.current !== account) return;
    update(connected.snapshot);
    const checked = await accountApi.sync(connected.workspace.id);
    if (alive.current && subject.current === account) update(checked);
  };
  const loadMembers = async (workspace: CloudWorkspace) => {
    const value = (await accountApi.action("members", workspace.id)) as {
      members: typeof members;
    };
    if (alive.current) {
      setShare(workspace);
      setMembers(value.members);
    }
  };
  const bindings = snapshot.bindings.filter(
    (binding) => binding.subject === snapshot.account?.subject,
  );
  const byId = new Map(bindings.map((binding) => [binding.id, binding]));
  const remoteIds = new Set(workspaces?.map((workspace) => workspace.id) ?? []);
  const visibleWorkspaces: CloudWorkspace[] = [
    ...(workspaces ?? []),
    ...bindings
      .filter((binding) => !remoteIds.has(binding.id))
      .map((binding) => ({
        id: binding.id,
        name: binding.name,
        owner: null,
        permissions: "",
      })),
  ].filter((w) => !workspaceId || w.id === workspaceId);
  return (
    <AccountDialog title={text("同步与共享", "Sync and sharing")} close={close}>
      <div className="cloud-dialog-content">
        <div className="cloud-line">
          <span className="cloud-account-email">{snapshot.account?.email}</span>
          <IconButton
            icon={<RefreshCw size={16} />}
            label={text("刷新云文件夹", "Refresh cloud folders")}
            disabled={busy}
            onClick={() => void perform(refresh)}
          />
        </div>
        {!workspaceId && <form
          className="cloud-new-folder"
          onSubmit={(event) => {
            event.preventDefault();
            void perform(async () => {
              await accountApi.action("create", "", name);
              setName("");
              await refresh();
            });
          }}
        >
          <input
            aria-label={text("新建云文件夹名称", "New cloud folder name")}
            value={name}
            required
            onChange={(event) => setName(event.target.value)}
            placeholder={text("新建云文件夹", "New cloud folder")}
          />
          <button
            type="submit"
            className="ui-button ui-button-soft"
            disabled={busy}
          >
            <Plus size={15} />
            {text("新建", "Create")}
          </button>
        </form>}
        <div className="cloud-folder-list" aria-busy={busy}>
          {visibleWorkspaces.map((workspace) => {
            const binding = byId.get(workspace.id);
            return (
              <article key={workspace.id} className="cloud-folder-row">
                <FolderOpen size={20} />
                <div className="cloud-folder-detail">
                  <strong>{workspace.name}</strong>
                  <span>
                    {binding
                      ? workspaceDisplayPath(binding.root)
                      : text(
                          "尚未关联本地文件夹",
                          "Choose a local folder to sync",
                        )}
                  </span>
                  {binding && (
                    <span>
                      {bindingStatus(binding, english)}
                      {binding.last_sync ? ` · ${new Date(binding.last_sync * 1000).toLocaleTimeString()}` : ""}
                    </span>
                  )}
                  {!remoteIds.has(workspace.id) && (
                    <span>
                      {text(
                        "仅显示本机关联，云端状态尚未确认",
                        "Local link shown; cloud status has not been confirmed",
                      )}
                    </span>
                  )}
                  {binding?.error && (
                    <p className="cloud-error">{binding.error}</p>
                  )}
                </div>
                <div className="cloud-folder-controls">
                  {binding ? (
                    <>
                      {!workspaceId && <Button variant="ghost" disabled={busy} onClick={() => void perform(() => syncWorkspace(workspace.id))}>
                        {busy ? text("正在检查…", "Checking…") : !snapshot.online ? text("上线并同步", "Go online and sync")
                          : binding.error || Object.keys(binding.issues ?? {}).length ? text("重试同步", "Retry sync") : text("立即同步", "Sync now")}
                      </Button>}
                      <Button
                        variant="ghost"
                        disabled={localBusy}
                        onClick={() =>
                          void performLocal(async () =>
                            update(
                              await accountApi.binding(
                                workspace.id,
                                binding.paused ? "resume" : "pause",
                              ),
                            ),
                          )
                        }
                      >
                        {binding.paused
                          ? text("继续", "Resume")
                          : text("暂停", "Pause")}
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={localBusy}
                        onClick={() =>
                          void performLocal(async () =>
                            update(
                              await accountApi.binding(workspace.id, "detach"),
                            ),
                          )
                        }
                      >
                        {text("解除关联", "Unlink")}
                      </Button>
                    </>
                  ) : (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        void perform(() => linkFolder(workspace))
                      }
                    >
                      {snapshot.online ? text("选择文件夹并同步", "Choose folder and sync") : text("上线并选择文件夹", "Go online and choose folder")}
                    </Button>
                  )}
                  {workspace.owner !== false && (
                    <IconButton
                      icon={<Share2 size={16} />}
                      label={`${text("共享", "Share")} ${workspace.name}`}
                      disabled={busy}
                      onClick={() => void perform(() => loadMembers(workspace))}
                    />
                  )}
                </div>
                {binding &&
                  Object.entries(binding.issues ?? {}).map(([path, reason]) => (
                    <div className="cloud-conflict" key={`issue:${path}`}>
                      <strong>{text("未同步项目", "Item not synced")} · {path}</strong>
                      <span>{reason}</span>

                    </div>
                  ))}
                {binding &&
                  Object.entries(binding.conflicts).map(([path, reason]) => (
                    <div className="cloud-conflict" key={path}>
                      <strong>{text("未同步项目", "Item not synced")} · {path}</strong>
                      <span>{reason}</span>
                      <div className="cloud-actions">
                        <Button
                          disabled={busy}
                          onClick={() =>
                            void perform(async () =>
                              update(
                                await accountApi.resolve(
                                  binding.id,
                                  path,
                                  "local",
                                ),
                              ),
                            )
                          }
                        >
                          {text("保留本机", "Keep local")}
                        </Button>
                        <Button
                          disabled={busy}
                          onClick={() =>
                            void perform(async () =>
                              update(
                                await accountApi.resolve(
                                  binding.id,
                                  path,
                                  "remote",
                                ),
                              ),
                            )
                          }
                        >
                          {text("采用云端", "Use cloud")}
                        </Button>
                      </div>
                    </div>
                  ))}
              </article>
            );
          })}
          {workspaces !== null && visibleWorkspaces.length === 0 && (
            <p className="cloud-help">
              {text(
                "还没有云文件夹。创建一个，或让其他账号与你共享。",
                "Create a folder, or ask another account to share one with you.",
              )}
            </p>
          )}
          {workspaces === null && !error && (
            <p role="status">
              {text("正在读取云文件夹…", "Loading cloud folders…")}
            </p>
          )}
        </div>
        {share && (
          <section className="cloud-inline-panel">
            <div className="cloud-line">
              <h3>
                {text("共享", "Share")} · {share.name}
              </h3>
              <IconButton
                icon={<X size={15} />}
                label={text("关闭共享设置", "Close sharing")}
                onClick={() => setShare(null)}
              />
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void perform(async () => {
                  await accountApi.action("share", share.id, email, permission);
                  setEmail("");
                  await loadMembers(share);
                });
              }}
            >
              <label className="cloud-field">
                <span>
                  {text("对方的 YSerein 账号邮箱", "Recipient’s YSerein email")}
                </span>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </label>
              <div className="cloud-actions">
                <select
                  aria-label={text("共享权限", "Sharing permission")}
                  value={permission}
                  onChange={(event) => setPermission(event.target.value)}
                >
                  <option value="read">{text("可查看", "Can view")}</option>
                  <option value="write">{text("可编辑", "Can edit")}</option>
                </select>
                <button
                  type="submit"
                  className="ui-button ui-button-primary"
                  disabled={busy}
                >
                  {text("共享文件夹", "Share folder")}
                </button>
              </div>
            </form>
            {members.map((member) => (
              <div className="cloud-member" key={member.id}>
                <span>{member.recipient}</span>
                <span>
                  {member.permission === "write"
                    ? text("可编辑", "Can edit")
                    : text("可查看", "Can view")}
                </span>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      await accountApi.action("unshare", share.id, member.id);
                      await loadMembers(share);
                    })
                  }
                >
                  {text("撤销共享", "Revoke")}
                </Button>
              </div>
            ))}
          </section>
        )}
        {(error || snapshot.error) && (
          <p className="cloud-error" role="alert">
            {error ?? snapshot.error}
          </p>
        )}
        {observed && error && (
          <p className="cloud-help">
            {text("显示上次读取的列表", "Showing the previous list")} ·{" "}
            {new Date(observed).toLocaleTimeString()}
          </p>
        )}
      </div>
      <footer className="cloud-dialog-footer">
        <span>
          {text(
            "本地保存与云端同步分别确认",
            "Local saves and cloud sync are confirmed separately",
          )}
        </span>
        <Button
          icon={<RefreshCw size={14} />}
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              if (workspaceId) await syncWorkspace(workspaceId);
              else {
                if (!snapshot.online) update(await cloudApi.online(true));
                update(await accountApi.sync());
              }
            })
          }
        >
          {busy ? text("正在同步…", "Syncing…") : !snapshot.online ? text("上线并同步", "Go online and sync")
            : !workspaceId ? text("同步全部工作区", "Sync all workspaces")
            : error || byId.get(workspaceId)?.error || Object.keys(byId.get(workspaceId)?.issues ?? {}).length
              ? text("重试同步", "Retry sync") : text("立即同步", "Sync now")}
        </Button>
      </footer>
    </AccountDialog>
  );
}

export function CloudLogoutNotice({ status, english }: { status?: LogoutRevocation | null; english: boolean }) {
  if (!status) return null;
  const messages = {
    pending: ["本机已退出，正在确认云端撤销。", "Signed out on this device. Checking cloud revocation."],
    processed: ["本机已退出，云端已处理会话撤销。", "Signed out on this device. Cloud revocation was processed."],
    unconfirmed: ["本机已退出，云端撤销尚未确认。", "Signed out on this device. Cloud revocation is unconfirmed."],
    unavailable: ["本机已退出，此登录记录无法发起云端撤销。", "Signed out on this device. This sign-in record could not request cloud revocation."],
  };
  return <p className={status === "unconfirmed" || status === "unavailable" ? "cloud-error" : "cloud-help"} role="status">
    {messages[status][english ? 1 : 0]}
  </p>;
}

export function CloudSettings({ language }: { language: AppLanguage }) {
  const english = language === "en-US";
  const { snapshot, setSnapshot, error: readError } = useCloudState();
  const accountApi = cloudApi.forSession(snapshot.context);
  const [dialog, setDialog] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="cloud-settings">
      <div className="cloud-settings-row">
        <Cloud size={19} />
        <div>
          <strong>{english ? "Serein account" : "Serein 账号"}</strong>
          <span>
            {snapshot.account?.email ??
              (english
                ? "Local writing needs no sign-in"
                : "本地使用，无需登录")}
          </span>
        </div>
        <Button onClick={() => {
          if (snapshot.account) window.dispatchEvent(new Event("serein-open-workspaces"));
          else setDialog(true);
        }}>
          {snapshot.account
            ? english
              ? "Workspaces"
              : "工作区"
            : english
              ? "Sign in"
              : "登录"}
        </Button>
        {snapshot.account && (
          <IconButton
            icon={<LogOut size={16} />}
            label={english ? "Sign out on this device" : "退出此设备登录"}
            disabled={busy}
            onClick={async () => {
              if (busy) return;
              setBusy(true);
              setError(null);
              try {
                setSnapshot(await accountApi.logout());
                window.dispatchEvent(new Event("serein-cloud-changed"));
              } catch (error) {
                setError(message(error));
              } finally {
                setBusy(false);
              }
            }}
          />
        )}
      </div>
      {!snapshot.account && <CloudLogoutNotice status={snapshot.logout_revocation} english={english} />}
      {(error || readError || snapshot.error) && (
        <p className="cloud-error" role="status">
          {error ?? readError ?? snapshot.error}
        </p>
      )}
      {dialog &&
        (snapshot.account ? (
          <CloudFolders
            snapshot={snapshot}
            update={setSnapshot}
            english={english}
            close={() => setDialog(false)}
          />
        ) : (
          <Login
            english={english}
            success={(value) => {
              setSnapshot(value);
              window.dispatchEvent(new Event("serein-cloud-changed"));
              setDialog(false);
              setError(null);
            }}
            close={() => setDialog(false)}
          />
        ))}
    </div>
  );
}
