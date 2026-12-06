import {developerToken} from '../../config/apple-music-config.js';
let setup;
export const hasMusicKit = Boolean(developerToken.trim());
export function getApplePlayer(){
  if(!setup)setup=(async()=>{
    if(!window.MusicKit) await new Promise((resolve,reject)=>{
      const s=document.createElement('script');
      const fail=()=>{clearTimeout(timer);s.remove();reject(Error('MusicKit 加载失败'));};
      const timer=setTimeout(fail,15000);
      s.onload=()=>{clearTimeout(timer);resolve();};s.onerror=fail;
      s.src='https://js-cdn.music.apple.com/musickit/v3/musickit.js';document.head.append(s);
    });
    await window.MusicKit.configure({developerToken,app:{name:'What We Sound Like',build:'4'}});
    return window.MusicKit.getInstance();
  })().catch(e=>{setup=undefined;throw e;});
  return setup;
}
