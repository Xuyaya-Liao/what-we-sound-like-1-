chrome.runtime.onMessage.addListener((message,sender)=>{
  if(message!=="return-to-art"||sender.frameId!==0||!sender.tab)return;
  (async()=>{
    const src=new URL(sender.tab.url||sender.url);
    if(!["localhost","127.0.0.1"].includes(src.hostname)||!src.pathname.endsWith("/music-tab.html"))return;
    const dir=new URL(".",src).pathname,key=src.hash.slice(1);
    const valid=t=>{try{const u=new URL(t.url);return u.origin===src.origin && [dir,dir+"index.html"].includes(u.pathname);}catch{return false;}};
    let art;
    if(Number.isInteger(sender.tab.openerTabId)){
      const t=await chrome.tabs.get(sender.tab.openerTabId).catch(()=>null);
      if(valid(t))art=t;
    }
    if(!art && /^[a-f0-9-]{36}$/i.test(key)){
      for(const t of (await chrome.tabs.query({})).filter(valid)){
        if(await chrome.tabs.sendMessage(t.id,{kind:"identify-art",key}).catch(()=>false)){art=t;break;}
      }
    }
    if(art){await chrome.tabs.update(art.id,{active:true});await chrome.windows.update(art.windowId,{focused:true});}
  })().catch(console.warn);
});
