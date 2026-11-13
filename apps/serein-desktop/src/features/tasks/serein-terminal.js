/* A real terminal viewer. Native CLI screens and approval menus stay intact. */
(()=>{
 const encoder=new TextEncoder();
 window.SereinTaskTerminal={open({run,request,container,onClose}){
  const dialog=document.createElement('dialog');dialog.className='st-terminal-window';dialog.setAttribute('aria-label','AI任务终端');
  dialog.innerHTML='<header><strong></strong><span data-terminal-state role="status">正在连接…</span><button type="button" data-terminal-retry>重新连接</button><button type="button" data-terminal-close aria-label="关闭终端视图">×</button></header><div class="st-terminal-screen" data-terminal-screen></div><footer>关闭此窗口只断开查看；按工具自身的退出方式结束会话后，系统收集交付文档。运行时限包含等待输入。</footer>';
  (container||document.body).append(dialog);dialog.querySelector('strong').textContent=(run.engine==='claude'?'Claude':'Codex')+' · '+run.server+' · '+(run.model||'服务器配置');dialog.showModal();
  const status=dialog.querySelector('[data-terminal-state]'),screen=dialog.querySelector('[data-terminal-screen]'),retry=dialog.querySelector('[data-terminal-retry]');
  let alive=true,socket=null,generation=0,attempt=0,timer=0,sizeFrame=0,connected=false,ended=false,controller=null;
  if(!window.Terminal||!window.FitAddon){status.textContent='终端组件未能加载，请重新打开任务页。';retry.hidden=true;const close=()=>{if(!alive)return;alive=false;dialog.close();dialog.remove();onClose?.()};dialog.querySelector('[data-terminal-close]').onclick=close;dialog.addEventListener('cancel',event=>{event.preventDefault();close()});return {destroy:close}}
  const term=new window.Terminal({fontFamily:'"Cascadia Mono",Consolas,"Noto Sans Mono CJK SC",monospace',fontSize:14,lineHeight:1.15,cursorBlink:true,scrollback:5000,convertEol:false,allowProposedApi:false,disableStdin:true,theme:{background:'#0c0c0c',foreground:'#cccccc',cursor:'#ffffff',selectionBackground:'#ffffff40',black:'#0c0c0c',red:'#c50f1f',green:'#13a10e',yellow:'#c19c00',blue:'#0037da',magenta:'#881798',cyan:'#3a96dd',white:'#cccccc',brightBlack:'#767676',brightRed:'#e74856',brightGreen:'#16c60c',brightYellow:'#f9f1a5',brightBlue:'#3b78ff',brightMagenta:'#b4009e',brightCyan:'#61d6d6',brightWhite:'#f2f2f2'}});
  const fit=new window.FitAddon.FitAddon();term.loadAddon(fit);term.open(screen);
  const show=(text)=>{if(alive)status.textContent=text};
  const setConnected=value=>{connected=value;term.options.disableStdin=!value};
  const sendSize=()=>{if(!alive)return;try{fit.fit()}catch{return}if(socket?.readyState===WebSocket.OPEN&&connected)socket.send(JSON.stringify({type:'resize',cols:Math.max(2,Math.min(500,term.cols)),rows:Math.max(2,Math.min(300,term.rows))}))};
  const scheduleSize=()=>{cancelAnimationFrame(sizeFrame);sizeFrame=requestAnimationFrame(sendSize)};
  const observer=new ResizeObserver(scheduleSize);observer.observe(screen);
  function input(data){if(!alive||!connected||socket?.readyState!==WebSocket.OPEN){show('终端未连接，输入尚未发送；可重新连接。');return}if(socket.bufferedAmount>128*1024){show('输入发送较慢，请等待；本次输入未发送。');return}for(let i=0;i<data.length;i+=4096)socket.send(data.slice(i,i+4096))}
  const subscriptions=[term.onData(data=>input(encoder.encode(data))),term.onBinary(data=>input(Uint8Array.from(data,c=>c.charCodeAt(0)&255))),term.onResize(()=>{if(connected&&socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'resize',cols:Math.max(2,Math.min(500,term.cols)),rows:Math.max(2,Math.min(300,term.rows))}))})];
  async function connect(manual=false){
   if(!alive)return;clearTimeout(timer);if(manual)attempt=0;const current=++generation;controller?.abort();controller=new AbortController();const old=socket;socket=null;if(old){old.onclose=null;old.close()}setConnected(false);retry.disabled=true;show('正在连接…');
   try{
    const ticket=await request('/jobs/'+encodeURIComponent(run.id)+'/terminal-ticket',{method:'POST',body:'{}',headers:{'Idempotency-Key':crypto.randomUUID()},signal:controller.signal,timeoutMs:15000});if(!alive||current!==generation)return;
    const url=new URL(ticket.url,location.href);if(!['ws:','wss:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('终端地址无效');
    const ws=new WebSocket(url.href,['serein-terminal',ticket.ticket]);socket=ws;ws.binaryType='arraybuffer';let readyTimer=setTimeout(()=>{if(alive&&current===generation&&ws.readyState!==WebSocket.OPEN){show('终端连接超时，可重试；后台任务状态需核对。');ws.close()}},10000);
    ws.onopen=()=>{clearTimeout(readyTimer);if(!alive||current!==generation){ws.close();return}retry.disabled=false;term.reset();show('已接入，正在读取执行终端…')};
    ws.onmessage=event=>{if(!alive||current!==generation)return;if(event.data instanceof ArrayBuffer){term.write(new Uint8Array(event.data));return}let m;try{m=JSON.parse(event.data)}catch{show('终端响应不完整，请重新连接。');return}if(m.type==='reset'){term.reset();show('已重新同步终端输出')}if(m.type==='state'){if(m.state==='exited')ended=true;setConnected(m.state==='connected');show(m.state==='connected'?'已连接':m.state==='waiting'?(['submitted','completed','failed','unknown','cancelled'].includes(run.status)?'当前没有可回放的终端记录，执行结果与成果仍可查看':'等待执行器建立终端，任务继续保留'):m.state==='exited'?'终端进程已退出，可查看输出与成果':'连接已断开，未确认的输入不会自动重发');if(connected){scheduleSize();term.focus()}}if(m.type==='exit'){ended=true;setConnected(false);show('终端进程已退出（'+m.code+'），系统正在核对成果。')}};
    ws.onerror=()=>{if(alive&&current===generation)show('终端连接未建立，可重试；任务与已有输出保留。')};
    ws.onclose=()=>{clearTimeout(readyTimer);if(!alive||current!==generation)return;setConnected(false);retry.disabled=false;if(ended)return;if(attempt<4){const delay=Math.min(8000,1000*2**attempt++);show('连接中断，正在尝试恢复同一会话；不会重新执行任务。');timer=setTimeout(()=>connect(),delay)}else show('终端连接已断开，可重新连接；未确认的输入不会自动重发。')};
   }catch(error){if(alive&&current===generation&&!controller.signal.aborted){retry.disabled=false;show(error.message||String(error))}}
  }
  const close=()=>{if(!alive)return;alive=false;generation++;controller?.abort();clearTimeout(timer);cancelAnimationFrame(sizeFrame);observer.disconnect();for(const s of subscriptions)s.dispose();if(socket){socket.onclose=null;socket.close()}term.dispose();dialog.close();dialog.remove();onClose?.()};
  retry.onclick=()=>connect(true);dialog.querySelector('[data-terminal-close]').onclick=close;dialog.addEventListener('cancel',event=>{event.preventDefault();close()});connect();scheduleSize();
  return {destroy:close};
 }};
})();
