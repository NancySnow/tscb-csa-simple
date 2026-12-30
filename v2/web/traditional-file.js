(function () {
  "use strict";
  const token = localStorage.getItem("ts-kb-manage-token-v1") || "";
  const page = document.getElementById("filePage");
  const match = location.pathname.match(/^\/flomo\/([^/]+)$/);
  const fileId = match ? decodeURIComponent(match[1]) : new URLSearchParams(location.search).get("id");
  const formatBytes = size => Number(size || 0) >= 1024 * 1024 ? `${(Number(size) / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(Number(size || 0) / 1024))}KB`;
  async function request(path) {
    const response = await fetch(`/api/manage/traditional-search/files/${encodeURIComponent(fileId)}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.ok) throw new Error(payload.error?.message || "附件读取失败");
    return payload.data;
  }
  function render(file) {
    page.textContent = "";
    const eyebrow = document.createElement("span"); eyebrow.className = "eyebrow"; eyebrow.textContent = "附件详情";
    const title = document.createElement("h1"); title.textContent = file.name;
    const note = document.createElement("p"); note.className = "file-note"; note.textContent = `${formatBytes(file.size)} · ${file.mimeType || "文件"} · 登录后可下载`;
    const button = document.createElement("button"); button.type = "button"; button.className = "primary-action"; button.textContent = "下载这个附件";
    button.addEventListener("click", async () => { button.disabled = true; button.textContent = "正在准备…"; try { const data = await request("/download"); const bytes = Uint8Array.from(atob(data.base64), character => character.charCodeAt(0)); const blob = new Blob([bytes], { type: data.file.mimeType || "application/octet-stream" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = data.file.name; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000); button.textContent = "下载这个附件"; } catch (error) { button.textContent = error.message; } finally { button.disabled = false; } });
    page.append(eyebrow, title, note, button);
  }
  if (!fileId) { page.textContent = "附件链接无效"; return; }
  request("").then(data => render(data.file)).catch(error => { page.textContent = ""; const title = document.createElement("h1"); title.textContent = "附件无法打开"; const note = document.createElement("p"); note.className = "file-note"; note.textContent = error.message; page.append(title, note); });
})();
