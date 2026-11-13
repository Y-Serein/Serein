import {useEffect,useRef,useState} from "react";
import {Bell} from "lucide-react";
import {Button,IconButton} from "../../shared/ui";
import {save} from "@tauri-apps/plugin-dialog";
import {invoke} from "@tauri-apps/api/core";
import {AccountDialog,Login} from "../cloud/CloudSettings";
import {type SessionContext} from "../cloud/cloudApi";
import {useCloudState} from "../cloud/workspaceState";
import "./vendor/xterm/xterm.js";
import "./vendor/xterm/addon-fit.js";
import "./vendor/xterm/xterm.css";
import "./serein-terminal.js";
import "./serein-ai.js";
import "./serein-planning.js";
import "./serein-planning.css";
import "./serein-workspace.js";
import "./serein-workspace.css";
import "./tasks.css";



type RequestOptions={method?:string;body?:string|Blob;headers?:Record<string,string>;signal?:AbortSignal;raw?:boolean;timeoutMs?:number};
type TaskUI={destroy():void};
declare global {interface Window {SereinTaskWorkspace:{create(root:HTMLElement,options:{accountID:string;reauthenticationRequired?:()=>boolean;request:(path:string,options?:RequestOptions)=>Promise<unknown>;onSaveFile:(blob:Blob,name:string)=>Promise<boolean>;onDocument:(workspace:string,path:string)=>Promise<void>}):TaskUI}}}

async function requestTask(expected:SessionContext,path:string,options:RequestOptions={}){
  if(options.signal?.aborted)throw new Error("请求已取消");
  const deadline=Date.now()+Math.min(Math.max(options.timeoutMs||20000,1000),options.raw?600000:90000);
  let timer:ReturnType<typeof setTimeout>|undefined,abort:(()=>void)|undefined;
  const work=async()=>{
    if(options.body instanceof Blob||options.raw){
      const bytes=options.body instanceof Blob?await options.body.arrayBuffer():new ArrayBuffer(0);
      if(options.signal?.aborted)throw new Error("请求已取消，上传结果需核对");
      let result:ArrayBuffer;
      try{result=await invoke<ArrayBuffer>("cloud_task_transfer",bytes,{headers:{"x-serein-session":btoa(JSON.stringify(expected)),"x-serein-deadline":String(deadline),"x-serein-method":options.method||"GET","x-serein-path":path,"x-serein-condition":options.headers?.["If-Match"]||options.headers?.["If-None-Match"]||""}})}
      catch(error){const failure=error as {status?:number;detail?:string};throw Object.assign(new Error(failure.detail||String(error)),{status:failure.status})}
      return options.raw?new Response(result):JSON.parse(new TextDecoder().decode(result));
    }
    const result=await invoke<{status:number;data:unknown}>("cloud_task_request",{expected,deadline,method:options.method||"GET",path,body:typeof options.body==="string"?JSON.parse(options.body):null,operation:options.headers?.["Idempotency-Key"]||""});
    if(result.status<200||result.status>=300){const payload=result.data as {detail?:string};throw Object.assign(new Error(payload.detail||"任务请求未完成"),{status:result.status});}
    if(options.method==="POST")window.dispatchEvent(new Event("serein-task-notices-changed"));
    return result.data;
  };
  try{return await Promise.race([work(),new Promise<never>((_,reject)=>{
    abort=()=>reject(new Error("已取消等待；已发出的文件请求结果需核对"));
    options.signal?.addEventListener("abort",abort,{once:true});
    timer=setTimeout(()=>reject(new Error("服务响应超时，结果尚未确认，请保留草稿并核对")),Math.max(1,deadline-Date.now()));
  })])}catch(error){window.dispatchEvent(new Event("serein-cloud-changed"));throw error;}finally{if(timer)clearTimeout(timer);if(abort)options.signal?.removeEventListener("abort",abort)}
}
async function saveTaskFile(blob:Blob,name:string){
 const path=await save({defaultPath:name});if(!path)return false;
 const destination=btoa(Array.from(new TextEncoder().encode(path),byte=>String.fromCharCode(byte)).join(""));
 await invoke("cloud_save_download",await blob.arrayBuffer(),{headers:{"x-serein-destination":destination}});return true;
}

export function openTeamTasks(){window.dispatchEvent(new Event("serein-open-team-tasks"));}
function TaskContent({subject,context,reauthenticationRequired,onOpenDocument}:{subject:string;context:SessionContext;reauthenticationRequired:boolean;onOpenDocument:(path:string)=>Promise<void>}){
  const root=useRef<HTMLDivElement>(null);
  const needsLogin=useRef(reauthenticationRequired);needsLogin.current=reauthenticationRequired;
  useEffect(()=>{
    if(!root.current)return;
    const ui=window.SereinTaskWorkspace.create(root.current,{
      accountID:subject,
      reauthenticationRequired:()=>needsLogin.current,
      request:(path,options)=>requestTask(context,path,options),
      onSaveFile:saveTaskFile,
      onDocument:async(workspace,relative)=>{const path=await invoke<string>("cloud_task_document",{expected:context,workspaceId:workspace,relative});if(/\.(md|markdown|txt)$/i.test(path))await onOpenDocument(path);else await invoke("open_external_target",{target:path});},
    });
    return()=>ui.destroy();
  },[subject,context.manager,context.epoch,onOpenDocument]);
  return <div ref={root} className="serein-task-native" />;
}
export function TaskHub({english,onOpenDocument}:{english:boolean;onOpenDocument:(path:string)=>Promise<void>}){
  const [visible,setVisible]=useState(false);const [login,setLogin]=useState(false);
  const {snapshot,error}=useCloudState();
  useEffect(()=>{const show=()=>{setLogin(false);setVisible(true);};window.addEventListener("serein-open-team-tasks",show);return()=>window.removeEventListener("serein-open-team-tasks",show);},[]);
  if(!visible)return null;
  if(login)return <Login english={english} close={()=>setLogin(false)} success={()=>{window.dispatchEvent(new Event("serein-cloud-changed"));setLogin(false);}}/>;
  return <AccountDialog title={english?"Serein · Collaboration":"Serein · 协作"} close={()=>setVisible(false)}>
    {snapshot.account&&snapshot.reauthentication_required&&<div className="cloud-dialog-content task-auth-recovery" role="alert"><strong>{english?"Sign in required":"需要重新登录"}</strong><Button onClick={()=>setLogin(true)}>{english?"Sign in again":"重新登录"}</Button>{snapshot.error&&<details><summary>{english?"Details":"详情"}</summary><p>{snapshot.error}</p></details>}</div>}
    {snapshot.account&&snapshot.context?<TaskContent key={`${snapshot.context.manager}:${snapshot.context.epoch}`} context={snapshot.context} reauthenticationRequired={!!snapshot.reauthentication_required} subject={snapshot.account.subject} onOpenDocument={onOpenDocument}/>:<div className="cloud-dialog-content"><p>{english?"Sign in to receive assignments, submit work and read notifications. Local writing remains available.":"登录后接收团队任务、提交成果和查看通知。本地写作照常可用。"}</p>{error&&<p role="alert">{error}</p>}<Button onClick={()=>setLogin(true)}>{english?"Sign in":"登录 Serein"}</Button></div>}
  </AccountDialog>;
}


type Notice={unread_count:number;latest_id:number;observed_at:number};
export function TaskNotifications({english,onNotice}:{english:boolean;onNotice:(message:string)=>void}){
 const {snapshot}=useCloudState();const subject=snapshot.account?.subject;const context=snapshot.context;
 const [state,setState]=useState<{subject:string|undefined;notice:Notice|null;error:string}>({subject,notice:null,error:""});
 useEffect(()=>{
  let active=true,running=false,rerun=false,known=false,lastID=0;setState({subject,notice:null,error:""});
  if(!subject||!context)return;
  const refresh=async(force=false)=>{
   if(!active||document.hidden)return;if(running){if(force)rerun=true;return;}running=true;
   try{const value=await requestTask(context,"/notifications/summary") as Notice;
    if(!active)return;
    if(known&&value.latest_id>lastID&&value.unread_count>0)onNotice(english?"New team task notification":"收到新的团队任务通知");
    known=true;lastID=Math.max(lastID,value.latest_id);setState({subject,notice:value,error:""});
   }catch(error){if(active)setState(previous=>({...previous,error:error instanceof Error?error.message:String(error)}));}
   finally{running=false;if(active&&rerun){rerun=false;void refresh();}}
  };
  void refresh();const timer=window.setInterval(()=>void refresh(),30000);
  const visible=()=>{if(!document.hidden)void refresh(true);};
  window.addEventListener("serein-task-notices-changed",visible);window.addEventListener("serein-cloud-session-updated",visible);window.addEventListener("online",visible);document.addEventListener("visibilitychange",visible);
  return()=>{active=false;clearInterval(timer);window.removeEventListener("serein-task-notices-changed",visible);window.removeEventListener("serein-cloud-session-updated",visible);window.removeEventListener("online",visible);document.removeEventListener("visibilitychange",visible);};
 },[subject,context?.manager,context?.epoch,english,onNotice]);
 const current=state.subject===subject?state:{notice:null,error:""};
 const count=current.notice?.unread_count;
 const label=(english?"Team tasks and notifications":"团队任务与通知")+(current.error?(english?" · Notifications not updated":" · 通知尚未更新"):count!==undefined?` · ${count} `+(english?"unread":"条未读"):"");
 return <IconButton className="ribbon-button" label={label} onClick={openTeamTasks} icon={<span className="task-notice-icon"><Bell size={18}/>{current.error?<span className="task-notice-error" aria-hidden="true">!</span>:count!==undefined&&count>0?<span className="task-notice-count">{count>99?"99+":count}</span>:null}</span>}/>;
}
