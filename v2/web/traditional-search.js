(function () {
  "use strict";
  const TOKEN_KEY = "ts-kb-manage-token-v1";
  const DEFAULT_TYPES = ["常用链接", "常用语", "常用渠道", "附加地址", "其他"];
  const token = localStorage.getItem(TOKEN_KEY) || "";
  const byId = id => document.getElementById(id);

  const state = {
    view: "all", items: [], types: [], type: "全部", query: "", searchMode: false,
    offset: 0, hasMore: false, mine: false, accountId: "", role: "agent",
    canPublish: false, canManageTypes: false, canViewDisabled: false, canViewStats: false,
    editingId: "", keywords: [], currentKeywords: [], removed: new Set(), attach: [], hashOpen: false, viewed: new Set()
  };

  const feed = byId("feed");
  const draft = byId("draft");
  const composer = byId("composer");
  const composerCollapsed = byId("composerCollapsed");

  /* ───────── API ───────── */
  async function api(path, options) {
    const response = await fetch(`/api/manage/traditional-search${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`, Accept: "application/json",
        ...(options && options.body ? { "Content-Type": "application/json" } : {}),
        ...(options?.headers || {})
      }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw new Error(payload.error?.message || `请求失败（${response.status}）`);
    return payload.data;
  }

  function showToast(message) {
    const node = byId("toast");
    node.textContent = message;
    node.hidden = false;
    clearTimeout(showToast.timer);
    showToast.timer = setTimeout(() => { node.hidden = true; }, 2800);
  }
  function showError(node, message) {
    if (!node) return;
    node.textContent = message || "";
    node.hidden = !message;
  }
  const closeDialog = dialog => { if (dialog && dialog.open) dialog.close(); };

  // 页面内的小输入弹窗，替代原生 prompt()
  function askText({ title, label, value = "", maxlength = 20, confirmText = "确定" }) {
    return new Promise(resolve => {
      const dialog = byId("askDialog");
      const form = byId("askForm");
      const input = byId("askInput");
      byId("askTitle").textContent = title;
      byId("askLabel").textContent = label;
      input.maxLength = maxlength;
      input.value = value;
      form.querySelector('button[type="submit"]').textContent = confirmText;
      let settled = false;
      const finish = result => {
        if (settled) return;
        settled = true;
        form.onsubmit = null;
        dialog.onclose = null;
        if (dialog.open) dialog.close();
        resolve(result);
      };
      form.onsubmit = event => {
        event.preventDefault();
        const text = input.value.trim();
        if (!text) { input.focus(); return; }
        finish(text);
      };
      dialog.onclose = () => finish(null);
      dialog.showModal();
      setTimeout(() => { input.focus(); input.select(); }, 30);
    });
  }

  /* ───────── 文本工具 ───────── */
  function highlight(value) {
    const fragment = document.createDocumentFragment();
    const text = String(value == null ? "" : value);
    const needle = state.query.trim().toLowerCase();
    if (!needle) { fragment.append(document.createTextNode(text)); return fragment; }
    const lower = text.toLowerCase();
    let cursor = 0;
    while (cursor < text.length) {
      const index = lower.indexOf(needle, cursor);
      if (index < 0) { fragment.append(document.createTextNode(text.slice(cursor))); break; }
      if (index > cursor) fragment.append(document.createTextNode(text.slice(cursor, index)));
      const mark = document.createElement("mark");
      mark.textContent = text.slice(index, index + needle.length);
      fragment.append(mark);
      cursor = index + needle.length;
    }
    return fragment;
  }

  function richText(value) {
    const fragment = document.createDocumentFragment();
    String(value || "").split(/(https?:\/\/[^\s]+)/g).forEach(part => {
      if (/^https?:\/\//.test(part)) {
        const link = document.createElement("a");
        link.href = part; link.target = "_blank"; link.rel = "noopener noreferrer";
        link.append(highlight(part));
        fragment.append(link);
      } else fragment.append(highlight(part));
    });
    return fragment;
  }

  function formatBytes(size) {
    const value = Number(size || 0);
    return value >= 1024 * 1024 ? `${(value / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(value / 1024))}KB`;
  }
  function formatTime(value) {
    try {
      const date = new Date(value);
      const now = new Date();
      const sameDay = date.toDateString() === now.toDateString();
      const clock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }).format(date);
      if (sameDay) return `今天 ${clock}`;
      return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit" }).format(date) + ` ${clock}`;
    } catch (_) { return ""; }
  }

  const canEdit = item => item.createdBy === state.accountId || Boolean(state.canManageTypes);

  /* ───────── 卡片 ───────── */
  function renderCard(item) {
    const card = document.createElement("article");
    card.className = `item${item.status === "disabled" ? " is-disabled" : ""}`;
    card.dataset.id = item.id;

    const meta = document.createElement("div");
    meta.className = "item-meta";
    const time = document.createElement("span");
    time.className = "item-time";
    time.textContent = `${formatTime(item.updatedAt)}${item.createdByName ? ` · ${item.createdByName}` : ""}`;
    meta.append(time);

    const actions = document.createElement("div");
    actions.className = "item-actions";
    if (state.canManageTypes) {
      const status = document.createElement("button");
      status.type = "button";
      status.className = `item-btn${item.status === "disabled" ? "" : " danger"}`;
      status.dataset.action = item.status === "disabled" ? "restore" : "disable";
      status.textContent = item.status === "disabled" ? "恢复" : "停用";
      status.title = item.status === "disabled" ? "恢复这条笔记" : "停用这条笔记";
      actions.append(status);
    }
    const copy = document.createElement("button");
    copy.type = "button"; copy.className = "item-btn"; copy.dataset.action = "copy"; copy.textContent = "copy";
    copy.title = "复制全文";
    actions.append(copy);
    meta.append(actions);
    card.append(meta);

    const tag = document.createElement("span");
    tag.className = "item-tag";
    tag.append(highlight(`# ${item.type || "其他"}`));
    card.append(tag);

    const body = document.createElement("p");
    body.className = "item-body";
    body.append(richText(item.content));
    card.append(body);

    // 详情和附件同一行：详情在左，附件靠右
    const foot = document.createElement("div");
    foot.className = "item-foot";

    const detail = document.createElement("button");
    detail.type = "button"; detail.className = "item-detail"; detail.dataset.action = "expand"; detail.textContent = "详情";
    foot.append(detail);

    if (item.attachments && item.attachments.length) {
      const wrap = document.createElement("div");
      wrap.className = "item-attach";
      item.attachments.forEach(file => {
        const download = document.createElement("button");
        download.type = "button"; download.dataset.action = "download"; download.dataset.fileId = file.id;
        download.textContent = `${file.name} · ${formatBytes(file.size)}`;
        wrap.append(download);
      });
      foot.append(wrap);
    }
    card.append(foot);

    if (!state.viewed.has(item.id)) {
      state.viewed.add(item.id);
      api(`/items/${encodeURIComponent(item.id)}/view`, { method: "POST", body: "{}" }).catch(() => {});
    }
    return card;
  }

  function afterRender() {
    // 只有没显示全时才出现「详情」
    feed.querySelectorAll(".item").forEach(card => {
      const body = card.querySelector(".item-body");
      if (!body) return;
      const truncated = body.scrollHeight - body.clientHeight > 2;
      card.classList.toggle("has-more", truncated);
    });
  }

  function renderFeed(append, batch = state.items) {
    if (!append) feed.textContent = "";
    batch.filter(matchesFilter).forEach(item => feed.append(renderCard(item)));
    if (!feed.children.length) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = state.query
        ? "没搜到，换个词试试"
        : filterActive()
          ? "这段时间没有笔记；点时间按钮换一段，或选「不限」"
          : "你还没有发过笔记；想找别人的用右上角搜索";
      feed.append(empty);
    }
    requestAnimationFrame(afterRender);
  }

  // 服务端有两个来源：列表接口的 types 是「按热度排好」的（筛选栏要吃这个顺序），
  // 分类管理用的 GET /types 返回的是「创建顺序」。所以 /types 的响应一律不回写 state.types，
  // 只把本地还不认识的分类追加到末尾，避免打开一次分类管理就把筛选栏顺序打回原始序。
  function absorbTypes(items, extraNames = []) {
    const known = new Set(state.types.map(item => item.name));
    const appended = [];
    (items || []).forEach(item => {
      if (!item || !item.name || known.has(item.name)) return;
      known.add(item.name);
      appended.push(item);
    });
    extraNames.forEach(name => {
      if (!name || known.has(name)) return;
      known.add(name);
      appended.push({ id: `local:${name}`, name, status: "active", builtIn: false });
    });
    if (appended.length) state.types = [...state.types, ...appended];
  }

  /* ───────── 加载 ───────── */
  async function loadItems(append) {
    if (!append) state.offset = 0;
    // 时间筛选是本机按已加载内容筛的：筛选开着就多翻几页，别让用户对着空列表
    let pages = 0;
    let items = [];
    let data = null;
    while (true) {
      const params = new URLSearchParams({
        q: state.query, type: state.type, offset: String(state.offset), limit: "20"
      });
      if (state.view === "disabled") params.set("status", "disabled");
      else if (state.view === "mine" && !state.searchMode) params.set("mine", "1");
      data = await api(`?${params}`);
      const batch = data.items || [];
      items = items.concat(batch);
      state.offset += batch.length;
      state.hasMore = Boolean(data.hasMore) && batch.length > 0;
      pages += 1;
      if (!filterActive() || !state.hasMore || pages >= 6) break;
    }
    state.types = Array.isArray(data.types) && data.types.length
      ? data.types
      : DEFAULT_TYPES.map((name, index) => ({ id: `fallback:${index + 1}`, name, status: "active" }));
    Object.assign(state, {
      role: data.role, accountId: data.accountId, canPublish: data.canPublish,
      canManageTypes: data.canManageTypes, canViewDisabled: data.canViewDisabled,
      canViewStats: data.canViewStats
    });
    // 角色版心：两个管理员才显示左边导航（左 20%，右边内容 4%+10% 留白）
    const shell = document.querySelector(".app-body");
    if (shell) shell.classList.toggle("is-admin", Boolean(state.canManageTypes));

    state.items = append ? [...state.items, ...items] : items;
    byId("navDisabled").hidden = !state.canViewDisabled;
    byId("navTypes").hidden = !state.canManageTypes;
    byId("navStats").hidden = !state.canViewStats;
    byId("composerCollapsed").hidden = !state.canPublish || !["all", "mine"].includes(state.view) || state.searchMode;
    if (!state.editingId) byId("composer").hidden = true;
    byId("loadMore").hidden = !state.hasMore;
    const baseMeta = state.view === "disabled"
      ? `已停用 · ${data.total} 条`
      : state.searchMode
        ? `找到 ${data.total} 条`
        : `${state.view === "mine" ? "我发布的" : "全部笔记"} · ${data.total} 条`;
    byId("feedMeta").textContent = filterActive() ? `${baseMeta} · 时间筛选：${timeLabel().aria}` : baseMeta;
    renderTabs();
    renderFeed(append, items);
  }

  /* ───────── 分类 tab（搜索时） ───────── */
  function renderTabs() {
    const row = byId("tabRow");
    if (!state.searchMode) { row.hidden = true; row.textContent = ""; return; }
    row.hidden = false; row.textContent = "";
    const counts = new Map();
    state.items.forEach(item => counts.set(item.type, (counts.get(item.type) || 0) + 1));
    const names = ["全部", ...state.types.map(item => item.name)];
    names.forEach(name => {
      const tab = document.createElement("button");
      tab.type = "button"; tab.className = "tab-item";
      tab.setAttribute("aria-selected", String(state.type === name));
      tab.append(document.createTextNode(name));
      if (name !== "全部") {
        const c = document.createElement("span");
        c.className = "c"; c.textContent = String(counts.get(name) || 0);
        tab.append(c);
      }
      tab.addEventListener("click", () => { state.type = name; byId("allLabel").textContent = name; loadItems(false); });
      row.append(tab);
    });
  }

  /* ───────── 「全部」下拉 ───────── */
  function renderCatPanel() {
    const panel = byId("catPanel");
    panel.textContent = "";
    ["全部", ...state.types.map(item => item.name)].forEach(name => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("aria-current", String(state.type === name));
      button.append(document.createTextNode(name));
      button.addEventListener("click", () => {
        state.type = name; byId("allLabel").textContent = name;
        closeCatPanel(); loadItems(false).catch(error => showToast(error.message));
      });
      panel.append(button);
    });
  }
  function openCatPanel() {
    renderCatPanel();
    byId("catMask").hidden = false;
    byId("catPanel").hidden = false;
    byId("allBtn").setAttribute("aria-expanded", "true");
  }
  function closeCatPanel() {
    byId("catMask").hidden = true;
    byId("catPanel").hidden = true;
    byId("allBtn").setAttribute("aria-expanded", "false");
  }

  /* ───────── 时间筛选（与手机端同一套语义：不限 / 今天 / 近 7 天 / 本月 / 自定义） ───────── */
  const filter = { preset: "all", from: "", to: "", fromDate: null, toDate: null };
  const pad2 = value => (value < 10 ? `0${value}` : String(value));
  const isoOf = date => `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  const shortDate = iso => (iso ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}` : "yyyy/mm/dd");
  const fullDate = iso => (iso ? iso.replace(/-/g, "/") : "yyyy/mm/dd");
  const todayStart = (date = new Date()) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const CAL_ICON = '<svg class="ic-cal" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/><circle cx="12" cy="14.5" r="1.6" fill="currentColor" stroke="none"/></svg>';

  const timeButtons = [byId("timeBtn"), byId("timeBtnSearch")].filter(Boolean);
  const timePop = byId("timePop");
  let calTarget = "from";
  let calMonth = new Date();
  calMonth.setDate(1);

  function filterActive() { return Boolean(filter.fromDate || filter.toDate); }

  function matchesFilter(item) {
    if (!filterActive()) return true;
    const at = Date.parse(item.createdAt || item.updatedAt || "") || 0;
    if (filter.fromDate && at < filter.fromDate.getTime()) return false;
    if (filter.toDate && at > filter.toDate.getTime()) return false;
    return true;
  }

  /* 四个快捷按钮：点「不限」回到日历图标，其余三个触发器上显示按钮自己的文字 */
  const TIME_PRESETS = [
    { key: "all", label: "不限" },
    { key: "today", label: "今天" },
    { key: "7d", label: "近 7 天" },
    { key: "month", label: "本月" }
  ];
  const presetLabel = key => (TIME_PRESETS.find(item => item.key === key) || {}).label || "";

  function timeLabel() {
    if (TIME_PRESETS.some(item => item.key === filter.preset && item.key !== "all")) {
      const text = presetLabel(filter.preset);
      return { has: true, text, aria: text };
    }
    if (filter.from && filter.to) {
      return {
        has: true, stack: true, from: shortDate(filter.from), to: shortDate(filter.to),
        aria: `${shortDate(filter.from)} 至 ${shortDate(filter.to)}`
      };
    }
    if (filter.from) return { has: true, text: `${shortDate(filter.from)} 及后`, aria: `${shortDate(filter.from)} 及后` };
    if (filter.to) return { has: true, text: `截止 ${shortDate(filter.to)}`, aria: `截止 ${shortDate(filter.to)}` };
    return { has: false, aria: "按时间筛选" };
  }

  function renderTimeButtons() {
    const label = timeLabel();
    timeButtons.forEach(button => {
      // 注意：类名不能叫 stack —— 版心容器用的就是 .stack（width:100% + margin:auto），
      // 撞上会把按钮拉成整行并居中
      button.classList.toggle("is-range", Boolean(label.stack));
      button.dataset.has = label.has ? "1" : "0";
      button.innerHTML = label.stack
        ? `<span class="d1">${label.from}</span><span class="arrow" aria-hidden="true">→</span><span class="d2">${label.to}</span>`
        : label.has ? `<span class="tb-text">${label.text}</span>` : CAL_ICON;
      button.setAttribute("aria-label", label.has ? `时间：${label.aria}` : "按时间筛选");
    });
  }

  function computeRange() {
    const now = new Date();
    if (filter.preset === "today") return { from: todayStart(now), to: null };
    if (filter.preset === "7d") return { from: todayStart(new Date(now.getTime() - 6 * 864e5)), to: null };
    if (filter.preset === "month") return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: null };
    return {
      from: filter.from ? new Date(`${filter.from}T00:00:00`) : null,
      to: filter.to ? new Date(new Date(`${filter.to}T00:00:00`).getTime() + 86399999) : null
    };
  }

  const isQuickPreset = key => TIME_PRESETS.some(item => item.key === key && item.key !== "all");

  function applyFilter(nextPreset) {
    if (nextPreset) {
      filter.preset = nextPreset;
      if (nextPreset !== "custom") { filter.from = ""; filter.to = ""; }
    } else if (!isQuickPreset(filter.preset)) {
      // 点「应用」时：快捷按钮选中的状态要留住，只有手动挑过日期才转为自定义
      filter.preset = filter.from || filter.to ? "custom" : "all";
    }
    const range = computeRange();
    filter.fromDate = range.from;
    filter.toDate = range.to;
    renderTimePop();
    renderTimeButtons();
    loadItems(false).catch(error => showToast(error.message));
  }

  function renderCalGrid() {
    const year = calMonth.getFullYear();
    const month = calMonth.getMonth();
    const startDow = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prevDays = new Date(year, month, 0).getDate();
    const selected = calTarget === "from" ? filter.from : filter.to;
    const today = todayStart().getTime();
    const cells = [];
    ["日", "一", "二", "三", "四", "五", "六"].forEach(day => cells.push(`<span class="cal-dow">${day}</span>`));
    for (let i = 0; i < startDow; i++) cells.push(`<span class="cal-day is-out">${prevDays - startDow + i + 1}</span>`);
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${year}-${pad2(month + 1)}-${pad2(day)}`;
      let cls = "cal-day";
      if (new Date(year, month, day).getTime() === today) cls += " is-today";
      if (selected === iso) cls += " is-sel";
      cells.push(`<button type="button" class="${cls}" data-day="${iso}">${day}</button>`);
    }
    const tail = (7 - ((startDow + daysInMonth) % 7)) % 7;
    for (let t = 1; t <= tail; t++) cells.push(`<span class="cal-day is-out">${t}</span>`);
    return cells.join("");
  }

  function renderTimePop() {
    if (!timePop || !timePop.children.length) return;
    timePop.querySelectorAll("[data-preset]").forEach(button => {
      button.setAttribute("aria-pressed", String(button.dataset.preset === filter.preset));
    });
    const fromBtn = timePop.querySelector('[data-target="from"]');
    const toBtn = timePop.querySelector('[data-target="to"]');
    fromBtn.textContent = fullDate(filter.from); fromBtn.dataset.filled = filter.from ? "1" : "0";
    toBtn.textContent = fullDate(filter.to); toBtn.dataset.filled = filter.to ? "1" : "0";
    const cal = timePop.querySelector(".cal");
    if (!cal.hidden) {
      timePop.querySelector('[data-role="title"]').textContent = `${calMonth.getFullYear()} 年 ${calMonth.getMonth() + 1} 月`;
      timePop.querySelector('[data-role="grid"]').innerHTML = renderCalGrid();
      timePop.querySelector('[data-role="clear"]').textContent = calTarget === "from" ? "清除起点" : "清除终点";
    }
  }

  function closeTimePop() {
    if (!timePop) return;
    timePop.hidden = true;
    timeButtons.forEach(button => button.setAttribute("aria-expanded", "false"));
  }

  function openTimePop(button) {
    closeCatPanel();
    closeTimePop();
    timeButtons.forEach(other => other.setAttribute("aria-expanded", String(other === button)));
    timePop.hidden = false;
    renderTimePop();
    const rect = button.getBoundingClientRect();
    const width = timePop.offsetWidth || 320;
    const height = timePop.offsetHeight || 260;
    const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12));
    const top = Math.max(8, Math.min(rect.bottom + 8, window.innerHeight - height - 12));
    timePop.style.left = `${left}px`;
    timePop.style.top = `${top}px`;
  }

  function buildTimePop() {
    if (!timePop) return;
    timePop.innerHTML = `
      <div class="presets">${TIME_PRESETS.map(item => `<button type="button" data-preset="${item.key}" aria-pressed="${item.key === "all" ? "true" : "false"}">${item.label}</button>`).join("")}</div>
      <div class="range">
        <label>起<button type="button" class="datebtn" data-target="from" data-filled="0">yyyy/mm/dd</button></label>
        <label>止<button type="button" class="datebtn" data-target="to" data-filled="0">yyyy/mm/dd</button></label>
      </div>
      <button type="button" class="apply" data-role="apply">应用</button>
      <div class="cal" hidden>
        <div class="cal-head">
          <button type="button" class="cal-nav" data-role="prev" aria-label="上个月">‹</button>
          <span class="cal-title" data-role="title"></span>
          <button type="button" class="cal-nav" data-role="next" aria-label="下个月">›</button>
        </div>
        <div class="cal-grid" data-role="grid"></div>
        <div class="cal-foot">
          <button type="button" data-role="clear">清除</button>
          <button type="button" class="cal-today-btn" data-role="today">今天</button>
        </div>
      </div>`;

    const cal = timePop.querySelector(".cal");
    function openCal(target) {
      calTarget = target;
      const current = target === "from" ? filter.from : filter.to;
      calMonth = current ? new Date(`${current}T00:00:00`) : new Date();
      calMonth.setDate(1);
      cal.hidden = false;
      renderTimePop();
    }
    function pick(iso) {
      filter.preset = "custom";
      if (calTarget === "from") filter.from = iso; else filter.to = iso;
      const other = calTarget === "from" ? filter.to : filter.from;
      if (!other) openCal(calTarget === "from" ? "to" : "from");
      else { cal.hidden = true; renderTimePop(); }
    }

    timePop.querySelector(".presets").addEventListener("click", event => {
      const target = event.target.closest("[data-preset]");
      if (target) applyFilter(target.dataset.preset);
    });
    timePop.querySelector('[data-target="from"]').addEventListener("click", () => openCal("from"));
    timePop.querySelector('[data-target="to"]').addEventListener("click", () => openCal("to"));
    timePop.querySelector('[data-role="prev"]').addEventListener("click", () => {
      calMonth.setMonth(calMonth.getMonth() - 1); renderTimePop();
    });
    timePop.querySelector('[data-role="next"]').addEventListener("click", () => {
      calMonth.setMonth(calMonth.getMonth() + 1); renderTimePop();
    });
    timePop.querySelector('[data-role="grid"]').addEventListener("click", event => {
      const day = event.target.closest("[data-day]");
      if (day) pick(day.dataset.day);
    });
    timePop.querySelector('[data-role="clear"]').addEventListener("click", () => {
      if (calTarget === "from") filter.from = ""; else filter.to = "";
      renderTimePop();
    });
    timePop.querySelector('[data-role="today"]').addEventListener("click", () => pick(isoOf(new Date())));
    timePop.querySelector('[data-role="apply"]').addEventListener("click", () => {
      cal.hidden = true;
      applyFilter();
      closeTimePop();
    });
    timePop.addEventListener("click", event => event.stopPropagation());
  }

  timeButtons.forEach(button => {
    button.addEventListener("click", event => {
      event.stopPropagation();
      if (timePop.hidden) openTimePop(button); else closeTimePop();
    });
  });
  document.addEventListener("click", () => { if (timePop && !timePop.hidden) closeTimePop(); });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && timePop && !timePop.hidden) closeTimePop();
  });
  window.addEventListener("resize", () => { if (timePop && !timePop.hidden) closeTimePop(); });
  buildTimePop();
  renderTimeButtons();

  /* ───────── 搜索态 ───────── */
  function enterSearch() {
    state.searchMode = true;
    byId("filterRow").hidden = true;
    byId("searchRow").hidden = false;
    byId("composer").hidden = true;
    byId("composerCollapsed").hidden = true;
    byId("tabRow").hidden = false;
    byId("q").focus();
    renderTabs();
  }
  function exitSearch() {
    state.searchMode = false; state.query = ""; state.type = "全部";
    byId("allLabel").textContent = "全部";
    byId("q").value = "";
    byId("filterRow").hidden = false;
    byId("searchRow").hidden = true;
    byId("tabRow").hidden = true;
    byId("composerCollapsed").hidden = !state.canPublish;
    loadItems(false).catch(error => showToast(error.message));
  }

  /* ───────── 输入框（三段） ───────── */
  function openComposer(item) {
    state.editingId = item?.id || "";
    state.removed = new Set();
    state.attach = (item?.attachments || []).map(file => ({ uploaded: file }));
    state.keywords = item?.keywords ? item.keywords.slice() : [];
    draft.value = item?.content || "";
    byId("composer").hidden = false;
    byId("composerCollapsed").hidden = true;
    growDraft(); renderKeywords(); closeHashPanel();
    byId("composerHint").textContent = state.editingId ? "正在编辑这条笔记" : "";
    draft.focus();
  }
  function closeComposer() {
    state.editingId = ""; state.keywords = []; state.currentKeywords = []; state.removed = new Set(); state.attach = [];
    draft.value = "";
    byId("composer").hidden = true;
    byId("composerCollapsed").hidden = !state.canPublish;
    byId("kwRow").hidden = true;
    byId("composerHint").textContent = "";
    closeHashPanel();
  }
  function selectedTypeName() {
    const match = draft.value.match(/#\s*([^\s#]+)/);
    return match ? match[1].trim() : "";
  }

  function growDraft() {
    draft.style.height = "auto";
    draft.style.height = `${Math.min(draft.scrollHeight, 320)}px`;
    const hasText = Boolean(draft.value.trim());
    const typed = selectedTypeName();
    // 纸飞机一直可点：点了才告诉他缺什么（内容优先于分类）
    const send = byId("sendBtn");
    send.disabled = false;
    send.classList.toggle("is-blocked", !hasText || !typed);
    byId("composerHint").textContent = !hasText
      ? "还没写内容"
      : !typed ? "还没写分类：点 # 选一个"
        : state.editingId ? "正在编辑这条笔记" : "";
  }

  // 关键词要严谨：宁可不给，也不要给错
  const KW_PARTICLES = /[的了是在要和就也都把被让给对从到与及或等这那我你他她它们个些上下里外前后时年月日号个条款项]/;
  const KW_TOTAL_MAX = 20;

  // 字数配额：>10 给 1，>20 给 2，>30 给 3，之后每多 200 字再 +1（>200 起第 4 个），
  // 3400 字以上统一封顶 20 个
  function keywordQuota(length) {
    if (length <= 10) return 0;
    if (length <= 20) return 1;
    if (length <= 30) return 2;
    if (length <= 200) return 3;
    if (length > 3400) return KW_TOTAL_MAX;
    const extra = Math.floor((length - 201) / 200);
    return Math.min(KW_TOTAL_MAX, 4 + extra);
  }

  function categoryWords() {
    const names = new Set(DEFAULT_TYPES);
    (state.types || []).forEach(type => names.add(type.name));
    return names;
  }

  function deriveKeywords(body, quota) {
    if (quota <= 0) return [];
    const blocked = categoryWords();
    const minCount = body.length > 60 ? 2 : 1;   // 长正文里只认重复出现的词

    // 英文/数字型词（如 wms、booking）
    const latin = new Map();
    const latinSkip = new Set(["www", "com", "cn", "net", "org", "http", "https", "html", "htm", "shtml"]);
    (body.match(/[a-zA-Z][a-zA-Z0-9-]{3,}/g) || []).forEach(word => {
      const key = word.toLowerCase();
      if (latinSkip.has(key)) return;
      if (/^\d+$/.test(key)) return;
      latin.set(key, (latin.get(key) || 0) + 1);
    });

    // 中文词：2-4 字 n-gram，两端不能是虚词，分类名不算
    const grams = new Map();
    body.replace(/[^\u4e00-\u9fa5]+/g, " ").split(/\s+/).forEach(segment => {
      const chars = Array.from(segment);
      for (let size = 4; size >= 2; size -= 1) {
        for (let k = 0; k + size <= chars.length; k += 1) {
          const gram = chars.slice(k, k + size).join("");
          if (KW_PARTICLES.test(gram[0]) || KW_PARTICLES.test(gram[gram.length - 1])) continue;
          if (blocked.has(gram)) continue;
          grams.set(gram, (grams.get(gram) || 0) + 1);
        }
      }
    });

    const scored = [];
    grams.forEach((count, word) => {
      if (count < minCount) return;
      scored.push({ word, score: count * word.length });
    });
    scored.sort((a, b) => b.score - a.score || b.word.length - a.word.length);

    const picked = [];
    for (const item of scored) {
      if (picked.length >= quota) break;
      // 互相包含的只留一个，避免「收货预约」「收货」这种重复
      if (picked.some(word => word.includes(item.word) || item.word.includes(word))) continue;
      picked.push(item.word);
    }
    latin.forEach((count, word) => {
      if (picked.length >= quota) return;
      if (count < minCount || blocked.has(word)) return;
      if (picked.some(entry => entry.toLowerCase() === word)) return;
      picked.push(word);
    });
    return picked.slice(0, quota);
  }

  // 正文里去掉 # 分类片段与 /files/ 行，剩下的才算"正文"
  // 注意：「# 常用渠道」这种带空格的写法，只删 # 会留下分类名，必须先按分类名整段删掉
  function stripCategoryTokens(text) {
    let out = String(text || "");
    Array.from(categoryWords())
      .sort((a, b) => b.length - a.length)
      .forEach(name => {
        out = out.split(`# ${name}`).join(" ").split(`#${name}`).join(" ");
      });
    return out.replace(/#[^\s#]*/g, " ");
  }

  function bodyOnly() {
    return stripCategoryTokens(draft.value)
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/\/files\/\S+/g, " ");
  }

  const KW_MIN_CHARS = 10;   // 正文超过 10 个字才开始给关键词

  function renderKeywords() {
    const row = byId("kwRow");
    row.textContent = "";
    row.hidden = false;                       // 常驻，不会因为按 # 才出现

    const label = document.createElement("span");
    label.className = "kw-label";
    label.textContent = "关键词";
    row.append(label);

    // 按了 #：先提示去写分类，不显示关键词
    if (state.hashOpen) {
      const hint = document.createElement("span");
      hint.className = "kw-hint";
      hint.textContent = "开始输入你想要的分类吧";
      row.append(hint);
      return;
    }

    const body = bodyOnly().trim();
    const quota = keywordQuota(body.length);
    const auto = quota > 0
      ? deriveKeywords(body, quota).filter(word => !state.removed.has(word))
      : [];
    const merged = Array.from(new Set([...state.keywords, ...auto])).slice(0, KW_TOTAL_MAX);

    merged.forEach(word => {
      const chip = document.createElement("span");
      chip.className = "kw-chip";
      chip.append(document.createTextNode(word));
      const x = document.createElement("button");
      x.type = "button"; x.className = "x"; x.textContent = "×";
      x.setAttribute("aria-label", `删除关键词 ${word}`);
      x.addEventListener("click", () => {
        state.removed.add(word);
        state.keywords = state.keywords.filter(entry => entry !== word);
        renderKeywords();
      });
      chip.append(x);
      row.append(chip);
    });

    const add = document.createElement("button");
    add.type = "button"; add.className = "kw-add"; add.textContent = "＋ 加一个";
    add.addEventListener("click", async () => {
      const word = await askText({ title: "加一个关键词", label: "关键词", confirmText: "加上" });
      if (!word || merged.length >= KW_TOTAL_MAX) return;
      state.removed.delete(word);
      state.keywords = Array.from(new Set([...state.keywords, word]));
      renderKeywords();
    });
    row.append(add);
    // 只把「当前展示的这批」交给发布用，不写回 state.keywords（否则会越滚越多）
    state.currentKeywords = merged;
  }

  /* ───────── # 插入与分类下拉 ───────── */
  function insertHash() {
    // 一律加在正文末尾，光标停在最后
    draft.value = `${draft.value}#`;
    const end = draft.value.length;
    draft.focus();
    draft.selectionStart = draft.selectionEnd = end;
    growDraft(); renderKeywords(); openHashPanel();
  }

  function hashQuery() {
    const pos = draft.selectionStart ?? draft.value.length;
    const before = draft.value.slice(0, pos);
    const index = before.lastIndexOf("#");
    if (index < 0) return null;
    const fragment = before.slice(index + 1);
    if (/[\s\n]/.test(fragment)) return null;
    return { index, fragment };
  }

  // 量出正文里某个字符（这里是最新的 #）的位置，用镜像 div 复刻 textarea 的排版
  function charAnchor(index) {
    const style = getComputedStyle(draft);
    const mirror = document.createElement("div");
    ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing",
      "padding", "boxSizing", "overflowWrap", "wordBreak"].forEach(prop => {
      mirror.style[prop] = style[prop];
    });
    mirror.style.position = "absolute";
    mirror.style.visibility = "hidden";
    mirror.style.top = "0";
    mirror.style.left = "0";
    mirror.style.width = `${draft.clientWidth}px`;
    mirror.style.whiteSpace = "pre-wrap";
    mirror.textContent = draft.value.slice(0, Math.max(0, index));
    const marker = document.createElement("span");
    marker.textContent = "#";
    mirror.append(marker);
    document.body.append(mirror);
    const anchor = { left: marker.offsetLeft, top: marker.offsetTop };
    mirror.remove();
    return anchor;
  }

  function openHashPanel() {
    state.hashOpen = true;
    const panel = byId("hashPanel");
    const button = byId("hashBtn");
    panel.hidden = false;
    button.setAttribute("aria-expanded", "true");

    // 下拉框顶部对齐「正文里最新那个 #」的顶部
    const current = hashQuery();
    const host = composer.getBoundingClientRect();
    const field = draft.getBoundingClientRect();
    if (current) {
      const anchor = charAnchor(current.index);
      let left = field.left - host.left + anchor.left;
      let top = field.top - host.top + anchor.top;
      const maxLeft = Math.max(8, host.width - 236 - 16);
      panel.style.left = `${Math.min(Math.max(8, left), maxLeft)}px`;
      panel.style.top = `${Math.max(8, top)}px`;
    } else {
      panel.style.left = `${button.offsetLeft}px`;
      panel.style.top = `${button.offsetTop}px`;
    }

    renderKeywords();
    renderHashList();
  }
  function closeHashPanel() {
    state.hashOpen = false;
    byId("hashPanel").hidden = true;
    byId("hashBtn").setAttribute("aria-expanded", "false");
    renderKeywords();
  }

  function renderHashList() {
    const current = hashQuery();
    const fragment = current ? current.fragment : "";
    const list = byId("hashList");
    list.textContent = "";
    byId("hashTip").textContent = fragment
      ? `正在筛「${fragment}」；没有就直接新建`
      : "接着打字就筛；没有的直接新建";

    const names = state.types.map(item => item.name);
    const matched = fragment ? names.filter(name => name.includes(fragment)) : names;

    matched.forEach((name, index) => {
      const row = document.createElement("button");
      row.type = "button";
      row.setAttribute("aria-selected", String(index === 0));
      row.append(document.createTextNode(name));
      row.addEventListener("click", () => chooseType(name));
      list.append(row);
    });

    if (!matched.length && fragment) {
      const create = document.createElement("button");
      create.type = "button";
      create.setAttribute("aria-selected", "false");
      const span = document.createElement("span");
      span.className = "new";
      span.textContent = `＋ 新建分类「${fragment}」`;
      create.append(span);
      create.addEventListener("click", () => createType(fragment));
      list.append(create);
    }

    const foot = byId("hashFoot");
    if (matched.length > 4) {
      foot.hidden = false;
      foot.textContent = `↓ 还有 ${matched.length - 4} 个（${matched.slice(4).join(" / ")}）`;
    } else {
      foot.hidden = true;
      foot.textContent = "";
    }
  }

  function chooseType(name) {
    // 一条笔记只保留一个分类：把之前的分类整段去掉，再把新的接在正文末尾
    const cleaned = stripCategoryTokens(draft.value).replace(/\s+$/, "");
    draft.value = `${cleaned}${cleaned ? " " : ""}# ${name}`;
    const end = draft.value.length;
    draft.selectionStart = draft.selectionEnd = end;
    closeHashPanel(); growDraft(); renderKeywords();
    draft.focus();
  }

  async function createType(name) {
    if (!name) return;
    try {
      const data = await api("/types", { method: "POST", body: JSON.stringify({ name }) });
      absorbTypes(data?.items, [name]);
      chooseType(name);
      showToast(`分类「${name}」已新建`);
    } catch (error) { showToast(error.message); }
  }

  /* ───────── 附件 ───────── */
  function addFiles(files) {
    const blocked = /\.(exe|msi|bat|cmd|com|scr|ps1|sh|app|dmg|pkg|jar|js|mjs|cjs|vbs)$/i;
    for (const file of files) {
      if (state.attach.length >= 5) { showToast("最多 5 个附件"); break; }
      if (file.size > 20 * 1024 * 1024) { showToast(`${file.name} 超过 20MB`); continue; }
      if (blocked.test(file.name)) { showToast(`${file.name} 不允许上传`); continue; }
      state.attach.push({ file });
      // 正文里自动多一行 /files/附件名称
      const line = `/files/${file.name}`;
      if (!draft.value.includes(line)) {
        draft.value = `${draft.value}${draft.value && !draft.value.endsWith("\n") ? "\n" : ""}${line}`;
      }
    }
    growDraft(); renderKeywords();
  }

  function fileBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
      reader.onerror = () => reject(new Error(`读取 ${file.name} 失败`));
      reader.readAsDataURL(file);
    });
  }

  async function uploadAttachments() {
    for (const entry of state.attach) {
      if (entry.uploaded) continue;
      const base64 = await fileBase64(entry.file);
      const data = await api("/files", {
        method: "POST",
        body: JSON.stringify({ file: { name: entry.file.name, mimeType: entry.file.type, size: entry.file.size, base64 } })
      });
      entry.uploaded = data.file;
    }
    return state.attach.map(entry => entry.uploaded.id);
  }

  /* ───────── 发布 / 编辑 ───────── */
  async function publish() {
    const text = draft.value.trim();
    // 先判内容，再判分类：没有内容的优先级更高
    if (!text) {
      showToast("还没有写内容");
      draft.focus();
      return;
    }
    if (!selectedTypeName()) {
      showToast("还没选分类：点 # 选一个");
      openHashPanel();
      return;
    }
    const button = byId("sendBtn");
    button.disabled = true;
    try {
      const attachmentIds = await uploadAttachments();
      const firstLine = text.split("\n").find(line => line.trim()) || text;
      const title = firstLine.replace(/^#\s*/, "").slice(0, 50);
      const typeMatch = text.match(/#\s*([^\s#]+)/);
      const body = {
        title: title || "未命名笔记",
        type: typeMatch ? typeMatch[1] : "其他",
        content: text,
        keywords: (state.currentKeywords || state.keywords).join("，"),
        attachmentIds
      };
      if (state.editingId) {
        await api(`/items/${encodeURIComponent(state.editingId)}`, { method: "PATCH", body: JSON.stringify(body) });
        showToast("已保存");
      } else {
        await api("/items", { method: "POST", body: JSON.stringify(body) });
        showToast("已发布");
      }
      closeComposer();
      await loadItems(false);
    } catch (error) {
      showToast(error.message);
      button.disabled = false;
    }
  }

  /* ───────── 单条动作 ───────── */
  async function copyItem(item) {
    // 不要标题：只复制正文（+ 附件链接）
    const head = String(item.content || "").trim();
    const text = `${head}${
      item.attachments && item.attachments.length
        ? `\n${item.attachments.map(file => `${file.name}：${location.origin}${file.url}`).join("\n")}`
        : ""}`;
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
    else {
      const area = document.createElement("textarea");
      area.value = text; area.style.position = "fixed"; area.style.opacity = "0";
      document.body.append(area); area.select(); document.execCommand("copy"); area.remove();
    }
    await api(`/items/${encodeURIComponent(item.id)}/copy`, { method: "POST", body: "{}" }).catch(() => {});
    showToast("已复制");
  }

  async function downloadAttachment(fileId) {
    const data = await api(`/files/${encodeURIComponent(fileId)}/download`);
    const bytes = Uint8Array.from(atob(String(data.base64 || "")), ch => ch.charCodeAt(0));
    const blob = new Blob([bytes], { type: data.file?.mimeType || "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url; link.download = data.file?.name || "附件";
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    showToast("已开始下载");
  }

  async function setStatus(id, status) {
    await api(`/items/${encodeURIComponent(id)}/status`, {
      method: "POST", body: JSON.stringify({ status })
    });
    showToast(status === "active" ? "已恢复" : "已停用");
    await loadItems(false);
    if (state.view === "disabled" && status === "active") return;
  }

  /* ───────── 三个面板 ───────── */
  // 改名：点按钮在它下面弹下拉；顶部输入框预填当前名，可改可筛，
  // 选现有分类＝并入（笔记并过去、这条分类消失），输入新名字＝直接改名
  function openRenameMenu(row, button, type) {
    row.querySelectorAll(".rename-menu").forEach(node => node.remove());
    const menu = document.createElement("div");
    menu.className = "rename-menu";

    const input = document.createElement("input");
    input.className = "rename-input";
    input.value = type.name;
    input.maxLength = 20;
    input.autocomplete = "off";
    const tip = document.createElement("p");
    tip.className = "rename-tip";
    tip.textContent = "可以直接改名字，也可以选下面的分类";
    const listWrap = document.createElement("div");
    listWrap.className = "rename-list";
    const foot = document.createElement("div");
    foot.className = "rename-foot";
    menu.append(input, tip, listWrap, foot);

    const others = state.types
      .filter(entry => entry.id !== type.id && entry.status === "active")
      .map(entry => entry.name);

    let close = () => {};
    let dirty = false;   // 一打开先列出全部其它分类，用户真打字了才开始筛

    const runRename = async name => {
      close();
      try {
        const data = await api(`/types/${encodeURIComponent(type.id)}`, {
          method: "PATCH", body: JSON.stringify({ action: "rename", name })
        });
        absorbTypes(data?.items);
        showToast(`已改名为「${name}」`);
        openTypes();
        await loadItems(false);
      } catch (error) { showToast(error.message); }
    };

    const runMerge = async target => {
      close();
      const ok = await confirmAsk(`并入「${target}」？`, `「${type.name}」下的笔记会全部改到「${target}」，这条分类随后消失。`);
      if (!ok) return;
      try {
        const data = await api(`/types/${encodeURIComponent(type.id)}`, {
          method: "PATCH", body: JSON.stringify({ action: "disable", replacementName: target })
        });
        absorbTypes(data?.items);
        showToast(`已并入「${target}」`);
        openTypes();
        await loadItems(false);
      } catch (error) { showToast(error.message); }
    };

    const render = () => {
      const fragment = dirty ? input.value.trim() : "";
      const typed = input.value.trim();
      const exact = others.includes(typed);
      const matched = others.filter(name => !fragment || name.includes(fragment));

      listWrap.textContent = "";
      if (!matched.length) {
        const none = document.createElement("div");
        none.className = "rename-none";
        none.textContent = fragment ? "没有同名分类" : "没有其它分类";
        listWrap.append(none);
      }
      matched.slice(0, 8).forEach(name => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "rename-item";
        item.textContent = name;
        item.addEventListener("click", () => runMerge(name));
        listWrap.append(item);
      });

      foot.textContent = "";
      if (!typed || typed === type.name) {
        foot.textContent = "";
        foot.hidden = true;
      } else if (exact) {
        foot.hidden = false;
        foot.textContent = `选中它就是并入「${typed}」（笔记合到一起）`;
      } else {
        foot.hidden = false;
        const action = document.createElement("button");
        action.type = "button";
        action.className = "rename-create";
        action.textContent = `＋ 改名成「${typed}」`;
        action.addEventListener("click", () => runRename(typed));
        foot.append(action);
      }
    };

    input.addEventListener("input", () => { dirty = true; render(); });
    input.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); close(); }
      if (event.key !== "Enter") return;
      event.preventDefault();
      const value = input.value.trim();
      if (!value || value === type.name) { close(); return; }
      if (others.includes(value)) runMerge(value);
      else runRename(value);
    });

    render();
    row.append(menu);
    input.focus();
    input.select();

    close = () => { menu.remove(); document.removeEventListener("click", onOutside, true); };
    function onOutside(event) {
      if (menu.contains(event.target) || button.contains(event.target)) return;
      close();
    }
    setTimeout(() => document.addEventListener("click", onOutside, true), 0);
  }

  // 二次确认（不用原生 confirm）
  function confirmAsk(title, text) {
    return new Promise(resolve => {
      const dialog = byId("confirmDialog");
      byId("confirmTitle").textContent = title;
      byId("confirmText").textContent = text;
      const form = byId("confirmForm");
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true;
        form.onsubmit = null;
        dialog.onclose = null;
        if (dialog.open) dialog.close();
        resolve(value);
      };
      form.onsubmit = event => { event.preventDefault(); finish(true); };
      dialog.onclose = () => finish(false);
      dialog.showModal();
    });
  }

  async function openTypes() {
    const panel = byId("panelTypes");
    panel.textContent = "";
    const head = document.createElement("div");
    head.className = "panel-head";
    const title = document.createElement("h2"); title.textContent = "分类管理";
    const note = document.createElement("span"); note.className = "note"; note.textContent = "改名对所有人生效";
    const spacer = document.createElement("span"); spacer.className = "spacer";
    const add = document.createElement("button");
    add.type = "button"; add.className = "pill-btn pill-green"; add.textContent = "＋ 新建分类";
    add.addEventListener("click", async () => {
      const name = await askText({ title: "新建分类", label: "分类名称", confirmText: "新建" });
      if (!name) return;
      try {
        const data = await api("/types", { method: "POST", body: JSON.stringify({ name }) });
        absorbTypes(data?.items);
        showToast("分类已新建");
        openTypes();
        await loadItems(false);
      } catch (error) { showToast(error.message); }
    });
    head.append(title, note, spacer, add);
    panel.append(head);

    let types = state.types;
    try {
      const data = await api("/types");
      types = data.items || types;
    } catch (_) { /* 用缓存 */ }

    types.forEach(type => {
      const row = document.createElement("div");
      row.className = "row";
      const info = document.createElement("div");
      const name = document.createElement("strong"); name.textContent = type.name;
      const meta = document.createElement("p"); meta.className = "meta";
      meta.textContent = type.status === "active" ? "使用中" : "已停用";
      info.append(name, meta);
      row.append(info);

      const acts = document.createElement("div");
      acts.className = "acts";
      if (type.status === "active" && state.canManageTypes) {
        const rename = document.createElement("button");
        rename.type = "button"; rename.textContent = "改名";
        rename.addEventListener("click", () => openRenameMenu(row, rename.parentElement.parentElement, type));
        acts.append(rename);
      } else {
        const rest = document.createElement("span");
        rest.className = "meta";
        rest.textContent = type.name === "其他" ? "兜底，不能一键停用分类全部内容" : "已停用";
        acts.append(rest);
      }
      row.append(acts);
      panel.append(row);
    });
  }

  async function openStats() {
    const panel = byId("panelStats");
    panel.textContent = "";
    const head = document.createElement("div");
    head.className = "panel-head";
    const title = document.createElement("h2"); title.textContent = "统计与操作记录";
    const note = document.createElement("span"); note.className = "note"; note.textContent = "仅系统管理员可见；记录只读";
    head.append(title, note);
    panel.append(head);

    let data;
    try { data = await api("/stats"); } catch (error) { showToast(error.message); return; }

    const grid = document.createElement("div");
    grid.className = "stat-grid";
    [["内容浏览", data.summary.views], ["复制全文", data.summary.copies], ["有使用的笔记", `${data.summary.usedItems} / ${data.summary.totalItems}`]]
      .forEach(([label, value]) => {
        const card = document.createElement("div");
        card.className = "stat-card";
        const small = document.createElement("span"); small.textContent = label;
        const strong = document.createElement("strong"); strong.textContent = value;
        card.append(small, strong);
        grid.append(card);
      });
    panel.append(grid);

    (data.items || []).slice(0, 20).forEach(item => {
      const row = document.createElement("div");
      row.className = "row";
      const info = document.createElement("div");
      const name = document.createElement("strong");
      name.textContent = (item.content || "").split("\n")[0].slice(0, 40);
      const meta = document.createElement("p"); meta.className = "meta";
      meta.textContent = `浏览 ${item.viewCount} · 复制 ${item.copyCount}`;
      info.append(name, meta);
      const acts = document.createElement("div");
      acts.className = "acts";
      const detail = document.createElement("button");
      detail.type = "button"; detail.textContent = "记录";
      detail.addEventListener("click", async () => {
        try {
          const result = await api(`/stats/${encodeURIComponent(item.id)}`);
          alert((result.audit || []).map(event => `${formatTime(event.at)}　${event.actorName}　${event.summary || event.action}`).join("\n") || "暂无变更记录");
        } catch (error) { showToast(error.message); }
      });
      acts.append(detail);
      row.append(info, acts);
      panel.append(row);
    });
  }

  async function openDisabled() {
    const panel = byId("panelDisabled");
    panel.textContent = "";
    const head = document.createElement("div");
    head.className = "panel-head";
    const title = document.createElement("h2"); title.textContent = "已停用";
    const note = document.createElement("span"); note.className = "note"; note.textContent = "停用后直接离开时间流，只有这页看得到";
    head.append(title, note);
    panel.append(head);

    const params = new URLSearchParams({ status: "disabled", offset: "0", limit: "50" });
    let data;
    try { data = await api(`?${params}`); } catch (error) { showToast(error.message); return; }
    (data.items || []).forEach(item => {
      const row = document.createElement("div");
      row.className = "row";
      const info = document.createElement("div");
      const name = document.createElement("strong"); name.textContent = item.content.split("\n")[0].slice(0, 40);
      const meta = document.createElement("p"); meta.className = "meta";
      meta.textContent = `# ${item.type} · ${formatTime(item.updatedAt)}`;
      info.append(name, meta);
      const acts = document.createElement("div");
      acts.className = "acts";
      const restore = document.createElement("button");
      restore.type = "button"; restore.textContent = "恢复";
      restore.addEventListener("click", () => setStatus(item.id, "active").then(() => openDisabled()).catch(error => showToast(error.message)));
      const copy = document.createElement("button");
      copy.type = "button"; copy.textContent = "copy";
    copy.title = "复制全文";
      copy.addEventListener("click", () => copyItem(item).catch(error => showToast(error.message)));
      acts.append(restore, copy);
      row.append(info, acts);
      panel.append(row);
    });
    if (!panel.querySelector(".row")) {
      const empty = document.createElement("div");
      empty.className = "empty"; empty.textContent = "没有已停用的笔记";
      panel.append(empty);
    }
  }

  /* ───────── 导航 ───────── */
  async function switchView(view) {
    state.view = view;
    document.querySelectorAll(".nav-item").forEach(node => {
      node.setAttribute("aria-current", String(node.dataset.view === view));
    });
    if (view === "all" || view === "mine") {
      byId("panelDisabled").hidden = true;
      byId("panelTypes").hidden = true;
      byId("panelStats").hidden = true;
      byId("feed").hidden = false;
      byId("feedMeta").hidden = false;
      byId("loadMore").hidden = !state.hasMore;
      byId("composerCollapsed").hidden = !state.canPublish || state.searchMode;
      await loadItems(false);
      return;
    }
    byId("feed").hidden = true;
    byId("feedMeta").hidden = true;
    byId("loadMore").hidden = true;
    byId("tabRow").hidden = true;
    byId("composer").hidden = true;
    byId("composerCollapsed").hidden = true;
    byId("panelDisabled").hidden = view !== "disabled";
    byId("panelTypes").hidden = view !== "types";
    byId("panelStats").hidden = view !== "stats";
    if (view === "disabled") await openDisabled();
    if (view === "types") await openTypes();
    if (view === "stats") await openStats();
  }

  /* ───────── 事件 ───────── */
  byId("allBtn").addEventListener("click", () => {
    if (byId("catPanel").hidden) openCatPanel(); else closeCatPanel();
  });
  byId("catMask").addEventListener("click", closeCatPanel);
  byId("miniSearch").addEventListener("click", enterSearch);
  byId("stopSearch").addEventListener("click", exitSearch);
  byId("loadMore").addEventListener("click", () => loadItems(true).catch(error => showToast(error.message)));

  let liveTimer = 0;
  byId("q").addEventListener("input", () => {
    state.query = byId("q").value.trim();
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => loadItems(false).catch(error => showToast(error.message)), 250);
  });
  byId("q").addEventListener("keydown", event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    clearTimeout(liveTimer);
    state.query = byId("q").value.trim();
    loadItems(false).catch(error => showToast(error.message));
  });

  byId("composerCollapsed").addEventListener("click", () => openComposer(null));
  byId("attachBtn").addEventListener("click", () => { closeHashPanel(); byId("fileInput").click(); });
  byId("fileInput").addEventListener("change", event => {
    addFiles(Array.from(event.target.files || []));
    event.target.value = "";
  });
  byId("hashBtn").addEventListener("click", event => {
    event.preventDefault();
    event.stopPropagation();
    insertHash();
  });
  byId("sendBtn").addEventListener("click", () => { closeHashPanel(); publish(); });
  draft.addEventListener("input", () => {
    growDraft(); renderKeywords();
    const current = hashQuery();
    if (current) { if (state.hashOpen) renderHashList(); else openHashPanel(); }
    else if (state.hashOpen) closeHashPanel();
  });
  draft.addEventListener("keydown", event => {
    if (event.key === "Escape") { closeHashPanel(); return; }
    if (event.key === "Enter" && state.hashOpen) {
      const current = hashQuery();
      if (current && current.fragment) {
        event.preventDefault();
        createType(current.fragment).catch(error => showToast(error.message));
      }
    }
  });
  // 只有点输入框外面才收起；点框内任何地方都保持打开
  document.addEventListener("click", event => {
    if (!state.hashOpen) return;
    if (byId("composer").contains(event.target)) return;
    closeHashPanel();
  });

  feed.addEventListener("click", event => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const card = button.closest(".item");
    const item = state.items.find(entry => entry.id === card?.dataset.id);
    if (!item) return;
    const action = button.dataset.action;
    if (action === "download") downloadAttachment(button.dataset.fileId).catch(error => showToast(error.message));
    if (action === "copy") copyItem(item).catch(error => showToast(error.message));
    if (action === "expand") card.classList.toggle("open");
    if (action === "disable") {
      byId("disableId").value = item.id;
      byId("disableDialog").showModal();
    }
    if (action === "restore") setStatus(item.id, "active").catch(error => showToast(error.message));
  });

  feed.addEventListener("dblclick", event => {
    if (event.target.closest("button")) return;
    const card = event.target.closest(".item");
    const item = state.items.find(entry => entry.id === card?.dataset.id);
    if (!item) return;
    if (!canEdit(item)) return;
    openComposer(item);
  });

  byId("disableForm").addEventListener("submit", event => {
    event.preventDefault();
    setStatus(byId("disableId").value, "disabled")
      .then(() => closeDialog(byId("disableDialog")))
      .catch(error => showToast(error.message));
  });

  document.querySelectorAll(".nav-item").forEach(node => {
    node.addEventListener("click", () => switchView(node.dataset.view).catch(error => showToast(error.message)));
  });

  byId("openPermissions").addEventListener("click", () => byId("permissionsDialog").showModal());
  document.addEventListener("click", event => {
    const close = event.target.closest("[data-close-dialog]");
    if (close) closeDialog(close.closest("dialog"));
  });

  loadItems(false).catch(error => {
    byId("feedMeta").textContent = error.message;
    feed.textContent = "";
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = `共享笔记暂时不可用：${error.message}`;
    feed.append(empty);
  });
})();
