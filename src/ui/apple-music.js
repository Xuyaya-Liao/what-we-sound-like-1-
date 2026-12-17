import { CONFIG } from "../config.js";
import { hasMusicKit, getApplePlayer } from "./apple-player.js";
import { mountSongKeyboard } from "./song-keyboard.js";

export function mountAppleMusic(share) {
  const host = document.createElement("aside");
  host.hidden = true;
  document.body.append(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = 
  `<style>
    :host {
      position: fixed;
      inset: auto auto max(14px, env(safe-area-inset-bottom)) max(18px, env(safe-area-inset-left));
      z-index: 4;
      color: #e2e4e1;
      font: 16px/1.45 "Schoolbell", "ZCOOL XiaoWei", "Microsoft YaHei", sans-serif;
    }
    :host([hidden]), [hidden] { display: none !important; }
    *, *::before, *::after { box-sizing: border-box; }
    button, input { font: inherit; color: inherit; }
    button {
      border: 0;
      background: none;
      padding: 0;
      cursor: pointer;
    }
    button:focus-visible { outline: 1px solid #cdb477; outline-offset: 3px; }
    button:disabled { opacity: .45; cursor: wait; }
    #controls { display: flex; flex-wrap: wrap; gap: 0 16px; align-items: center; max-width: calc(100vw - 36px); }
    #controls button {
      min-height: 38px;
      color: #e2e4e1;
      font-size: 15px;
      text-shadow: 0 1px 4px #000, 0 0 8px #000;
    }
    #controls button:hover, button:hover { color: #e5c77a; }
    #panel {
      position: absolute;
      inset: auto auto calc(100% + 4px) 0;
      width: min(360px, calc(100vw - 36px));
      max-height: min(52dvh, 340px);
      overflow: auto;
      overscroll-behavior: contain;
      padding: 10px 10px 8px 12px;
      border-top: 1px solid #4c4940;
      background: rgb(0 0 0 / 94%);
    }
    #panel:has(#song-keyboard:not([hidden])) {
      width: min(416px, calc(100vw - 36px));
      max-height: min(86dvh, 470px);
    }
    #search:has(#song-keyboard:not([hidden])) ul {
      max-height: min(24dvh, 145px);
      overflow: auto;
      overscroll-behavior: contain;
    }
    .sheet { width: 100%; }
    .sheet-bar { display: flex; align-items: stretch; gap: 14px; }
    .sheet-body { flex: 1; min-width: 0; }
    .line {
      display: flex;
      align-items: center;
      border-bottom: 1px solid #5d5d5d;
      min-height: 46px;
    }
    .line:focus-within { border-color: #cdb477; }
    input {
      width: 100%;
      min-width: 0;
      border: 0;
      outline: 0;
      background: none;
      padding: 0;
      font-size: 16px;
    }
    input::placeholder { color: #aeaeae; opacity: 1; }
    input::-webkit-search-cancel-button { display: none; }
    #submit, #close { flex: none; width: 42px; height: 46px; font-size: 22px; }
    #close { color: #c2c2c2; }
    #close:hover { color: #e5c77a; }
    .song {
      margin: 0;
      overflow-wrap: anywhere;
      padding-block: 8px;
      font-size: 16px;
    }
    ul { list-style: none; padding: 0; margin: 14px 0 0; }
    li { border-bottom: 1px solid #292929; }
    li button {
      display: block;
      width: 100%;
      text-align: left;
      line-height: 1.35;
      padding: 11px 2px 10px 0;
      overflow-wrap: anywhere;
    }
    li span {
      display: block;
      margin-top: 2px;
      color: #aaa;
      font-size: 12px;
    }
    [role=status] { margin: 12px 0; color: #aaa; font-size: 13px; }
    [role=status]:empty { display: none; }
    .text-action { min-height: 44px; text-decoration: underline; text-underline-offset: 4px; }
    iframe { display: block; width: 100%; height: 175px; margin-top: 14px; border: 0; }
    @media (prefers-reduced-motion: no-preference) {
      #panel:not([hidden]) .sheet { animation: reveal 160ms ease-out; }
      @keyframes reveal { from { opacity: 0; transform: translateY(4px); } }
    }
  </style>
  <div id="controls">
    <button id="open" type="button" aria-controls="panel" aria-expanded="false"></button>
    <button id="toggle-player" type="button" aria-controls="panel" aria-expanded="false" hidden></button>
    <button id="end" type="button" hidden>结束 / End</button>
  </div>
  <section id="panel" aria-label="选歌 / Choose music" hidden>
    <div class="sheet sheet-bar">
      <div class="sheet-body">
        <form id="search" role="search">
          <div class="line">
            <input type="search" placeholder="歌名或歌手 / Song or artist" aria-label="歌名或歌手 / Song or artist" autocomplete="off" maxlength="120" aria-controls="song-keyboard" aria-expanded="false">
            <button id="submit" type="submit" aria-label="搜索 / Search">↵</button>
          </div>
          <p role="status"></p>
          <ul aria-label="歌曲 / Songs"></ul>
          <div id="song-keyboard" aria-label="选歌键盘 / Song search keyboard" hidden></div>
        </form>
        <section id="player" aria-label="播放 / Playback" hidden>
          <div class="line"><p class="song"></p></div>
          <p role="status"></p>
          <div id="player-slot"></div>
          <button type="button" id="reload" class="text-action" hidden>重新载入 / Reload</button>
        </section>
      </div>
      <button id="close" type="button" aria-label="关闭 / Close">×</button>
    </div>
  </section>`;

  const open = root.querySelector("#open");
  const togglePlayer = root.querySelector("#toggle-player");
  const reload = root.querySelector("#reload");
  const end = root.querySelector("#end");
  const panel = root.querySelector("#panel");
  const search = root.querySelector("#search");
  const input = search.querySelector("input");
  const keyboard = mountSongKeyboard(root.querySelector("#song-keyboard"), input, () => search.requestSubmit());
  const results = search.querySelector("ul");
  const searchStatus = search.querySelector("[role=status]");
  const playerView = root.querySelector("#player");
  const songLine = playerView.querySelector("p");
  const songHeader = songLine.parentElement;
  const playerStatus = playerView.querySelector("[role=status]");
  const playerSlot = root.querySelector("#player-slot");
  const cache = new Map();
  let current;
  let request;
  let searchTimer;
  let playbackTask = Promise.resolve();
  let stopPlayback;
  let localMusic = false;
  let loadTimer;

  function updateControls() {
    const viewingPlayer = !panel.hidden && !playerView.hidden;
    open.hidden = localMusic;
    open.textContent = current ? "换歌 / Change song" : "选歌 / Music";
    open.setAttribute("aria-expanded", String(!panel.hidden && !search.hidden));
    togglePlayer.hidden = !current || localMusic;
    togglePlayer.textContent = viewingPlayer ? "收起 / Hide" : "播放器 / Player";
    togglePlayer.setAttribute("aria-expanded", String(viewingPlayer));
    end.hidden = !current && !localMusic;
  }

  function showView(view) {
    search.hidden = view !== search;
    playerView.hidden = view !== playerView;
    panel.hidden = false;
    updateControls();
    panel.scrollTop = 0;
    if (view === search) input.focus();
    else {
      keyboard.hide();
      root.querySelector("#close").focus();
    }
  }

  function closePanel() {
    keyboard.hide();
    clearTimeout(searchTimer);
    request?.abort();
    request = undefined;
    searchStatus.textContent = "";
    panel.hidden = true;
    updateControls();
  }

  function dismiss() {
    const returnTo = current && !playerView.hidden ? togglePlayer : open;
    closePanel();
    returnTo.focus();
  }

  function clearPlayer() {
    clearTimeout(loadTimer);
    reload.hidden = true;
    reload.onclick = null;
    const stop = stopPlayback;
    stopPlayback = undefined;
    playerSlot.replaceChildren();
    if (stop) playbackTask = playbackTask.catch(() => {}).then(stop).catch(console.warn);
    return playbackTask;
  }

  function stopSong() {
    current = undefined;
    clearPlayer();
    if (!playerView.hidden) closePanel();
    updateControls();
  }

  function endSong() {
    stopSong();
    share?.finish();
  }

  function showAction(label, run) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "text-action";
    button.textContent = label;
    button.onclick = run;
    playerSlot.replaceChildren(button);
    return button;
  }

  function mountEmbed(item) {
    const url = new URL(item.url);
    url.hostname = "embed.music.apple.com";
    const frame = document.createElement("iframe");
    frame.title = "Apple Music · " + item.name;
    frame.allow = "autoplay; encrypted-media; storage-access";
    item.frame = frame;
    item.loaded = false;
    item.interacted = false;
    item.signalSince = undefined;
    songHeader.hidden = true;
    playerStatus.textContent = "正在载入播放器… / Loading player…";
    frame.onload = () => {
      if (current !== item || item.frame !== frame || item.started) return;
      item.loaded = true;
      playerStatus.textContent = "点击播放键 / Press play";
      if (!share) clearTimeout(loadTimer);
    };
    clearTimeout(loadTimer);
    reload.hidden = true;
    reload.onclick = () => {
      if (current === item) mountEmbed(item);
    };
    loadTimer = setTimeout(() => {
      if (current === item && item.frame === frame && !item.started) reload.hidden = false;
    }, 12000);
    frame.src = url.href;
    playerSlot.replaceChildren(frame);
  }

  async function mountNative(item) {
    const player = await getApplePlayer();
    if (current !== item) return;
    const { Events, PlaybackStates } = globalThis.MusicKit;
    let heardPlayback = false;
    const stateChanged = () => {
      if (current !== item) return;
      if (player.isPlaying && item.queueReady) {
        item.nativePlaying = true;
        heardPlayback = true;
        if (!share && !playerView.hidden) closePanel();
      }
      if (heardPlayback && [PlaybackStates.ended, PlaybackStates.completed].includes(player.playbackState)) endSong();
    };
    player.addEventListener(Events.playbackStateDidChange, stateChanged);
    stopPlayback = () => {
      player.removeEventListener(Events.playbackStateDidChange, stateChanged);
      return player.stop();
    };

    async function play() {
      if (current !== item) return;
      playerSlot.querySelector("button")?.setAttribute("disabled", "");
      playerStatus.textContent = "正在播放…";
      try {
        if (!player.isAuthorized) await player.authorize();
        if (current !== item) return;
        const action = playbackTask.catch(() => {}).then(async () => {
          if (current !== item) return;
          await player.setQueue({ song: item.id });
          if (current !== item) return;
          item.queueReady = true;
          try {
            const volumeControl = "volume" in player ? player : player.player;
            if (volumeControl && "volume" in volumeControl) volumeControl.volume = CONFIG.musicVolume;
          } catch (error) {
            console.warn("Could not set Apple Music volume", error);
          }
          await player.play();
          stateChanged();
        });
        playbackTask = action;
        await action;
        if (current === item) playerStatus.textContent = "";
      } catch {
        if (current !== item) return;
        playerStatus.textContent = "Apple Music 暂未能播放这首歌。";
        showAction("重试 / Retry", play);
      }
    }

    if (player.isAuthorized) void play();
    else {
      playerStatus.textContent = "";
      showAction("登录并播放 / Sign in & play", play).focus();
    }
  }

  // Shared tab audio also includes the artwork and the previous song's tail.
  // A level alone cannot tell us that this particular player has been used.
  function confirmPlayback(item, db) {
    if (item !== current || item.started) return false;
    if (item.loaded && root.activeElement === item.frame) item.interacted = true;
    if (!item.nativePlaying && !item.interacted) return false;
    if (db <= -80) {
      item.signalSince = undefined;
      return false;
    }
    const now = performance.now();
    item.signalSince ??= now;
    if (now - item.signalSince < 600) return false;

    item.started = true;
    clearTimeout(loadTimer);
    reload.hidden = true;
    playerStatus.textContent = "";
    if (!playerView.hidden && !panel.hidden) closePanel();
    return true;
  }

  async function start(item) {
    playerSlot.replaceChildren();
    songHeader.hidden = false;
    playerStatus.textContent = share && !share.connected() ?
      "请共享当前作品标签页的音频。" : "载入中…";
    try {
      // Chrome's chooser must be opened from the song-selection click.
      await share?.connect();
      await playbackTask.catch(() => {});
      if (current !== item) return;
      if (share) await share.play(db => confirmPlayback(item, db));
      if (current !== item) return;
      if (hasMusicKit) {
        try {
          await mountNative(item);
          return;
        } catch (error) {
          console.warn(error);
          if (current !== item) return;
        }
      }
      mountEmbed(item);
    } catch (error) {
      if (current !== item) return;
      playerStatus.textContent = error.message || "无法开始播放。";
      showAction("重试 / Retry", () => void start(item)).focus();
    }
  }

  function choose(track) {
    clearPlayer();
    const item = {
      id: String(track.trackId),
      name: track.trackName,
      artist: track.artistName,
      url: track.trackViewUrl,
    };
    current = item;
    share?.select?.();
    clearTimeout(searchTimer);
    request?.abort();
    request = undefined;
    songLine.textContent = item.name + " · " + item.artist;
    showView(playerView);
    void start(item);
  }

  function renderTracks(tracks) {
    results.replaceChildren();
    for (const track of tracks) {
      const row = document.createElement("li");
      const button = document.createElement("button");
      const artist = document.createElement("span");
      button.type = "button";
      button.textContent = track.trackName;
      artist.textContent = track.artistName;
      button.append(artist);
      button.onclick = () => choose(track);
      row.append(button);
      results.append(row);
    }
  }

  async function searchCatalog() {
    clearTimeout(searchTimer);
    request?.abort();
    const term = input.value.trim();
    if (!term) {
      renderTracks([]);
      searchStatus.textContent = "";
      return;
    }

    const currentRequest = new AbortController();
    request = currentRequest;
    const timeout = setTimeout(() => currentRequest.abort("timeout"), 15000);
    searchStatus.textContent = "搜索中…";
    results.replaceChildren();
    try {
      const key = term.toLocaleLowerCase();
      const tracks = cache.get(key) ?? await findTracks(term, currentRequest.signal);
      if (request !== currentRequest || currentRequest.signal.aborted) return;
      if (tracks.length) {
        if (cache.size >= 40) cache.delete(cache.keys().next().value);
        cache.set(key, tracks);
      }
      renderTracks(tracks);
      searchStatus.textContent = tracks.length ? "" : "未找到歌曲 / No songs found";
    } catch {
      if (request === currentRequest && (!currentRequest.signal.aborted || currentRequest.signal.reason === "timeout")) {
        searchStatus.textContent = "搜索失败，请重试。";
      }
    } finally {
      clearTimeout(timeout);
      if (request === currentRequest) request = undefined;
    }
  }

  function queueSearch(event) {
    if (event.isComposing) return;
    clearTimeout(searchTimer);
    request?.abort();
    request = undefined;
    results.replaceChildren();
    searchStatus.textContent = "";
    if (input.value.trim()) searchTimer = setTimeout(searchCatalog, 360);
  }

  open.onclick = () => {
    if (!panel.hidden && !search.hidden) {
      dismiss();
      return;
    }
    showView(search);
    if (input.value.trim() && !results.children.length) void searchCatalog();
  };
  togglePlayer.onclick = () => {
    if (!current) return;
    if (!panel.hidden && !playerView.hidden) dismiss();
    else showView(playerView);
  };
  end.onclick = () => {
    endSong();
    open.focus();
  };
  root.querySelector("#close").onclick = dismiss;
  root.addEventListener("keydown", event => {
    if (event.key !== "Escape" || panel.hidden) return;
    event.preventDefault();
    dismiss();
  });
  document.addEventListener("pointerdown", event => {
    if (!panel.hidden && !event.composedPath().includes(host) && playerView.hidden) closePanel();
  });
  search.addEventListener("submit", event => {
    event.preventDefault();
    keyboard.commit();
    void searchCatalog();
  });
  input.addEventListener("input", queueSearch);
  input.addEventListener("compositionend", queueSearch);

  updateControls();
  return {
    stopSong,
    disconnected() {
      const showNotice = Boolean(current);
      stopSong();
      if (showNotice) {
        showView(search);
        searchStatus.textContent = "音频共享已断开，重新选歌即可连接。";
      }
    },
    show(enabled, { local = false } = {}) {
      localMusic = local;
      host.hidden = !enabled;
      if (!enabled) {
        stopSong();
        closePanel();
      }
      updateControls();
    },
  };
}

async function findTracks(term, signal) {
  let groups;
  if (hasMusicKit) {
    const player = await getApplePlayer();
    const storefront = player.storefrontId || "us";
    const response = await player.api.music("/v1/catalog/" + storefront + "/search", { term, types: "songs", limit: 25 });
    groups = [(response.data?.results?.songs?.data ?? []).map(song => ({
      trackId: song.id,
      trackName: song.attributes.name,
      artistName: song.attributes.artistName,
      trackViewUrl: song.attributes.url,
    }))];
  } else {
    const storefronts = /[一-鿿]/u.test(term) ? ["TW", "HK", "US", "CN"] :
      /[ぁ-ヿ]/u.test(term) ? ["JP", "US", "GB", "TW"] :
      /[가-힣]/u.test(term) ? ["KR", "US", "JP", "GB"] : ["US", "GB", "JP", "TW"];
    const responses = await Promise.allSettled(storefronts.map(async country => {
      const query = new URLSearchParams({ term, country, media: "music", entity: "song", limit: "50" });
      const response = await fetch("https://itunes.apple.com/search?" + query, { signal, credentials: "omit" });
      if (!response.ok) throw Error("Search unavailable");
      return (await response.json()).results;
    }));
    signal.throwIfAborted();
    groups = responses.flatMap(response => response.status === "fulfilled" ? [response.value] : []);
    if (!groups.length) throw Error("Search unavailable");
  }

  const seen = new Set();
  const tracks = [];
  for (let i = 0; i < 50; i++) {
    for (const group of groups) {
      const track = group[i];
      if (!track?.trackName || !/^https:\/\/music\.apple\.com\//.test(track.trackViewUrl)) continue;
      const key = [track.artistName, track.trackName, track.collectionName].join("|").normalize("NFKC").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      tracks.push(track);
    }
  }
  return tracks;
}

