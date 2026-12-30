/* 共享笔记 · 手机端
   接口、token、权限判定与 PC 端（traditional-search.js）完全一致，只换了排版和交互。
   视觉与交互照 客服助手手机原型；PC 端资源不受影响。 */
(function () {
  "use strict";

  var TOKEN_KEY = "ts-kb-manage-token-v1";
  var token = "";
  try { token = localStorage.getItem(TOKEN_KEY) || ""; } catch (e) { /* 隐私模式 */ }
  var byId = function (id) { return document.getElementById(id); };

  var PAGE = 20;
  var MAX_FILES = 5;
  var MAX_BYTES = 20 * 1024 * 1024;
  var BLOCKED_EXT = /\.(exe|msi|bat|cmd|com|scr|ps1|sh|app|dmg|pkg|jar|js|mjs|cjs|vbs)$/i;

  var state = {
    items: [], types: [], rendered: 0, offset: 0, hasMore: false, loading: false,
    type: "全部", query: "", accountId: "", canPublish: false,
    viewed: {}, justPosted: "", loadError: ""
  };

  /* 时间筛选：preset = all | today | 7d | month | custom */
  var filter = { preset: "all", from: "", to: "", fromDate: null, toDate: null };

  /* ══════════ 接口 ══════════ */
  async function api(path, options) {
    var response = await fetch("/api/manage/traditional-search" + path, Object.assign({}, options, {
      headers: Object.assign({
        Authorization: "Bearer " + token,
        Accept: "application/json"
      }, options && options.body ? { "Content-Type": "application/json" } : {},
        (options && options.headers) || {})
    }));
    var payload = await response.json().catch(function () { return {}; });
    if (!response.ok || !payload.ok) {
      throw new Error((payload.error && payload.error.message) || ("请求失败（" + response.status + "）"));
    }
    return payload.data;
  }
  function report(error) { toast((error && error.message) || "出错了，稍后再试"); }

  var toastTimer = 0;
  function toast(message) {
    var node = byId("toast");
    node.textContent = message;
    node.classList.add("on");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { node.classList.remove("on"); }, 2000);
  }

  /* ══════════ 小工具 ══════════ */
  function pad(n) { return n < 10 ? "0" + n : String(n); }
  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c];
    });
  }
  function todayStart(date) {
    var d = new Date(date || Date.now());
    d.setHours(0, 0, 0, 0);
    return d;
  }
  function isoOf(date) {
    return date.getFullYear() + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate());
  }
  function fmtShort(iso) {
    if (!iso) return "";
    var parts = String(iso).split("-");
    return parts.length === 3 ? parts[1] + "/" + parts[2] : iso;
  }
  function fmtDate(iso) {
    if (!iso) return "yyyy/mm/dd";
    var parts = String(iso).split("-");
    return parts.length === 3 ? parts[0] + "/" + parts[1] + "/" + parts[2] : iso;
  }
  function formatBytes(size) {
    var value = Number(size || 0);
    if (value >= 1048576) return (value / 1048576).toFixed(1) + "MB";
    return Math.max(1, Math.round(value / 1024)) + "KB";
  }
  function formatTime(value) {
    var date = new Date(value);
    if (isNaN(date.getTime())) return "";
    var now = new Date();
    var clock = pad(date.getHours()) + ":" + pad(date.getMinutes());
    if (date.toDateString() === now.toDateString()) return "今天 " + clock;
    if (date.toDateString() === new Date(now.getTime() - 864e5).toDateString()) return "昨天 " + clock;
    if (date.getFullYear() === now.getFullYear()) return (date.getMonth() + 1) + "月" + date.getDate() + "日 " + clock;
    return date.getFullYear() + "/" + (date.getMonth() + 1) + "/" + date.getDate();
  }

  /* 一条笔记可以有多个分类：type 是主分类，正文里额外的 #分类 也算 */
  function typesOf(item) {
    var list = [];
    if (item && item.type) list.push(item.type);
    var tokens = String((item && item.content) || "").match(/#([^\s#]+)/g) || [];
    tokens.forEach(function (token) {
      var name = token.slice(1);
      if (list.indexOf(name) < 0) list.push(name);
    });
    return list;
  }

  /* 正文：把分类标记和附件标记从展示里摘掉（它们另有位置） */
  function displayBody(item) {
    var text = String((item && item.content) || "");
    typesOf(item).forEach(function (name) { text = text.split("#" + name).join(" "); });
    text = text.replace(/\/files\/[^\s\n]+/g, " ");
    return text.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  }

  var URL_RE = /((?:https?:\/\/|www\.)[^\s<]+|[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:cn|com|net|org)(?:\/[^\s<]*)?)/gi;
  function fillBody(node, text) {
    var cursor = 0;
    var match;
    URL_RE.lastIndex = 0;
    while ((match = URL_RE.exec(text)) !== null) {
      if (match.index > cursor) node.append(document.createTextNode(text.slice(cursor, match.index)));
      var url = /^https?:\/\//i.test(match[0]) ? match[0] : "https://" + match[0];
      var link = document.createElement("button");
      link.type = "button"; link.className = "lnk"; link.dataset.url = url; link.textContent = match[0];
      node.append(link);
      cursor = match.index + match[0].length;
    }
    if (cursor < text.length) node.append(document.createTextNode(text.slice(cursor)));
  }

  /* ══════════ 卡片 ══════════ */
  function findItem(id) {
    if (!id) return null;
    for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) return state.items[i];
    return null;
  }

  function renderCard(item) {
    var card = document.createElement("article");
    card.className = "item" + (item.status === "disabled" ? " is-disabled" : "");
    card.dataset.id = item.id;

    var meta = document.createElement("div");
    meta.className = "item-meta";
    var time = document.createElement("span");
    time.className = "item-time";
    time.textContent = formatTime(item.updatedAt || item.createdAt);
    meta.append(time);

    var actions = document.createElement("div");
    actions.className = "item-actions";
    var copy = document.createElement("button");
    copy.type = "button"; copy.className = "item-btn"; copy.dataset.action = "copy"; copy.textContent = "copy";
    copy.setAttribute("aria-label", "复制全文");
    actions.append(copy);
    meta.append(actions);
    card.append(meta);

    var tags = document.createElement("div");
    tags.className = "item-tags";
    typesOf(item).forEach(function (name) {
      var tag = document.createElement("span");
      tag.className = "item-tag";
      tag.textContent = "#" + name;
      tags.append(tag);
    });
    if (tags.children.length) card.append(tags);

    var body = document.createElement("p");
    body.className = "item-body";
    fillBody(body, displayBody(item));
    card.append(body);

    var detail = document.createElement("button");
    detail.type = "button"; detail.className = "item-detail"; detail.dataset.action = "expand"; detail.textContent = "详情";
    card.append(detail);

    if (item.attachments && item.attachments.length) {
      var wrap = document.createElement("div");
      wrap.className = "item-attach";
      item.attachments.forEach(function (file) {
        var button = document.createElement("button");
        button.type = "button";
        button.dataset.action = "download";
        button.dataset.fileId = file.id;
        button.textContent = file.name + " · " + formatBytes(file.size);
        wrap.append(button);
      });
      card.append(wrap);
    }

    if (!state.viewed[item.id]) {
      state.viewed[item.id] = true;
      api("/items/" + encodeURIComponent(item.id) + "/view", { method: "POST", body: "{}" }).catch(function () {});
    }
    return card;
  }

  /* 三行装不下才显示「详情」 */
  function fitClamp(scope) {
    (scope || byId("feedInner")).querySelectorAll(".item").forEach(function (card) {
      if (card.classList.contains("open")) { card.classList.add("has-more"); return; }
      var body = card.querySelector(".item-body");
      if (!body) return;
      card.classList.toggle("has-more", body.scrollHeight - body.clientHeight > 1);
    });
  }

  /* ══════════ 列表 ══════════ */
  function filterActive() { return Boolean(filter.fromDate || filter.toDate); }

  function visibleItems() {
    if (!filterActive()) return state.items;
    return state.items.filter(function (item) {
      var at = Date.parse(item.createdAt || item.updatedAt || "") || 0;
      if (filter.fromDate && at < filter.fromDate.getTime()) return false;
      if (filter.toDate && at > filter.toDate.getTime()) return false;
      return true;
    });
  }

  function pinJustPosted() {
    if (!state.justPosted) return;
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === state.justPosted) {
        if (i > 0) state.items.unshift(state.items.splice(i, 1)[0]);
        return;
      }
    }
  }

  function renderFeed(reset) {
    var box = byId("feedInner");
    if (reset) { box.textContent = ""; state.rendered = 0; }
    var list = visibleItems();
    if (!list.length) {
      box.textContent = "";
      var empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = state.loadError
        ? "暂时连不上共享笔记：" + state.loadError + "。稍后下拉刷新重试。"
        : (state.query
          ? "没找到，换个说法试试。"
          : (filterActive() ? "这个时间段没有笔记，换个日期试试。" : (state.type === "全部" ? "还没有笔记。" : "这个分类下还没有笔记。")));
      box.append(empty);
      state.rendered = 0;
      byId("feedEnd").textContent = "";
      return;
    }
    list.slice(state.rendered).forEach(function (item) { box.append(renderCard(item)); });
    state.rendered = list.length;
    requestAnimationFrame(function () { fitClamp(box); });
    byId("feedEnd").textContent = state.hasMore ? "下拉继续加载" : "已经到底了";
  }

  function renderResults() {
    var box = byId("results");
    if (!box || !searchOpen()) return;
    var list = visibleItems();
    box.textContent = "";
    if (!list.length) {
      var empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = state.query ? "没找到。换个说法，或者把这条直接记下来。" : "还没有内容。";
      box.append(empty);
      return;
    }
    list.forEach(function (item) {
      var card = renderCard(item);
      card.classList.add("in-search");
      box.append(card);
    });
    requestAnimationFrame(function () { fitClamp(box); });
  }

  function renderTabs() {
    var row = byId("tabrow");
    row.textContent = "";
    if (!searchOpen()) return;
    var counts = {};
    state.items.forEach(function (item) {
      typesOf(item).forEach(function (name) { counts[name] = (counts[name] || 0) + 1; });
    });
    var names = ["全部"].concat(state.types.map(function (item) { return item.name; }));
    names.forEach(function (name) {
      var tab = document.createElement("button");
      tab.type = "button"; tab.className = "tabitem"; tab.dataset.type = name;
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-selected", String(state.type === name));
      tab.append(document.createTextNode(name));
      var count = document.createElement("span");
      count.className = "c";
      count.textContent = String(name === "全部" ? state.items.length : (counts[name] || 0));
      tab.append(count);
      row.append(tab);
    });
  }

  function renderAll(reset) {
    renderFeed(reset);
    renderResults();
    renderTabs();
  }

  /* ══════════ 加载 ══════════ */
  // 列表接口的 types 是按热度排好的；分类管理用的 GET /types 是创建顺序。
  // 所以 /types 的响应不回写 state.types，只把本地还不认识的分类追加到末尾，避免顺序被打回原始序。
  function absorbTypes(items, extraNames) {
    var known = {};
    state.types.forEach(function (item) { known[item.name] = true; });
    var appended = [];
    (items || []).forEach(function (item) {
      if (!item || !item.name || known[item.name]) return;
      known[item.name] = true;
      appended.push(item);
    });
    (extraNames || []).forEach(function (name) {
      if (!name || known[name]) return;
      known[name] = true;
      appended.push({ id: "local:" + name, name: name, status: "active", builtIn: false });
    });
    if (appended.length) state.types = state.types.concat(appended);
  }

  function applyMeta(data) {
    if (Array.isArray(data.types) && data.types.length) state.types = data.types;
    state.accountId = data.accountId || state.accountId;
    state.canPublish = Boolean(data.canPublish);
    renderTypeChips();
  }

  function appendUnique(batch) {
    var ids = {};
    state.items.forEach(function (item) { ids[item.id] = true; });
    batch.forEach(function (item) {
      if (ids[item.id]) return;
      ids[item.id] = true;
      state.items.push(item);
    });
  }

  async function loadItems(reset) {
    if (state.loading) {
      if (reset) state.needReset = true;
      return;
    }
    state.loading = true;
    if (reset) {
      state.items = [];
      state.offset = 0;
      state.hasMore = true;
      state.rendered = 0;
    }
    try {
      var pages = 0;
      state.loadError = "";
      while (true) {
        var params = new URLSearchParams({
          q: state.query, type: state.type, offset: String(state.offset), limit: String(PAGE)
        });
        var data = await api("?" + params);
        applyMeta(data);
        var batch = data.items || [];
        appendUnique(batch);
        state.offset += batch.length;
        state.hasMore = Boolean(data.hasMore) && batch.length > 0;
        pages += 1;
        /* 时间筛选由本机按已加载内容筛：筛选开着就多翻几页，别让用户空着 */
        if (!filterActive() || !state.hasMore || pages >= 6) break;
      }
      pinJustPosted();
      renderAll(reset);
    } catch (error) {
      state.hasMore = false;
      state.loadError = (error && error.message) || "网络异常";
      report(error);
      if (reset) { state.items = []; renderAll(true); }
    } finally {
      state.loading = false;
      if (state.needReset) { state.needReset = false; loadItems(true).catch(report); }
    }
  }

  function maybeLoadMore(container) {
    if (!state.hasMore || state.loading) return;
    if (container.scrollTop + container.clientHeight >= container.scrollHeight - 160) {
      loadItems(false).catch(report);
    }
  }

  /* ══════════ 单条动作 ══════════ */
  function copyTextOf(item) {
    var text = displayBody(item) || item.title || "";
    if (item.attachments && item.attachments.length) {
      text += "\n" + item.attachments.map(function (file) {
        return file.name + "：" + location.origin + file.url;
      }).join("\n");
    }
    return text;
  }

  async function copyItem(item) {
    var text = copyTextOf(item);
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      var area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed"; area.style.opacity = "0";
      document.body.append(area); area.select();
      try { document.execCommand("copy"); } catch (e) { /* 忽略 */ }
      area.remove();
    }
    toast("已复制");
    api("/items/" + encodeURIComponent(item.id) + "/copy", { method: "POST", body: "{}" }).catch(function () {});
  }

  async function downloadAttachment(fileId) {
    var data = await api("/files/" + encodeURIComponent(fileId) + "/download");
    var binary = atob(String(data.base64 || ""));
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    var blob = new Blob([bytes], { type: (data.file && data.file.mimeType) || "application/octet-stream" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = (data.file && data.file.name) || "附件";
    document.body.append(link); link.click(); link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    toast("已开始下载");
  }

  function toggleDetail(card, button) {
    var open = card.classList.toggle("open");
    button.textContent = open ? "收起" : "详情";
    if (open) card.classList.add("has-more");
  }

  function bindCardBox(box) {
    if (!box || box.__bound) return;
    box.__bound = true;
    box.addEventListener("click", function (event) {
      var link = event.target.closest("[data-url]");
      if (link) {
        event.preventDefault();
        event.stopPropagation();
        openWeb(link.dataset.url);
        return;
      }
      var button = event.target.closest("button[data-action]");
      if (!button) return;
      var card = button.closest(".item");
      var item = findItem(card && card.dataset.id);
      if (!item) return;
      var action = button.dataset.action;
      if (action === "copy") copyItem(item).catch(report);
      else if (action === "expand") toggleDetail(card, button);
      else if (action === "download") downloadAttachment(button.dataset.fileId).catch(report);
    });
  }

  /* ══════════ 全屏内嵌浏览器 ══════════ */
  var wvTimer = 0;
  function openWeb(url) {
    var full = /^https?:\/\//i.test(url) ? url : "https://" + url;
    byId("wvUrl").textContent = full.replace(/^https?:\/\//i, "");
    byId("wvOpen").href = full;
    byId("wvHint").hidden = true;
    var frame = byId("wvFrame");
    frame.__loaded = false;
    frame.src = full;
    clearTimeout(wvTimer);
    wvTimer = setTimeout(function () {
      if (!frame.__loaded) byId("wvHint").hidden = false;
    }, 3500);
    byId("webview").classList.add("on");
    byId("webview").setAttribute("aria-hidden", "false");
  }
  function closeWeb() {
    byId("webview").classList.remove("on");
    byId("webview").setAttribute("aria-hidden", "true");
    clearTimeout(wvTimer);
    setTimeout(function () { byId("wvFrame").src = "about:blank"; }, 260);
  }

  /* ══════════ 分类筛选（「全部」下拉） ══════════ */
  function renderCatPanel() {
    var panel = byId("catPanel");
    panel.textContent = "";
    ["全部"].concat(state.types.map(function (item) { return item.name; })).forEach(function (name) {
      var button = document.createElement("button");
      button.type = "button";
      button.dataset.type = name;
      button.setAttribute("aria-current", String(state.type === name));
      button.append(document.createTextNode(name));
      var count = document.createElement("span");
      count.className = "cnt";
      count.textContent = String(state.items.filter(function (item) {
        return typesOf(item).indexOf(name) >= 0;
      }).length);
      if (name !== "全部") button.append(count);
      panel.append(button);
    });
  }
  function openCat() {
    closeTimePanels();
    renderCatPanel();
    byId("catMask").hidden = false;
    byId("catPanel").hidden = false;
    requestAnimationFrame(function () { byId("catPanel").classList.add("on"); byId("catMask").classList.add("on"); });
    byId("catBtn").setAttribute("aria-expanded", "true");
  }
  function closeCat() {
    byId("catPanel").classList.remove("on");
    byId("catMask").classList.remove("on");
    byId("catPanel").hidden = true;
    byId("catMask").hidden = true;
    byId("catBtn").setAttribute("aria-expanded", "false");
  }
  function selectType(name) {
    state.type = name;
    byId("catNow").textContent = name;
    closeCat();
    loadItems(true).catch(report);
  }

  /* ══════════ 时间筛选 ══════════ */
  var CAL_ICON = '<svg class="ic-cal" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" '
    + 'stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/>'
    + '<path d="M8 3v4M16 3v4M3.5 10h17"/><circle cx="12" cy="14.5" r="1.6" fill="currentColor" stroke="none"/></svg>';

  var panels = [];
  var calTarget = "from";
  var calMonth = new Date();
  calMonth.setDate(1);

  /* 四个快捷按钮：点「不限」回到日历图标，其余三个触发器上显示按钮自己的文字 */
  var TIME_PRESETS = [
    { key: "all", label: "不限" },
    { key: "today", label: "今天" },
    { key: "7d", label: "近 7 天" },
    { key: "month", label: "本月" }
  ];
  function presetLabel(key) {
    for (var i = 0; i < TIME_PRESETS.length; i++) if (TIME_PRESETS[i].key === key) return TIME_PRESETS[i].label;
    return "";
  }

  function timeLabel() {
    var presetText = filter.preset && filter.preset !== "all" ? presetLabel(filter.preset) : "";
    if (presetText) return { has: true, text: presetText, aria: presetText };
    if (filter.from && filter.to) {
      return { has: true, stack: true, from: fmtShort(filter.from), to: fmtShort(filter.to),
        aria: fmtShort(filter.from) + " 至 " + fmtShort(filter.to) };
    }
    if (filter.from) return { has: true, text: fmtShort(filter.from) + " 及后", aria: fmtShort(filter.from) + " 及后" };
    if (filter.to) return { has: true, text: "截止 " + fmtShort(filter.to), aria: "截止 " + fmtShort(filter.to) };
    return { has: false, aria: "按时间筛选" };
  }

  function renderTimeBtns() {
    var label = timeLabel();
    panels.forEach(function (panel) {
      var button = panel.btn;
      if (!button) return;
      button.classList.toggle("stack", Boolean(label.stack));
      button.dataset.has = label.has ? "1" : "0";
      button.innerHTML = label.stack
        ? '<span class="d1">' + esc(label.from) + '</span>'
          + '<span class="arrow" aria-hidden="true">↓</span>'
          + '<span class="d2">' + esc(label.to) + '</span>'
        : (label.has ? '<span class="tb-text">' + esc(label.text) + '</span>' : CAL_ICON);
      button.setAttribute("aria-label", label.has ? "时间：" + label.aria : "按时间筛选");
    });
  }

  function computeRange() {
    var now = new Date();
    if (filter.preset === "today") return { from: todayStart(now), to: null };
    if (filter.preset === "7d") return { from: todayStart(new Date(now.getTime() - 6 * 864e5)), to: null };
    if (filter.preset === "month") return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: null };
    return {
      from: filter.from ? new Date(filter.from + "T00:00:00") : null,
      to: filter.to ? new Date(new Date(filter.to + "T00:00:00").getTime() + 86399999) : null
    };
  }

  function isQuickPreset(key) {
    for (var i = 0; i < TIME_PRESETS.length; i++) {
      if (TIME_PRESETS[i].key === key && key !== "all") return true;
    }
    return false;
  }

  function applyFilter(nextPreset) {
    if (nextPreset) {
      filter.preset = nextPreset;
      if (nextPreset !== "custom") { filter.from = ""; filter.to = ""; }
    } else if (!isQuickPreset(filter.preset)) {
      /* 点「应用」时：快捷按钮选中的状态要留住，只有手动挑过日期才转为自定义 */
      filter.preset = (filter.from || filter.to) ? "custom" : "all";
    }
    var range = computeRange();
    filter.fromDate = range.from;
    filter.toDate = range.to;
    panels.forEach(function (panel) { panel.render(); });
    renderTimeBtns();
    loadItems(true).catch(report);
  }

  function renderCalGrid() {
    var year = calMonth.getFullYear();
    var month = calMonth.getMonth();
    var first = new Date(year, month, 1);
    var startDow = first.getDay();
    var daysInMonth = new Date(year, month + 1, 0).getDate();
    var prevDays = new Date(year, month, 0).getDate();
    var selected = calTarget === "from" ? filter.from : filter.to;
    var today = todayStart();
    var cells = [];

    ["日", "一", "二", "三", "四", "五", "六"].forEach(function (day) {
      cells.push('<span class="cal-dow">' + day + "</span>");
    });
    for (var i = 0; i < startDow; i++) {
      cells.push('<span class="cal-day is-out">' + (prevDays - startDow + i + 1) + "</span>");
    }
    for (var day = 1; day <= daysInMonth; day++) {
      var iso = year + "-" + pad(month + 1) + "-" + pad(day);
      var cls = "cal-day";
      if (new Date(year, month, day).getTime() === today.getTime()) cls += " is-today";
      if (selected === iso) cls += " is-sel";
      cells.push('<button type="button" class="' + cls + '" data-day="' + iso + '">' + day + "</button>");
    }
    var tail = (7 - ((startDow + daysInMonth) % 7)) % 7;
    for (var t = 1; t <= tail; t++) cells.push('<span class="cal-day is-out">' + t + "</span>");
    return cells.join("");
  }

  function renderPanel(panel) {
    panel.presets.forEach(function (button) {
      button.setAttribute("aria-pressed", String(button.dataset.preset === filter.preset));
    });
    panel.fromBtn.textContent = fmtDate(filter.from);
    panel.fromBtn.dataset.filled = filter.from ? "1" : "0";
    panel.toBtn.textContent = fmtDate(filter.to);
    panel.toBtn.dataset.filled = filter.to ? "1" : "0";
    if (!panel.cal.hidden) {
      panel.title.textContent = calMonth.getFullYear() + " 年 " + (calMonth.getMonth() + 1) + " 月";
      panel.grid.innerHTML = renderCalGrid();
      panel.clear.textContent = calTarget === "from" ? "清除起点" : "清除终点";
    }
  }

  function closeTimePanels() {
    panels.forEach(function (panel) {
      panel.host.hidden = true;
      panel.cal.hidden = true;
      panel.btn.setAttribute("aria-expanded", "false");
    });
  }

  function openPanel(panel) {
    if (!byId("catPanel").hidden) closeCat();
    panels.forEach(function (other) {
      if (other === panel) return;
      other.host.hidden = true;
      other.cal.hidden = true;
      other.btn.setAttribute("aria-expanded", "false");
    });
    panel.host.hidden = false;
    panel.btn.setAttribute("aria-expanded", "true");
    renderPanel(panel);
  }
  function closePanel(panel) {
    panel.host.hidden = true;
    panel.btn.setAttribute("aria-expanded", "false");
  }
  function togglePanel(panel) {
    if (panel.host.hidden) openPanel(panel); else closePanel(panel);
  }

  function createTimePanel(host, button) {
    host.className = "timepop";
    host.hidden = true;
    host.innerHTML =
      '<div class="presets">'
      + TIME_PRESETS.map(function (item) {
        return '<button type="button" data-preset="' + item.key + '" aria-pressed="'
          + (item.key === "all" ? "true" : "false") + '">' + item.label + "</button>";
      }).join("")
      + "</div>"
      + '<div class="range">'
      + '<label>起<button type="button" class="datebtn" data-target="from" data-filled="0">yyyy/mm/dd</button></label>'
      + '<label>止<button type="button" class="datebtn" data-target="to" data-filled="0">yyyy/mm/dd</button></label>'
      + "</div>"
      + '<button type="button" class="apply" data-role="apply">应用</button>'
      + '<div class="cal" hidden>'
      + '<div class="cal-head">'
      + '<button type="button" class="cal-nav" data-role="prev" aria-label="上个月">‹</button>'
      + '<span class="cal-title" data-role="title"></span>'
      + '<button type="button" class="cal-nav" data-role="next" aria-label="下个月">›</button>'
      + "</div>"
      + '<div class="cal-grid" data-role="grid"></div>'
      + '<div class="cal-foot">'
      + '<button type="button" data-role="clear">清除</button>'
      + '<button type="button" class="cal-today-btn" data-role="today">今天</button>'
      + "</div></div>";

    var panel = {
      host: host,
      btn: button,
      presets: Array.prototype.slice.call(host.querySelectorAll("[data-preset]")),
      fromBtn: host.querySelector('[data-target="from"]'),
      toBtn: host.querySelector('[data-target="to"]'),
      cal: host.querySelector(".cal"),
      grid: host.querySelector('[data-role="grid"]'),
      title: host.querySelector('[data-role="title"]'),
      clear: host.querySelector('[data-role="clear"]'),
      render: function () { renderPanel(panel); }
    };
    button.__panel = panel;

    host.querySelector(".presets").addEventListener("click", function (event) {
      var target = event.target.closest("[data-preset]");
      if (!target) return;
      applyFilter(target.dataset.preset === "all" ? "all" : target.dataset.preset);
    });

    function openCal(target) {
      calTarget = target;
      var current = target === "from" ? filter.from : filter.to;
      calMonth = current ? new Date(current + "T00:00:00") : new Date();
      calMonth.setDate(1);
      panel.cal.hidden = false;
      renderPanel(panel);
    }
    panel.fromBtn.addEventListener("click", function () { openCal("from"); });
    panel.toBtn.addEventListener("click", function () { openCal("to"); });
    host.querySelector('[data-role="prev"]').addEventListener("click", function () {
      calMonth.setMonth(calMonth.getMonth() - 1);
      renderPanel(panel);
    });
    host.querySelector('[data-role="next"]').addEventListener("click", function () {
      calMonth.setMonth(calMonth.getMonth() + 1);
      renderPanel(panel);
    });
    panel.grid.addEventListener("click", function (event) {
      var day = event.target.closest("[data-day]");
      if (!day) return;
      filter.preset = "custom";
      if (calTarget === "from") filter.from = day.dataset.day; else filter.to = day.dataset.day;
      var other = calTarget === "from" ? filter.to : filter.from;
      if (!other) openCal(calTarget === "from" ? "to" : "from");
      else { panel.cal.hidden = true; panel.render(); }
      if (panel.cal.hidden) panel.render();
    });
    panel.clear.addEventListener("click", function () {
      filter.preset = "custom";
      if (calTarget === "from") filter.from = ""; else filter.to = "";
      panel.render();
    });
    host.querySelector('[data-role="today"]').addEventListener("click", function () {
      var iso = isoOf(new Date());
      filter.preset = "custom";
      if (calTarget === "from") filter.from = iso; else filter.to = iso;
      var other = calTarget === "from" ? filter.to : filter.from;
      if (!other) openCal(calTarget === "from" ? "to" : "from");
      else { panel.cal.hidden = true; panel.render(); }
    });
    host.querySelector('[data-role="apply"]').addEventListener("click", function () {
      panel.cal.hidden = true;
      applyFilter();
      closePanel(panel);
    });

    button.addEventListener("click", function (event) {
      event.stopPropagation();
      togglePanel(panel);
    });
    panels.push(panel);
    return panel;
  }

  /* ══════════ 搜索层 ══════════ */
  function searchOpen() { return byId("searchPanel").classList.contains("on"); }
  function openSearch() {
    byId("searchPanel").classList.add("on");
    byId("searchPanel").setAttribute("aria-hidden", "false");
    renderTabs(); renderResults();
    setTimeout(function () { byId("q").focus(); }, 240);
  }
  function closeSearch() {
    byId("searchPanel").classList.remove("on");
    byId("searchPanel").setAttribute("aria-hidden", "true");
    byId("q").blur();
    if (state.query) {
      state.query = "";
      byId("q").value = "";
      loadItems(true).catch(report);
    }
  }

  /* ══════════ 发布面板 ══════════ */
  var draft = byId("draft");
  var pendingFiles = [];
  var draftType = "";
  var removedKw = {};
  var lastCaret = 0;

  function openSheet() {
    byId("mask").hidden = false;
    byId("sheet").classList.add("on");
    requestAnimationFrame(function () { byId("mask").classList.add("on"); });
    renderTypeChips(); renderKw(); syncPub();
    setTimeout(function () { draft.focus(); }, 220);
  }
  function closeSheet() {
    byId("mask").classList.remove("on");
    byId("sheet").classList.remove("on");
    byId("mask").hidden = true;
    closeHashPop();
  }

  /* ── 分类只允许一个：正文里最多一个 #分类 ── */
  function categoryNames(text) {
    var names = [];
    String(text || "").replace(/#([^\s#]+)/g, function (_, name) {
      if (names.indexOf(name) < 0) names.push(name);
      return " ";
    });
    return names;
  }

  /* 去掉正文里所有 #分类，同时把光标位置换算到新文本上 */
  function stripCategories(text, caret) {
    var out = "";
    var pos = 0;
    var next = typeof caret === "number" ? caret : String(text).length;
    var re = /#([^\s#]+)/g;
    var match;
    while ((match = re.exec(text)) !== null) {
      out += text.slice(pos, match.index);
      var end = match.index + match[0].length;
      if (end <= next) next -= match[0].length;
      else if (match.index < next) next = out.length;
      pos = end;
    }
    out += text.slice(pos);
    if (next > out.length) next = out.length;
    if (next < 0) next = 0;
    return { text: out, caret: next };
  }

  /* 摘标签会留下多余空格，顺手收掉；同时把光标一起挪 */
  function tidySpaces(info) {
    var text = info.text;
    var caret = info.caret;
    var out = "";
    var i = 0;
    while (i < text.length) {
      var ch = text.charAt(i);
      if (ch === " " || ch === "\t") {
        var j = i;
        while (j < text.length && (text.charAt(j) === " " || text.charAt(j) === "\t")) j += 1;
        out += " ";
        if (j <= caret) caret -= (j - i - 1);
        else if (i < caret) caret = out.length;
        i = j;
        continue;
      }
      out += ch;
      i += 1;
    }
    return { text: out, caret: Math.max(0, Math.min(caret, out.length)) };
  }

  /* 「没有内容」＝去掉分类标记之后什么都不剩（附件行算内容） */
  function contentOnly() {
    return stripCategories(draft.value, 0).text
      .replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  }

  function syncPub() {
    var count = contentOnly().replace(/\/files\/[^\s\n]+/g, " ").trim().length;
    byId("count").textContent = count + " 字";
    byId("publish").disabled = false;   /* 不靠灰按钮挡人：点了给提示（跟 PC 一致） */
    renderTypeChips();
  }

  function renderTypeChips() {
    var box = byId("types");
    if (!box) return;
    var current = categoryNames(draft.value)[0] || "";
    var known = state.types.map(function (item) { return item.name; });
    box.textContent = "";
    state.types.forEach(function (item) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "chip";
      chip.dataset.type = item.name;
      chip.textContent = "#" + item.name;
      chip.setAttribute("aria-pressed", String(current === item.name));
      box.append(chip);
    });
    /* 打的是还没建过的分类：给个虚位，点一下就是它 */
    if (current && known.indexOf(current) < 0) {
      var extra = document.createElement("button");
      extra.type = "button";
      extra.className = "chip";
      extra.dataset.type = current;
      extra.textContent = "#" + current;
      extra.setAttribute("aria-pressed", "true");
      box.append(extra);
    }
    draftType = current;
  }

  /* ── 关键词：规则示例（未接模型），可逐个删 ── */
  var KW_LEX = ["东莞仓", "收货", "预约", "放号", "截单", "改单", "退关", "报关", "清关", "入仓", "上架",
    "头程", "尾程", "报价", "运价", "时效", "地址", "对接人", "司机", "车牌", "登记", "旺季",
    "排队", "当天", "第二天", "电话", "仓库", "通单", "客服"];

  function currentKeywords() {
    var text = draft.value.replace(/#[^\s#]+/g, " ").replace(/\/files\/[^\s\n]+/g, " ").trim();
    if (!text) return [];
    var hit = KW_LEX.filter(function (word) {
      return text.indexOf(word) >= 0 && !removedKw[word];
    });
    hit.sort(function (a, b) { return text.indexOf(a) - text.indexOf(b); });
    hit = hit.slice(0, 3);
    if (!hit.length) {
      var segments = text.match(/[\u4e00-\u9fa5]{2,6}/g) || [];
      hit = segments.filter(function (word) { return !removedKw[word]; }).slice(0, 2);
    }
    return hit;
  }

  function renderKw() {
    var wrap = byId("kwWrap");
    var box = byId("kwBox");
    var words = currentKeywords();
    box.textContent = "";
    if (!words.length) { wrap.hidden = true; return; }
    wrap.hidden = false;
    words.forEach(function (word) {
      var chip = document.createElement("span");
      chip.className = "kwchip";
      chip.dataset.kw = word;
      chip.textContent = word;
      var x = document.createElement("span");
      x.className = "x";
      x.setAttribute("aria-hidden", "true");
      x.textContent = "×";
      chip.append(x);
      box.append(chip);
    });
  }

  /* ── 输入 #：框内下拉（继续打字就筛，没有的直接新建） ── */
  var hashQuery = "";
  var hashAnchor = -1;
  var hashActive = 0;

  function renderHashPop() {
    var query = hashQuery.trim();
    var names = state.types.map(function (item) { return item.name; });
    var list = names.filter(function (name) { return !query || name.indexOf(query) >= 0; });
    var exact = list.indexOf(query) >= 0;
    var items = list.map(function (name) { return { name: name, isNew: false }; });
    if (query && !exact) items.push({ name: query, isNew: true });

    var tip = "接着打字就筛，没有的直接新建";
    if (categoryNames(draft.value).filter(function (name) { return name !== hashQuery; }).length) {
      tip = "选一个会替换掉现在的分类（只能有一个）";
    }
    var html = '<div class="hp-tip">' + tip + "</div>";
    if (!items.length) {
      html += '<button type="button" class="hp-item hp-new" data-hp="' + esc(query) + '">新建 #' + esc(query) + "</button>";
    } else {
      html += items.map(function (item, index) {
        var count = state.items.filter(function (note) { return typesOf(note).indexOf(item.name) >= 0; }).length;
        return '<button type="button" class="hp-item' + (item.isNew ? " hp-new" : "") + (index === hashActive ? " is-active" : "")
          + '" data-hp="' + esc(item.name) + '">'
          + (item.isNew ? "新建 #" + esc(item.name) : "#" + esc(item.name))
          + (count ? '<span class="c">' + count + "</span>" : "")
          + "</button>";
      }).join("");
    }
    var pop = byId("hashPop");
    pop.innerHTML = html;
    var active = pop.querySelector(".hp-item.is-active");
    if (active && active.scrollIntoView) active.scrollIntoView({ block: "nearest" });
    if (!pop.hidden) positionHashPop();
  }

  /* textarea 不支持 Range，用镜像元素量出 # 的位置 */
  function measureHashPos() {
    if (hashAnchor < 0) return { x: 0, y: 0, lh: 24 };
    var style = getComputedStyle(draft);
    var mirror = document.createElement("div");
    mirror.style.cssText = "position:fixed;left:-9999px;top:0;visibility:hidden;"
      + "box-sizing:border-box;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;";
    mirror.style.width = draft.clientWidth + "px";
    mirror.style.padding = style.paddingTop + " " + style.paddingRight + " " + style.paddingBottom + " " + style.paddingLeft;
    mirror.style.font = style.font;
    mirror.style.letterSpacing = style.letterSpacing;
    mirror.style.lineHeight = style.lineHeight;
    mirror.textContent = draft.value.slice(0, hashAnchor);
    var mark = document.createElement("span");
    mark.textContent = "#";
    mirror.append(mark);
    document.body.append(mirror);
    var mirrorRect = mirror.getBoundingClientRect();
    var markRect = mark.getBoundingClientRect();
    var box = {
      x: markRect.left - mirrorRect.left,
      y: markRect.top - mirrorRect.top,
      lh: markRect.height || parseFloat(style.lineHeight) || 24
    };
    mirror.remove();
    return box;
  }

  function positionHashPop() {
    var pop = byId("hashPop");
    var wrap = pop.parentElement;
    var pos = measureHashPos();
    var border = 2;
    var left = pos.x + border;
    var maxLeft = Math.max(0, wrap.clientWidth - pop.offsetWidth);
    pop.style.left = Math.max(0, Math.min(left, maxLeft)) + "px";
    var top = border + pos.y + pos.lh + 4;
    pop.style.top = top + "px";
    var room = wrap.clientHeight - top - 4;
    pop.style.maxHeight = (pop.offsetHeight > room ? Math.max(96, room) : Math.round(window.innerHeight * 0.38)) + "px";
  }

  function fitBoxForPop() {
    var need = byId("hashPop").offsetHeight + 10;
    draft.style.paddingBottom = need + "px";
    draft.style.height = "auto";
    draft.style.height = Math.max(128, draft.scrollHeight) + "px";
  }
  function restoreBox() {
    draft.style.paddingBottom = "";
    draft.style.height = "auto";
    draft.style.height = Math.max(128, draft.scrollHeight) + "px";
  }

  function hashOpen() {
    var pop = byId("hashPop");
    return Boolean(pop && !pop.hidden);
  }
  function openHashPop() {
    var pop = byId("hashPop");
    if (!hashOpen()) hashActive = 0;
    pop.hidden = false;
    pop.classList.add("on");
    renderHashPop();
    fitBoxForPop();
    positionHashPop();
  }
  function closeHashPop() {
    var pop = byId("hashPop");
    if (!pop || !hashOpen()) { hashQuery = ""; hashAnchor = -1; return; }
    pop.hidden = true;
    pop.classList.remove("on");
    hashQuery = ""; hashAnchor = -1;
    restoreBox();
  }

  /* 点分类 chip / 选了下拉项：写进输入框，光标落在分类后面。
     分类只要一个：正文里原来有 #分类 就整段换掉，没有才插到光标处。 */
  function commitType(name) {
    if (!name) return;
    var value = draft.value;
    var caret = typeof draft.selectionStart === "number" ? draft.selectionStart : lastCaret;
    if (caret < 0) caret = value.length;
    /* 先摘掉所有 #分类（正在输入的 #xxx 也算），顺便把光标折算到新文本上 */
    var stripped = tidySpaces(stripCategories(value, Math.min(caret, value.length)));
    var text = stripped.text;
    var at = Math.min(stripped.caret, text.length);
    var insert = "#" + name + " ";
    if (at > 0 && !/\s/.test(text.charAt(at - 1))) insert = " " + insert;
    if (at === 0) insert = insert.replace(/^ /, "");
    draft.value = text.slice(0, at) + insert + text.slice(at);

    draftType = name;
    closeHashPop();
    syncPub();          /* 里面会刷分类 chip，正文顺带更新字数 */
    renderKw();

    var next = at + insert.length;
    draft.focus();
    try { draft.setSelectionRange(next, next); } catch (e) { /* 忽略 */ }
    lastCaret = next;
    draft.style.height = "auto";
    draft.style.height = Math.max(128, draft.scrollHeight) + "px";
  }

  function rememberCaret() {
    try { lastCaret = draft.selectionStart; } catch (e) { /* 忽略 */ }
  }

  /* ── 附件：写进正文 /files/文件名，发布时上传 ── */
  function addFiles(files) {
    var skipped = 0;
    files.forEach(function (file) {
      if (pendingFiles.length >= MAX_FILES) { skipped += 1; return; }
      if (file.size > MAX_BYTES || BLOCKED_EXT.test(file.name)) { skipped += 1; return; }
      if (pendingFiles.some(function (entry) { return entry.name === file.name; })) { skipped += 1; return; }
      pendingFiles.push(file);
      var marker = "/files/" + file.name;
      if (draft.value.indexOf(marker) < 0) {
        var separator = draft.value && !/\n$/.test(draft.value) ? "\n" : "";
        draft.value += separator + marker + "\n";
      }
    });
    syncPub();
    draft.style.height = "auto";
    draft.style.height = Math.max(128, draft.scrollHeight) + "px";
    if (skipped) toast("跳过 " + skipped + " 个（最多 " + MAX_FILES + " 个、单个 ≤20MB、不重复）");
  }

  function fileBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result).split(",")[1] || ""); };
      reader.onerror = function () { reject(new Error("读取 " + file.name + " 失败")); };
      reader.readAsDataURL(file);
    });
  }

  async function uploadFile(file) {
    var base64 = await fileBase64(file);
    var data = await api("/files", {
      method: "POST",
      body: JSON.stringify({ file: { name: file.name, mimeType: file.type, size: file.size, base64: base64 } })
    });
    return data.file.id;
  }

  /* 正文里出现的新分类：发布前先建出来（接口只允许管理员建） */
  async function ensureTypes(names) {
    var known = state.types.map(function (item) { return item.name; });
    var out = [];
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      if (known.indexOf(name) >= 0) { out.push(name); continue; }
      try {
        var data = await api("/types", { method: "POST", body: JSON.stringify({ name: name }) });
        if (data && Array.isArray(data.items)) absorbTypes(data.items, [name]);
        known.push(name);
        out.push(name);
      } catch (error) {
        if (/已存在/.test(error.message)) { known.push(name); out.push(name); }
        else toast("分类「" + name + "」没建成：" + error.message);
      }
    }
    renderTypeChips();
    return out;
  }

  function resetComposer() {
    draft.value = "";
    draft.style.height = "128px";
    draft.style.paddingBottom = "";
    draftType = "";
    pendingFiles = [];
    removedKw = {};
    byId("filePicker").value = "";
    renderTypeChips();
    renderKw();
    syncPub();
  }

  async function publish() {
    /* ① 没有内容 → 先说这个（优先级最高，跟 PC 一致） */
    var content = contentOnly();
    if (!content) {
      toast("先写点内容，再发布");
      return;
    }
    /* ② 有内容但没分类 */
    var typeNames = categoryNames(draft.value);
    if (!typeNames.length) {
      toast("先选一个分类，再发布");
      return;
    }

    var button = byId("publish");
    button.disabled = true;
    try {
      /* ③ 把 /files/文件名 抽出来当附件 */
      var fileNames = [];
      var body = content.replace(/\/files\/([^\s\n]+)/g, function (_, name) {
        if (fileNames.indexOf(name) < 0) fileNames.push(name);
        return " ";
      }).replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();

      /* ④ 分类只要一个：正文里多打的也只用第一个，其余不再写进内容 */
      var mainType = typeNames[0];
      var resolved = await ensureTypes([mainType]);
      if (resolved.indexOf(mainType) < 0) throw new Error("分类「" + mainType + "」没建成，换一个再发");

      var attachmentIds = [];
      for (var i = 0; i < fileNames.length && attachmentIds.length < MAX_FILES; i++) {
        var pending = pendingFiles.filter(function (file) { return file.name === fileNames[i]; })[0];
        if (pending) attachmentIds.push(await uploadFile(pending));
      }
      if (!body && !attachmentIds.length) throw new Error("先写点内容，再发布");

      var plain = body || "（附件）";
      var firstLine = (body.split("\n").filter(function (line) { return line.trim(); })[0] || fileNames[0] || "附件").trim();
      var title = firstLine.replace(/^#\s*/, "").slice(0, 50);

      var created = await api("/items", {
        method: "POST",
        body: JSON.stringify({
          title: title,
          type: mainType,
          content: plain,
          keywords: currentKeywords().join("，"),
          attachmentIds: attachmentIds
        })
      });

      state.justPosted = (created && created.item && created.item.id) || "";
      resetComposer();
      closeSheet();
      toast("已发布 · 同事现在就能搜到");
      await loadItems(true);
      byId("feed").scrollTop = 0;
    } catch (error) {
      report(error);
      button.disabled = false;
    }
  }

  /* ══════════ 事件绑定 ══════════ */
  function bindEvents() {
    /* 分类下拉 */
    byId("catBtn").addEventListener("click", function (event) {
      event.stopPropagation();
      if (byId("catPanel").hidden) openCat(); else closeCat();
    });
    byId("catMask").addEventListener("click", closeCat);
    byId("catPanel").addEventListener("click", function (event) {
      var button = event.target.closest("[data-type]");
      if (button) selectType(button.dataset.type);
    });

    /* 时间筛选：首页 + 搜索层两个入口，共用同一份条件 */
    createTimePanel(byId("timePopHome"), byId("timeBtnHome"));
    createTimePanel(byId("timePopSearch"), byId("timeBtnSearch"));
    renderTimeBtns();

    /* 搜索 */
    byId("openSearch").addEventListener("click", openSearch);
    byId("closeSearch").addEventListener("click", closeSearch);
    var queryTimer = 0;
    byId("q").addEventListener("input", function () {
      var value = byId("q").value.trim();
      clearTimeout(queryTimer);
      queryTimer = setTimeout(function () {
        state.query = value;
        loadItems(true).catch(report);
      }, 260);
    });
    byId("q").addEventListener("keydown", function (event) {
      if (event.key !== "Enter") return;
      event.preventDefault();
      clearTimeout(queryTimer);
      state.query = byId("q").value.trim();
      loadItems(true).catch(report);
    });
    byId("tabrow").addEventListener("click", function (event) {
      var tab = event.target.closest("[data-type]");
      if (tab) selectType(tab.dataset.type);
    });

    /* 列表 */
    bindCardBox(byId("feedInner"));
    bindCardBox(byId("results"));
    byId("feed").addEventListener("scroll", function () {
      if (!byId("catPanel").hidden) closeCat();
      maybeLoadMore(byId("feed"));
    });
    var bodyScroller = document.querySelector(".sp-body");
    if (bodyScroller) bodyScroller.addEventListener("scroll", function () { maybeLoadMore(bodyScroller); });

    /* 发布面板 */
    var open = byId("openPublish");
    open.addEventListener("click", openSheet);
    open.addEventListener("keydown", function (event) {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openSheet(); }
    });
    byId("mask").addEventListener("click", closeSheet);
    byId("attach").addEventListener("click", function () { byId("filePicker").click(); });
    byId("filePicker").addEventListener("change", function (event) {
      addFiles(Array.prototype.slice.call(event.target.files || []));
      event.target.value = "";
    });
    byId("types").addEventListener("click", function (event) {
      var chip = event.target.closest("[data-type]");
      if (chip) commitType(chip.dataset.type);
    });
    byId("kwBox").addEventListener("click", function (event) {
      var chip = event.target.closest("[data-kw]");
      if (!chip) return;
      removedKw[chip.dataset.kw] = true;
      renderKw();
    });
    byId("publish").addEventListener("click", function () { closeHashPop(); publish(); });

    /* # 下拉 */
    byId("hashPop").addEventListener("mousedown", function (event) { event.preventDefault(); });
    byId("hashPop").addEventListener("click", function (event) {
      var button = event.target.closest("[data-hp]");
      if (button) commitType(button.dataset.hp);
    });

    draft.addEventListener("keyup", rememberCaret);
    draft.addEventListener("click", rememberCaret);
    draft.addEventListener("paste", function () { setTimeout(rememberCaret, 0); });
    draft.addEventListener("blur", function () { setTimeout(closeHashPop, 160); rememberCaret(); });

    var kwTimer = 0;
    draft.addEventListener("input", function () {
      syncPub();
      clearTimeout(kwTimer);
      kwTimer = setTimeout(renderKw, 160);

      var position = draft.selectionStart;
      var before = draft.value.slice(0, position);
      var match = before.match(/#([^\s#]{0,20})$/);
      if (match) {
        hashAnchor = position - match[0].length;
        if (match[1] !== hashQuery) hashActive = 0;
        hashQuery = match[1];
        openHashPop();
      } else {
        closeHashPop();
      }
    });

    draft.addEventListener("keydown", function (event) {
      var pop = byId("hashPop");
      if (!hashOpen()) return;
      var items = Array.prototype.slice.call(pop.querySelectorAll(".hp-item"));
      if (!items.length) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        hashActive = event.key === "ArrowDown"
          ? (hashActive + 1) % items.length
          : (hashActive - 1 + items.length) % items.length;
        items.forEach(function (element, index) { element.classList.toggle("is-active", index === hashActive); });
        if (items[hashActive].scrollIntoView) items[hashActive].scrollIntoView({ block: "nearest" });
      } else if (event.key === "Enter") {
        event.preventDefault();
        commitType(items[Math.min(hashActive, items.length - 1)].dataset.hp);
      } else if (event.key === " " && hashQuery) {
        event.preventDefault();
        commitType(hashQuery);
      } else if (event.key === "Escape") {
        event.preventDefault();
        closeHashPop();
      }
    });

    /* 内嵌浏览器 */
    byId("wvBack").addEventListener("click", closeWeb);
    byId("wvFrame").addEventListener("load", function () {
      if (this.src && this.src !== "about:blank") {
        this.__loaded = true;
        byId("wvHint").hidden = true;
      }
    });

    /* 点面板外面收起 */
    document.addEventListener("click", function (event) {
      /* 面板里的点击会立刻重绘掉原节点，脱离文档的节点不算「外面」 */
      if (!event.target.isConnected) return;
      if (!byId("catPanel").hidden && !event.target.closest("#catPanel") && !event.target.closest("#catBtn")) closeCat();
      panels.forEach(function (panel) {
        if (panel.host.hidden) return;
        if (panel.host.contains(event.target) || panel.btn.contains(event.target)) return;
        closePanel(panel);
      });
    });
    document.addEventListener("keydown", function (event) {
      if (event.key !== "Escape") return;
      if (byId("webview").classList.contains("on")) { closeWeb(); return; }
      if (byId("sheet").classList.contains("on")) { closeSheet(); return; }
      if (searchOpen()) { closeSearch(); return; }
      if (!byId("catPanel").hidden) { closeCat(); return; }
      var openTime = panels.filter(function (panel) { return !panel.host.hidden; })[0];
      if (openTime) closeTimePanels();
    });

    window.addEventListener("resize", function () { fitClamp(byId("feedInner")); fitClamp(byId("results")); });
  }

  /* ══════════ 启动 ══════════ */
  bindEvents();
  loadItems(true).catch(report);
})();
