const LETTER_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const SYMBOL_ROWS = ["1234567890", ".,!?'-&+@", ":;_/()#"];
const PAGE_SIZE = 4;
const DICTIONARY_URL = new URL("../../data/song-pinyin.json", import.meta.url);

export function mountSongKeyboard(container, input, submit) {
  container.innerHTML = `<style>
  #song-keyboard { margin-block: 8px 9px; }
  #song-keyboard button {
    min-height: 29px;
    border: 1px solid #3a3a37;
    background: #151514;
    border-radius: 2px;
    padding-inline: 4px;
    line-height: 1.15;
  }
  #song-keyboard button:hover { color: #fff; border-color: #cdb477; background: #24231e; }
  #song-keyboard button[aria-pressed="true"] { border-color: #a58f5d; color: #e5c77a; }
  .keyboard-bar, .key-row, .candidate-row, #candidates { display: flex; align-items: stretch; gap: 4px; }
  .keyboard-bar button { min-width: 35px; }
  #hide-keys { margin-inline-start: auto; }
  .key-row { margin-top: 4px; justify-content: center; }
  .key-row button { flex: 0 1 10%; min-width: 0; }
  .key-actions { margin-top: 4px; }
  #space { flex: 1; }
  #erase, #go { min-width: 48px; }
  #go { color: #ead295; }
  #ime { margin-top: 6px; }
  #pinyin { color: #d9c389; display: block; overflow-wrap: anywhere; line-height: 1.25; }
  #candidates { flex: 1; min-width: 0; }
  #candidates button {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  #candidate-note { color: #aaa; font-size: 12px; margin: 2px 0; }
  #candidate-note:empty { display: none; }
</style>
<div class="keyboard-bar" aria-label="输入语言 / Input language">
  <button type="button" id="english" aria-label="English" aria-pressed="true">EN</button>
  <button type="button" id="chinese" aria-label="中文拼音" aria-pressed="false">中</button>
  <button type="button" id="hide-keys" aria-label="收起键盘 / Hide keyboard" title="收起键盘 / Hide keyboard">⌄</button>
</div>
<div id="ime" hidden>
  <output id="pinyin" lang="zh-Latn" aria-label="待选拼音 / Pinyin"></output>
  <div class="candidate-row">
    <button type="button" id="previous" aria-label="上一页候选 / Previous candidates" hidden>‹</button>
    <div id="candidates" aria-label="候选字词 / Candidates" lang="zh"></div>
    <button type="button" id="next" aria-label="下一页候选 / More candidates" hidden>›</button>
  </div>
  <p id="candidate-note" role="status"></p>
</div>
<div id="keys"></div>
<div class="keyboard-bar key-actions">
  <button type="button" id="symbols" aria-label="字母或数字标点 / Letters or symbols">123</button>
  <button type="button" id="space">空格 / Space</button>
  <button type="button" id="erase" aria-label="退格 / Backspace" title="退格 / Backspace">⌫</button>
  <button type="button" id="go" aria-label="搜索 / Search">搜索</button>
</div>`;
  const $ = selector => container.querySelector(selector);
  let chinese = false;
  let symbols = false;
  let pending = "";
  let page = 0;
  let candidates = [];
  let dictionary;
  let loading;
  let failed = false;

  function updateInput(value, remove = false) {
    const from = input.selectionStart ?? input.value.length;
    const to = input.selectionEnd ?? from;
    const previous = remove && from === to ? [...input.value.slice(0, from)].at(-1) : "";
    const start = from - (previous?.length ?? 0);
    const room = input.maxLength < 0 ? value.length : input.maxLength - (input.value.length - (to - start));
    input.setRangeText(value.slice(0, Math.max(0, room)), start, to, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function findCandidates() {
    if (!dictionary || !pending) return [];
    const list = [];
    const seen = new Set();
    for (let length = pending.length; length > 0; length--) {
      const prefix = pending.slice(0, length);
      if (!Object.hasOwn(dictionary, prefix)) continue;
      for (const value of dictionary[prefix]) {
        if (seen.has(value)) continue;
        seen.add(value);
        list.push({ value, length });
      }
    }
    return list;
  }

  function renderCandidates() {
    const composition = $("#ime");
    composition.hidden = !chinese || !pending;
    candidates = findCandidates();
    $("#pinyin").textContent = pending;
    const start = page * PAGE_SIZE;
    const shown = candidates.slice(start, start + PAGE_SIZE);
    const list = $("#candidates");
    list.replaceChildren();
    for (const candidate of shown) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = candidate.value;
      button.title = candidate.value;
      button.onclick = () => choose(candidate);
      list.append(button);
    }
    $("#candidate-note").textContent = shown.length || !pending ? "" :
      loading ? "正在加载拼音…" : failed ? "拼音词库无法加载" : "继续输入拼音";
    $("#previous").hidden = page === 0;
    $("#next").hidden = start + PAGE_SIZE >= candidates.length;
  }

  function loadDictionary() {
    if (dictionary || loading) return;
    failed = false;
    loading = fetch(DICTIONARY_URL).then(response => {
      if (!response.ok) throw Error("Could not load the local pinyin dictionary");
      return response.json();
    }).then(data => {
      dictionary = data.entries;
    }).catch(error => {
      failed = true;
      console.warn(error);
    }).finally(() => {
      loading = undefined;
      renderCandidates();
    });
  }

  function setPending(value) {
    pending = value;
    page = 0;
    renderCandidates();
  }

  function choose(candidate) {
    setPending(pending.slice(candidate.length));
    updateInput(candidate.value);
  }

  function commit() {
    if (!pending) return;
    const exact = candidates.find(candidate => candidate.length === pending.length);
    const value = exact?.value ?? pending;
    setPending("");
    updateInput(value);
  }

  function renderKeys() {
    const rows = symbols ? SYMBOL_ROWS : LETTER_ROWS;
    const keys = $("#keys");
    keys.replaceChildren();
    for (const characters of rows) {
      const row = document.createElement("div");
      row.className = "key-row";
      for (const key of characters) {
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.key = key;
        button.textContent = key;
        button.onclick = () => {
          if (chinese && !symbols) setPending((pending + key).slice(0, 40));
          else {
            commit();
            updateInput(key);
          }
        };
        row.append(button);
      }
      keys.append(row);
    }
    $("#english").setAttribute("aria-pressed", String(!chinese));
    $("#chinese").setAttribute("aria-pressed", String(chinese));
    $("#symbols").textContent = symbols ? "ABC" : "123";
  }

  function switchLanguage(useChinese) {
    if (chinese !== useChinese) commit();
    chinese = useChinese;
    symbols = false;
    if (chinese) loadDictionary();
    renderKeys();
    renderCandidates();
  }

  function hide() {
    setPending("");
    container.hidden = true;
    input.setAttribute("aria-expanded", "false");
  }

  input.addEventListener("click", () => {
    container.hidden = false;
    input.setAttribute("aria-expanded", "true");
    if (chinese) loadDictionary();
  });
  input.addEventListener("input", event => {
    if (event.isTrusted && pending) setPending("");
  });
  container.addEventListener("pointerdown", event => {
    if (event.target.closest("button")) event.preventDefault();
  });
  $("#english").onclick = () => switchLanguage(false);
  $("#chinese").onclick = () => switchLanguage(true);
  $("#symbols").onclick = () => {
    symbols = !symbols;
    renderKeys();
  };
  $("#previous").onclick = () => { page--; renderCandidates(); };
  $("#next").onclick = () => { page++; renderCandidates(); };
  $("#erase").onclick = () => {
    if (pending) setPending(pending.slice(0, -1));
    else updateInput("", true);
  };
  $("#space").onclick = () => {
    if (pending && candidates[0]) choose(candidates[0]);
    else {
      commit();
      updateInput(" ");
    }
  };
  $("#go").onclick = submit;
  $("#hide-keys").onclick = () => {
    commit();
    hide();
    input.focus();
  };

  renderKeys();
  return { hide, commit };
}

