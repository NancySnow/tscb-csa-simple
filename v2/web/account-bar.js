/* 共用账户能力（全站一份实现）：两个弹窗
 *  · 卡片形态（B）：修改头像 / 修改姓名 / 修改登录账号 / 修改密码 / 退出登录
 *  · 点后三项 → 同一张卡片就地变成可编辑表单（不再弹第二个窗口）
 *    保存走 PATCH /api/manage/account/profile（原来的 C 逻辑），任何登录账号都能改自己
 *  · 点头像 → 独立的「修改头像」遮罩弹窗（自动居中裁方、保存走 PATCH /api/manage/account/avatar）
 *    故意不复用上面那张编辑卡：改姓名/账号/密码必须输当前密码，改头像不输密码（PR-0001 定案），
 *    两者混在一起会逼用户为换头像输密码，所以这里破一次「只有一个弹窗」的旧约定。
 * 触发点：姓名 [data-account-name]、人形按钮 [data-avatar-menu]
 */
(function () {
  const TOKEN_KEY = "ts-kb-manage-token-v1";
  const PROFILE_ENDPOINT = "/api/manage/account/profile";
  const AVATAR_ENDPOINT = "/api/manage/account/avatar";
  // 与后端一致：只收 JPG/PNG；前端先缩到 256×256 方形，圆形由 CSS 的 border-radius 裁出来
  //（JPEG 没有透明通道，硬导圆形 PNG 体积会翻两倍，没这个必要）
  const AVATAR_MAX_INPUT_BYTES = 2 * 1024 * 1024;
  const AVATAR_SIZE = 256;
  const AVATAR_MIMES = ["image/jpeg", "image/png"];

  function logout(message) {
    fetch('/api/manage/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+localStorage.getItem(TOKEN_KEY)},keepalive:true}).catch(()=>{});
    localStorage.removeItem(TOKEN_KEY);
    try { localStorage.removeItem("tscb-manage-token"); } catch (_) {}
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    const home = returnTo === "/" || returnTo === "/index.html";
    const target = home ? "/" : `/?returnTo=${encodeURIComponent(returnTo)}`;
    if (message) { try { sessionStorage.setItem("ts-kb-account-notice", message); } catch (_) {} }
    location.replace(target);
  }

  let sessionAccount = null;
  const nameNodes = () => Array.prototype.slice.call(document.querySelectorAll("[data-account-name]"));

  function applyName(label) {
    if (!label) return;
    nameNodes().forEach(node => { node.textContent = label; node.title = "账号信息 · 点击修改"; });
    document.dispatchEvent(new CustomEvent("kb-account-updated", { detail: { label } }));
  }

  /* ───────── 头像展示：一处写入，全站三种落点 ───────── */
  function applyAvatar(url) {
    const value = typeof url === "string" ? url : "";
    // 1) 账号条里的独立圆形缩略图（有头像才出现，没有就只显示姓名）
    document.querySelectorAll("[data-account-avatar]").forEach(node => {
      if (!value) { node.hidden = true; node.innerHTML = ""; return; }
      node.hidden = false;
      node.innerHTML = `<img alt="" src="${value}">`;
    });
    // 2) 人形按钮（手机端竖条、侧栏账号行、manage 顶栏、地图页）
    document.querySelectorAll("[data-avatar-menu]").forEach(button => {
      const bubble = button.querySelector(".sidebar-account-avatar");
      if (value) button.classList.add("has-avatar");
      else button.classList.remove("has-avatar");
      // 侧栏账号行是整行按钮，头像只能画在里面那个圆泡上，画到按钮上会被拉成整行背景
      button.style.backgroundImage = value && !bubble ? `url("${value}")` : "";
      if (bubble) {
        if (value) bubble.classList.add("has-image");
        else bubble.classList.remove("has-image");
        bubble.style.backgroundImage = value ? `url("${value}")` : "";
      }
    });
    // 3) 不在账号条里的「姓名药丸」（manage 顶栏的账号状态按钮）：用背景图带出小头像
    nameNodes().forEach(node => {
      if (node.closest("[data-account-bar]")) return;
      if (value) node.classList.add("has-avatar");
      else node.classList.remove("has-avatar");
      node.style.backgroundImage = value ? `url("${value}")` : "";
    });
    document.dispatchEvent(new CustomEvent("kb-avatar-updated", { detail: { avatar: value } }));
  }

  window.KBAccount = {
    open: focus => openCard(menuTrigger, focus),
    edit: focus => openCard(menuTrigger, focus),
    get account() { return sessionAccount; },
    get avatar() { return (sessionAccount && sessionAccount.avatar) || ""; },
    updateName: applyName,
    updateAvatar: applyAvatar,
    openAvatar: () => openAvatarDialog(),
    logout
  };

  /* ───────── 弹窗一：卡片两种状态（菜单 / 编辑） ───────── */
  const MENU_HTML = [
    '<button type="button" data-menu-action="avatar">修改头像</button>',
    '<button type="button" data-menu-action="name">修改姓名</button>',
    '<button type="button" data-menu-action="account">修改登录账号</button>',
    '<button type="button" data-menu-action="password">修改密码</button>',
    '<button type="button" class="account-logout" data-menu-action="logout">退出登录</button>'
  ].join("");

  const EDIT_HTML = [
    '<form class="acct-edit" novalidate>',
    '<div class="acct-edit-head"><strong>修改个人信息</strong><button type="button" class="acct-x" data-acct-back aria-label="返回账户菜单">×</button></div>',
    '<label class="acct-field"><span>姓名</span><input data-apd-name required autocomplete="name"></label>',
    '<label class="acct-field"><span>登录账号</span><input data-apd-username required autocomplete="username"></label>',
    '<label class="acct-field"><span>新密码 · 至少 10 位，留空不改</span><input type="password" data-apd-newpassword minlength="10" autocomplete="new-password" placeholder="不修改请留空"></label>',
    '<label class="acct-field"><span>当前密码 <b>*</b></span><input type="password" data-apd-current required autocomplete="current-password" placeholder="保存前请确认"></label>',
    '<p class="acct-msg" data-apd-message role="alert" hidden></p>',
    '<div class="acct-actions"><button type="button" class="acct-btn" data-acct-back>返回</button><button type="submit" class="acct-btn acct-save" data-apd-save>保存修改</button></div>',
    "</form>"
  ].join("");

  let card = null;
  let menuTrigger = null;
  let editing = false;

  function buildCard() {
    if (card) return;
    card = document.createElement("div");
    card.className = "avatar-account-menu";
    card.hidden = true;
    document.body.appendChild(card);
    renderMenu();

    card.addEventListener("click", event => {
      const item = event.target.closest("[data-menu-action]");
      if (item) {
        event.stopPropagation();
        const action = item.dataset.menuAction;
        if (action === "logout") { card.hidden = true; logout(); return; }
        if (action === "avatar") { card.hidden = true; openAvatarDialog(); return; }
        openCard(menuTrigger, action === "account" ? "username" : action === "password" ? "password" : "name");
        return;
      }
      if (event.target.closest("[data-acct-back]")) { event.stopPropagation(); renderMenu(); return; }
    });
    card.addEventListener("submit", event => { event.preventDefault(); saveProfile(); });
    document.addEventListener("click", event => {
      if (card.hidden) return;
      const t = event.target;
      if (!t.isConnected) return; // 卡片刚重渲染，旧节点已脱离文档，不算“点外面”
      if (t.closest(".avatar-account-menu") || t.closest("[data-avatar-menu]") || t.closest("[data-account-name]")) return;
      closeCard();
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && card && !card.hidden) closeCard();
    });
  }

  function renderMenu() {
    editing = false;
    card.classList.remove("is-editing");
    card.innerHTML = MENU_HTML;
    card.querySelector(".account-logout").textContent = "退出登录";
  }

  function openCard(trigger, focus) {
    buildCard();
    if (trigger) menuTrigger = trigger;
    if (!focus) {
      // 无目标字段：打开菜单态
      if (editing) renderMenu();
      card.hidden = false;
      positionCard();
      return;
    }
    editing = true;
    card.classList.add("is-editing");
    card.innerHTML = EDIT_HTML;
    const q = sel => card.querySelector(sel);
    const refs = {
      name: q("[data-apd-name]"),
      username: q("[data-apd-username]"),
      newPassword: q("[data-apd-newpassword]"),
      currentPassword: q("[data-apd-current]"),
      message: q("[data-apd-message]"),
      save: q("[data-apd-save]")
    };
    card._refs = refs;
    const account = sessionAccount || {};
    refs.name.value = account.displayName || (nameNodes()[0] ? nameNodes()[0].textContent.trim() : "");
    refs.username.value = account.username || "";
    refs.newPassword.value = "";
    refs.currentPassword.value = "";
    refs.message.hidden = true;
    refs.message.textContent = "";
    card.hidden = false;
    positionCard();
    const target = focus === "username" ? refs.username : focus === "password" ? refs.newPassword : refs.name;
    target.focus();
    target.select && target.select();
  }

  function closeCard() {
    if (!card) return;
    card.hidden = true;
    if (editing) renderMenu();
  }

  function positionCard() {
    const trigger = menuTrigger;
    if (!trigger) { card.style.left = "8px"; card.style.top = "76px"; return; }
    const rect = trigger.getBoundingClientRect();
    const width = card.offsetWidth || 190;
    const height = card.offsetHeight || 176;
    const gutter = 8;
    const left = Math.min(window.innerWidth - width - gutter, Math.max(gutter, rect.right - width));
    let top = rect.bottom + gutter;
    if (top + height > window.innerHeight - gutter) top = Math.max(gutter, rect.top - height - gutter);
    card.style.left = `${Math.round(left)}px`;
    card.style.right = "auto";
    card.style.top = `${Math.round(top)}px`;
  }

  async function saveProfile() {
    const refs = card._refs;
    if (!refs) return;
    const token = localStorage.getItem(TOKEN_KEY) || "";
    const payload = {
      displayName: refs.name.value.trim(),
      username: refs.username.value.trim(),
      newPassword: refs.newPassword.value,
      currentPassword: refs.currentPassword.value
    };
    const fail = message => { refs.message.textContent = message; refs.message.hidden = false; positionCard(); };
    if (!payload.displayName || !payload.username) return fail("姓名和登录账号不能为空");
    if (!payload.currentPassword) return fail("请填写当前密码");
    if (payload.newPassword && payload.newPassword.length < 10) return fail("新密码至少需要 10 位");

    refs.save.disabled = true;
    refs.message.hidden = true;
    try {
      const response = await fetch(PROFILE_ENDPOINT, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload)
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body || body.ok !== true) {
        const code = body && body.error && body.error.code;
        const message = (body && body.error && body.error.message) || `保存失败（HTTP ${response.status}）`;
        if (code === "INVALID_TOKEN" || code === "TOKEN_EXPIRED" || code === "ACCOUNT_DISABLED") { logout("登录已失效，请重新登录。"); return; }
        throw new Error(message);
      }
      const result = body.data || {};
      const account = result.account || {};
      sessionAccount = { ...(sessionAccount || {}), ...account };
      if (result.requiresReauth) {
        closeCard();
        logout("账号信息已更新，请用新账号和密码重新登录。");
        return;
      }
      applyName(account.displayName || account.username || payload.displayName);
      closeCard();
    } catch (error) {
      fail(error && error.message ? error.message : "保存失败，请稍后重试");
    } finally {
      if (refs.save) refs.save.disabled = false;
    }
  }

  /* ───────── 弹窗二：修改头像（独立遮罩，不跟密码字段混在一起） ───────── */
  const AVATAR_HTML = [
    '<form class="acct-avatar" novalidate>',
    '<div class="acct-edit-head"><strong>修改头像</strong><button type="button" class="acct-x" data-avatar-close aria-label="关闭修改头像">×</button></div>',
    '<p class="acct-avatar-hint">支持 JPG、JPEG、PNG，不超过 2MB；选好图片会自动居中裁成正方形。</p>',
    '<div class="acct-avatar-stage" data-avatar-stage><span>未选择图片</span></div>',
    '<button type="button" class="acct-btn acct-avatar-pick" data-avatar-pick>选择本地图片</button>',
    '<input type="file" accept="image/jpeg,image/png" data-avatar-file hidden>',
    '<p class="acct-msg" data-avatar-message role="alert" hidden></p>',
    '<div class="acct-actions"><button type="button" class="acct-btn" data-avatar-close>取消</button><button type="submit" class="acct-btn acct-save" data-avatar-save disabled>保存</button></div>',
    "</form>"
  ].join("");

  let avatarOverlay = null;
  let pendingAvatar = "";

  function buildAvatarDialog() {
    if (avatarOverlay) return;
    avatarOverlay = document.createElement("div");
    avatarOverlay.className = "acct-avatar-overlay";
    avatarOverlay.hidden = true;
    avatarOverlay.innerHTML = `<div class="acct-avatar-dialog" role="dialog" aria-modal="true" aria-label="修改头像">${AVATAR_HTML}</div>`;
    document.body.appendChild(avatarOverlay);
    const q = sel => avatarOverlay.querySelector(sel);

    avatarOverlay.addEventListener("click", event => {
      if (event.target === avatarOverlay || event.target.closest("[data-avatar-close]")) { closeAvatarDialog(); return; }
    });
    q("[data-avatar-pick]").addEventListener("click", () => {
      const input = q("[data-avatar-file]");
      input.value = "";
      input.click();
    });
    q("[data-avatar-file]").addEventListener("change", event => selectAvatarFile(event.target.files && event.target.files[0]));
    avatarOverlay.querySelector("form").addEventListener("submit", event => { event.preventDefault(); saveAvatar(); });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && avatarOverlay && !avatarOverlay.hidden) closeAvatarDialog();
    });
  }

  function avatarParts() {
    const q = sel => avatarOverlay.querySelector(sel);
    return { stage: q("[data-avatar-stage]"), message: q("[data-avatar-message]"), save: q("[data-avatar-save]"), file: q("[data-avatar-file]") };
  }

  function avatarMessage(text, tone) {
    const { message } = avatarParts();
    message.textContent = text;
    message.hidden = !text;
    message.classList.toggle("is-ok", tone === "ok");
  }

  function paintStage(url) {
    const { stage } = avatarParts();
    if (!url) { stage.classList.remove("has-image"); stage.style.backgroundImage = ""; stage.innerHTML = "<span>未选择图片</span>"; return; }
    stage.classList.add("has-image");
    stage.style.backgroundImage = `url("${url}")`;
    stage.innerHTML = "";
  }

  function openAvatarDialog() {
    buildAvatarDialog();
    pendingAvatar = "";
    const { save, file } = avatarParts();
    save.disabled = true;
    save.textContent = "保存";
    file.value = "";
    avatarMessage("");
    paintStage("");
    avatarOverlay.hidden = false;
    const pick = avatarOverlay.querySelector("[data-avatar-pick]");
    if (pick && pick.focus) pick.focus();
  }

  function closeAvatarDialog() {
    if (!avatarOverlay) return;
    avatarOverlay.hidden = true;
    pendingAvatar = "";
  }

  async function selectAvatarFile(file) {
    if (!file) return;
    const { save } = avatarParts();
    save.disabled = true;
    avatarMessage("");
    paintStage("");
    try {
      const dataUrl = await cropAvatar(file);
      pendingAvatar = dataUrl;
      paintStage(dataUrl);
      save.disabled = false;
      avatarMessage("");
    } catch (error) {
      pendingAvatar = "";
      avatarMessage((error && error.message) || "图片处理失败，请重新选择");
    }
  }

  // 自动居中裁方：取短边正方形，缩放画到 256×256。不给拖动/缩放（PR-0001 定案）。
  async function cropAvatar(file) {
    if (!AVATAR_MIMES.includes(file.type)) throw new Error("仅支持 JPG、JPEG、PNG 图片");
    if (file.size > AVATAR_MAX_INPUT_BYTES) throw new Error("图片不能超过 2MB");
    const source = await loadBitmap(file);
    const side = Math.min(source.width || 0, source.height || 0);
    if (!side) throw new Error("图片读取失败，请重新选择");
    const canvas = document.createElement("canvas");
    canvas.width = AVATAR_SIZE;
    canvas.height = AVATAR_SIZE;
    const context = canvas.getContext("2d");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    // 先铺纸色底：PNG 透明区域直接画进 JPEG 会变成黑块
    context.fillStyle = "#fffdf8";
    context.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    context.drawImage(
      source, (source.width - side) / 2, (source.height - side) / 2, side, side,
      0, 0, AVATAR_SIZE, AVATAR_SIZE
    );
    if (source.close) { try { source.close(); } catch (_) {} }
    return canvas.toDataURL("image/jpeg", 0.85);
  }

  async function loadBitmap(file) {
    // imageOrientation:from-image 让手机竖拍照片按 EXIF 摆正，否则头像会侧着
    if (typeof createImageBitmap === "function") {
      try { return await createImageBitmap(file, { imageOrientation: "from-image" }); }
      catch (_) { try { return await createImageBitmap(file); } catch (_) { /* 落到 <img> 兜底 */ } }
    }
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
      image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("图片读取失败，请重新选择")); };
      image.src = url;
    });
  }

  async function saveAvatar() {
    if (!pendingAvatar) { avatarMessage("请先选择图片"); return; }
    const { save, file } = avatarParts();
    const token = localStorage.getItem(TOKEN_KEY) || "";
    save.disabled = true;
    save.textContent = "保存中…";
    avatarMessage("");
    try {
      const response = await fetch(AVATAR_ENDPOINT, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ avatar: pendingAvatar })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok || !body || body.ok !== true) {
        const code = body && body.error && body.error.code;
        const message = (body && body.error && body.error.message) || "保存失败，请重试";
        if (code === "INVALID_TOKEN" || code === "TOKEN_EXPIRED" || code === "ACCOUNT_DISABLED") { logout("登录已失效，请重新登录。"); return; }
        throw new Error(message);
      }
      const account = (body.data && body.data.account) || {};
      sessionAccount = { ...(sessionAccount || {}), avatar: account.avatar || pendingAvatar };
      applyAvatar(sessionAccount.avatar);
      save.textContent = "保存";
      avatarMessage("头像已更新", "ok");
      if (file) file.value = "";
      pendingAvatar = "";
      paintStage(sessionAccount.avatar);
      setTimeout(() => { if (avatarOverlay && !avatarOverlay.hidden) closeAvatarDialog(); }, 800);
    } catch (error) {
      save.disabled = false;
      save.textContent = "保存";
      avatarMessage((error && error.message) || "保存失败，请重试");
    }
  }

  function toggleFrom(trigger) {
    buildCard();
    if (!card.hidden && !editing) { closeCard(); return; }
    openCard(trigger);
  }

  /* ───────── 触发点 ───────── */
  document.querySelectorAll("[data-avatar-menu]").forEach(button => {
    button.addEventListener("click", event => { event.stopPropagation(); toggleFrom(button); });
  });

  const mounts = Array.prototype.slice.call(document.querySelectorAll("[data-account-bar]"));
  const token = localStorage.getItem(TOKEN_KEY) || "";

  mounts.forEach(mount => {
    mount.classList.add("account-bar");
    mount.innerHTML = '<span class="account-avatar" data-account-avatar hidden aria-hidden="true"></span>' +
      '<span class="account-name" data-account-name></span>' +
      '<button type="button" class="account-logout" data-account-logout>退出登录</button>';
    mount.querySelector("[data-account-logout]").addEventListener("click", () => logout());
    const node = mount.querySelector("[data-account-name]");
    node.setAttribute("role", "button");
    node.tabIndex = 0;
    node.title = "账号信息 · 点击修改";
    node.style.cursor = "pointer";
    node.addEventListener("click", event => { event.stopPropagation(); toggleFrom(node); });
    node.addEventListener("keydown", event => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      toggleFrom(node);
    });
    mount.hidden = !token;
  });

  if (!token) return;

  fetch("/api/manage/session", { headers: { Authorization: "Bearer " + token, Accept: "application/json" } })
    .then(async response => {
      const payload = await response.json().catch(() => null);
      const account = payload && payload.data && payload.data.account;
      if (!response.ok || !account) throw new Error("SESSION_INVALID");
      sessionAccount = account;
      applyName(account.displayName || account.username || "已登录");
      applyAvatar(account.avatar || "");
    })
    .catch(() => {
      try { localStorage.removeItem(TOKEN_KEY); } catch (_) {}
      mounts.forEach(mount => { mount.hidden = true; });
    });
})();
