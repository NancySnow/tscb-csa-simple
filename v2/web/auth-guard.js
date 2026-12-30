/*
 * 全站登录门禁。
 * 原则：只有「登录确实失效」才清 token 并跳转；服务端 5xx（数据库异常、冷启动超时等）
 * 一律保留登录状态并提示重试，避免把「服务不可用」误判成「没有权限 / 未登录」。
 */
(function () {
  const TOKEN_KEY = "ts-kb-manage-token-v1";
  const HOME = "/";
  const TIMEOUT_MS = 8000;
  const NOTICE_ID = "auth-guard-notice";

  function loginTarget(notice) {
    const params = new URLSearchParams();
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    if (returnTo !== "/" && returnTo !== "/index.html") params.set("returnTo", returnTo);
    if (notice) params.set("notice", notice);
    const query = params.toString();
    return query ? `${HOME}?${query}` : HOME;
  }

  // manage 页面自己带登录门（manage.js 的 loginGate），这里必须放行：
  // 否则未登录时会被直接踢走，登录表单永远打不开。
  if (location.pathname.indexOf("/manage") === 0) return;

  const isHome = location.pathname === "/" || location.pathname === "/index.html";
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) {
    if (isHome) {
      document.documentElement.classList.add("auth-required");
      return;
    }
    location.replace(loginTarget());
    return;
  }

  // 校验期间先隐藏，避免未授权内容闪一下；任何失败路径都会恢复可见。
  document.documentElement.style.visibility = "hidden";
  document.documentElement.classList.add("auth-checking");

  function reveal() {
    document.documentElement.classList.remove("auth-checking");
    document.documentElement.style.visibility = "";
  }

  function signOut(notice) {
    localStorage.removeItem(TOKEN_KEY);
    location.replace(loginTarget(notice));
  }

  function showServiceError(detail) {
    reveal();
    if (document.getElementById(NOTICE_ID)) return;
    const box = document.createElement("div");
    box.id = NOTICE_ID;
    box.setAttribute("role", "alert");
    box.style.cssText = "position:fixed;z-index:2147483647;left:0;right:0;top:0;padding:10px 16px;"
      + "background:#fae8e2;border-bottom:2px solid #b24e3d;color:#5c2a20;"
      + "font:14px/1.6 -apple-system,'PingFang SC','Microsoft YaHei',sans-serif;"
      + "display:flex;gap:12px;align-items:center;justify-content:center;flex-wrap:wrap";
    const text = document.createElement("span");
    text.textContent = `登录校验暂时失败（${detail}）。登录状态已保留，页面可能无法正常使用，请稍后重试。`;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "重试";
    retry.style.cssText = "min-height:32px;padding:4px 12px;border:1.5px solid #5c2a20;"
      + "border-radius:8px;background:#fffdf8;font-weight:700;cursor:pointer";
    retry.addEventListener("click", function () {
      box.remove();
      check();
    });
    box.appendChild(text);
    box.appendChild(retry);
    // 脚本在 <head> 里执行，此刻 document.body 还不存在，挂到 documentElement 上
    (document.body || document.documentElement).appendChild(box);
  }

  function check() {
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
    fetch("/api/manage/session", {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: controller.signal
    }).then(function (response) {
      clearTimeout(timer);
      if (response.ok) {
        reveal();
        return;
      }
      if (response.status === 401) {
        signOut("登录已失效，请重新登录");
        return;
      }
      if (response.status === 403) {
        signOut("账号不可用，请联系管理员");
        return;
      }
      // 5xx 及其他异常：服务端问题，不是登录失效
      showServiceError(`服务返回 ${response.status}`);
    }).catch(function (error) {
      clearTimeout(timer);
      showServiceError(error && error.name === "AbortError" ? "校验超时" : "网络异常");
    });
  }

  check();
})();
