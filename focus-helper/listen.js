chrome.runtime.onMessage.addListener((m,_sender,reply)=>{
  if(m?.kind==="identify-art")reply(!!m.key && document.documentElement.dataset.wwslArtKey===m.key);
});
if(location.pathname.endsWith("/music-tab.html"))window.addEventListener("wwsl-activate-art",()=>{
  chrome.runtime.sendMessage("return-to-art").catch(()=>{});
});
