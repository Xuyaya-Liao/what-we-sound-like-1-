export async function requestTabAudio(devices = navigator.mediaDevices, ownTab=false, expectedHandle, suppressLocalAudioPlayback=false) {
  if (!devices?.getDisplayMedia) throw Error('此浏览器无法共享标签页声音。请用桌面 Chrome，在 localhost 或 HTTPS 打开作品。');
  let stream;
  try {
    const controller=typeof CaptureController==="function"?new CaptureController():undefined;
    try{controller?.setFocusBehavior("focus-capturing-application");}catch{}
    stream = await devices.getDisplayMedia({
      ...(controller?{controller}:{}),
      video: true, audio: {suppressLocalAudioPlayback},
      selfBrowserSurface: ownTab?'include':'exclude', systemAudio: 'exclude', surfaceSwitching: 'exclude', preferCurrentTab: ownTab,
    });
  } catch (e) {
    if (e.name === 'NotAllowedError' || e.name === 'AbortError')
      throw Error('已取消共享。');
    throw e;
  }
  const surface = stream.getVideoTracks()[0]?.getSettings().displaySurface;
  const audio = stream.getAudioTracks().find(t => t.readyState === 'live');
  if ((surface && surface !== 'browser') || !audio) {
    stream.getTracks().forEach(t => t.stop());
    throw Error(surface && surface !== 'browser' ? '请选择一个 Chrome 标签页。' : '请勾选「分享标签页音频」。');
  }
  const video = stream.getVideoTracks()[0];
  if (expectedHandle && video?.getCaptureHandle && video.getCaptureHandle()?.handle !== expectedHandle) {
    stream.getTracks().forEach(track => track.stop());
    throw Error('请选择当前标签页，并共享音频。');
  }
  return stream;
}
