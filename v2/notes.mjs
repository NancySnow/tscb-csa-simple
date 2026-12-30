import {randomUUID,createHash} from 'node:crypto'
import {tx,rows,fail} from './db.mjs'
import {writeNotes} from './note-data.mjs'
const text=x=>String(x??'').trim(),array=x=>Array.isArray(x)?x:[],now=()=>new Date().toISOString()
const canManageKnowledge=a=>['admin','manager'].includes(a?.role)
class ApiError extends Error{constructor(status,code,message){super(message);Object.assign(this,{status,code})}}
const TRADITIONAL_SEARCH_DEFAULT_TYPES = ["常用链接", "常用语", "常用渠道", "附加地址", "其他"];
const TRADITIONAL_SEARCH_MAX_FILE_BYTES = 20 * 1024 * 1024;
const TRADITIONAL_SEARCH_BLOCKED_EXTENSIONS = new Set([
  "exe", "msi", "bat", "cmd", "com", "scr", "ps1", "sh", "app", "dmg", "pkg", "jar", "js", "mjs", "cjs", "vbs"
]);
function keywordsOf(value) {
  if (Array.isArray(value)) return array(value);
  if (typeof value === "string") return value.split(/[,，、;；\n\t]/).map(text).filter(Boolean);
  return [];
}
function traditionalTypes(state) {
  const existing = new Map(state.traditionalSearchTypes.map(item => [item.id, item]));
  const defaultIds = new Set();
  const defaults = TRADITIONAL_SEARCH_DEFAULT_TYPES.map((name, index) => {
    const id = `default:${index + 1}`;
    defaultIds.add(id);
    return existing.get(id) || {
    id,
    name,
    status: "active",
    builtIn: true,
    createdAt: null,
    createdBy: "system"
  };
  });
  return [...defaults, ...state.traditionalSearchTypes.filter(item => !defaultIds.has(item.id))];
}

function traditionalTypeByName(state, name) {
  return traditionalTypes(state).find(item => item.name === text(name));
}

function validateTraditionalTypeName(value) {
  const name = text(value);
  if (!name || name.length > 20) throw new ApiError(400, "VALIDATION_ERROR", "分类名称为必填，最多20字", { field: "typeName" });
  return name;
}

function ensureTraditionalType(state, name, actor) {
  const normalized = validateTraditionalTypeName(name);
  const existing = traditionalTypeByName(state, normalized);
  if (existing) {
    if (existing.status !== "active") throw new ApiError(409, "TYPE_DISABLED", "该分类已停用，请选择其他分类", { field: "type" });
    return existing;
  }
  const item = { id: randomUUID(), name: normalized, status: "active", builtIn: false, createdAt: now(), createdBy: actor.id, updatedAt: now(), updatedBy: actor.id };
  state.traditionalSearchTypes.push(item);
  return item;
}

function traditionalKeywords(value) {
  const values = keywordsOf(value).map(item => item.slice(0, 20));
  return [...new Set(values)].slice(0, 10);
}

function normalizeTraditionalInput(raw, state, actor, previous = null) {
  const source = raw && typeof raw === "object" ? raw : {};
  const title = text(source.title);
  const content = text(source.content);
  let type = text(source.type || previous?.type);
  if (!title || title.length > 50) throw new ApiError(400, "VALIDATION_ERROR", "标题为必填，最多50字", { field: "title" });
  if (!content) throw new ApiError(400, "VALIDATION_ERROR", "正文为必填", { field: "content" });
  if (type === "其他" && text(source.customTypeName)) type = ensureTraditionalType(state, source.customTypeName, actor).name;
  const typeRecord = traditionalTypeByName(state, type);
  if (!typeRecord || typeRecord.status !== "active") throw new ApiError(400, "VALIDATION_ERROR", "请选择有效分类", { field: "type" });
  const attachmentIds = [...new Set(array(source.attachmentIds))].slice(0, 5);
  const files = attachmentIds.map(id => state.traditionalSearchFiles.find(file => file.id === id && !file.deletedAt));
  if (files.some(file => !file || (actor.role !== "admin" && file.uploadedBy !== actor.id))) throw new ApiError(400, "VALIDATION_ERROR", "附件不存在或无权使用", { field: "attachmentIds" });
  return { title, content, type, keywords: traditionalKeywords(source.keywords), attachmentIds };
}

function traditionalAudit(state, item, actor, action, summary = "") {
  state.traditionalSearchAudit.push({ id: randomUUID(), itemId: item.id, action, summary: text(summary), actorId: actor.id, actorName: actor.displayName || actor.username, at: now() });
  if (state.traditionalSearchAudit.length > 20000) state.traditionalSearchAudit = state.traditionalSearchAudit.slice(-20000);
}

function traditionalFileMeta(file) {
  return { id: file.id, name: file.name, mimeType: file.mimeType, size: file.size, url: `/flomo/${file.id}` };
}

function publicTraditionalItem(state, item) {
  const owner = state.accounts.find(account => account.id === item.createdBy);
  return {
    id: item.id,
    title: item.title,
    content: item.content,
    type: item.type,
    keywords: item.keywords || [],
    status: item.status,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    createdBy: item.createdBy,
    createdByName: owner?.displayName || owner?.username || item.createdBy,
    viewCount: Number(item.viewCount || 0),
    copyCount: Number(item.copyCount || 0),
    attachments: (item.attachmentIds || []).map(id => state.traditionalSearchFiles.find(file => file.id === id && !file.deletedAt)).filter(Boolean).map(traditionalFileMeta)
  };
}

function traditionalSearchScore(item, query) {
  if (!query) return 0;
  const q = query.toLowerCase();
  const title = text(item.title).toLowerCase();
  const keywords = (item.keywords || []).join(" ").toLowerCase();
  const content = text(item.content).toLowerCase();
  const type = text(item.type).toLowerCase();
  const attachmentNames = (item._attachmentNames || []).join(" ").toLowerCase();
  let score = 0;
  if (title === q) score += 1000;
  else if (title.includes(q)) score += 600;
  if (keywords.includes(q)) score += 350;
  if (content.includes(q)) score += 180;
  if (type.includes(q)) score += 100;
  if (attachmentNames.includes(q)) score += 80;
  return score;
}

// 共享笔记排序热度算法（默认排序用）：真实需求信号优先，再给新内容一个出头机会。
//   热度 = 3×log2(1+复制全文次数) + 2×log2(1+点击详情次数) + 1×log2(1+单击次数) + 新鲜度
//   - 复制全文权重最高：愿意复制走，说明这条内容真的被拿去用。
//   - 点击详情次之，单击最弱；取对数，避免一条爆款把其余内容永久压死。
//   - 新鲜度按发布（createdAt）时间 14 天线性衰减，满分 4 分，超过 14 天归 0，
//     保证新内容不必先攒够点击也能进前排。
//   注：单击次数（singleClickCount）目前还没有独立埋点，缺省按 0 计；接入后自动生效。
function traditionalHeatScore(item) {
  const copies = Math.max(0, Number(item.copyCount || 0));
  const detailClicks = Math.max(0, Number(item.viewCount || 0));
  const singleClicks = Math.max(0, Number(item.singleClickCount || 0));
  const usage = 3 * Math.log2(1 + copies) + 2 * Math.log2(1 + detailClicks) + 1 * Math.log2(1 + singleClicks);
  const publishedAt = Date.parse(item.createdAt || item.updatedAt || "") || 0;
  const ageDays = publishedAt ? Math.max(0, (Date.now() - publishedAt) / 86400000) : 365;
  const freshness = Math.max(0, 4 * (1 - ageDays / 14));
  return usage + freshness;
}

// 分类排序热度：把成员内容的热度聚合到分类维度，再做小样本降权。
//   - 不做小样本降权，一个只有 1 条爆款内容的分类会长期霸榜；
//   - 只按总热度排，内容条数最多的分类会永远第一（等于排「规模」而不是「有用程度」）。
// 所以用「密度」为主、规模和新鲜度为辅：
//   分类热度 = 质量密度 + 1.0×log2(1+在用条数) + 2.0×log2(1+近14天新增条数) + 新鲜度
//   质量密度 = Σ成员热度 / (在用条数 + 3)      ← +3 即小样本降权（k=3）：1 条只算 1/4 权重，10 条算 10/13
//   新鲜度   = max(0, 4 × (1 − 距最新一条内容发布天数 / 14))
// 只在用（active）内容参与统计；空分类热度为 0，排在最后并按名称排序，保证筛选栏顺序稳定。
function traditionalTypeHeatRanking(items) {
  const nowTs = Date.now();
  const groups = new Map();
  items.filter(item => item.status === "active").forEach(item => {
    const key = text(item.type);
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  const ranking = new Map();
  groups.forEach((members, name) => {
    const count = members.length;
    const usage = members.reduce((sum, item) => sum + traditionalHeatScore(item), 0);
    const density = usage / (count + 3);
    const scale = Math.log2(1 + count);
    const recent = members.filter(item => {
      const at = Date.parse(item.createdAt || item.updatedAt || "") || 0;
      return at && (nowTs - at) / 86400000 <= 14;
    }).length;
    const momentum = 2 * Math.log2(1 + recent);
    const latest = members.reduce((max, item) => Math.max(max, Date.parse(item.createdAt || item.updatedAt || "") || 0), 0);
    const ageDays = latest ? Math.max(0, (nowTs - latest) / 86400000) : 365;
    const freshness = Math.max(0, 4 * (1 - ageDays / 14));
    ranking.set(name, { count, heat: density + scale + momentum + freshness });
  });
  return ranking;
}

function traditionalItemForAction(state, actor, id, { edit = false } = {}) {
  const item = state.traditionalSearchItems.find(entry => entry.id === id);
  if (!item) throw new ApiError(404, "TRADITIONAL_ITEM_NOT_FOUND", "内容不存在");
  if (edit && item.createdBy !== actor.id && !canManageKnowledge(actor)) throw new ApiError(403, "FORBIDDEN", "只有内容作者、知识管理员或系统管理员可以编辑");
  if (!edit && item.createdBy !== actor.id && !canManageKnowledge(actor)) throw new ApiError(403, "FORBIDDEN", "只有内容作者、知识管理员或系统管理员可以停用和恢复");
  return item;
}

function decodeTraditionalFile(raw) {
  const name = text(raw?.name);
  const mimeType = text(raw?.mimeType) || "application/octet-stream";
  const base64 = text(raw?.base64).replace(/^data:[^;]+;base64,/, "");
  const extension = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  if (!name || !base64) throw new ApiError(400, "VALIDATION_ERROR", "请选择要上传的文件", { field: "file" });
  if (TRADITIONAL_SEARCH_BLOCKED_EXTENSIONS.has(extension)) throw new ApiError(422, "FILE_TYPE_BLOCKED", "不允许上传可执行文件");
  let bytes;
  try { bytes = Buffer.from(base64, "base64"); } catch { throw new ApiError(400, "INVALID_FILE", "文件内容无效"); }
  if (!bytes.length || bytes.length > TRADITIONAL_SEARCH_MAX_FILE_BYTES) throw new ApiError(422, "FILE_TOO_LARGE", "单个附件不能超过20MB");
  const signature = bytes.subarray(0, 2).toString("ascii");
  const sample = bytes.subarray(0, Math.min(bytes.length, 1024 * 1024)).toString("latin1");
  if (signature === "MZ" || sample.includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE")) throw new ApiError(422, "FILE_SECURITY_BLOCKED", "文件安全检查未通过");
  return { name, mimeType, extension, bytes, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}

export function notes(req,parts,method,input,user){return tx(async c=>{
 if(method!=='GET')await c.query('select pg_advisory_xact_lock(78232)')
 const list=async(q,v)=>(await rows(q,v,c)).map(o=>Object.fromEntries(Object.entries(o).map(([k,v])=>[k.replace(/_(.)/g,(_,x)=>x.toUpperCase()),v instanceof Date?v.toISOString():v])))
 const state={accounts:await list('select id,username,display_name from app.accounts'),
 traditionalSearchItems:await list('select n.*,t.name as type,array(select file_id from app.file_links where note_id=n.id order by sort_order) attachment_ids from app.notes n join app.note_types t on n.type_id=t.id'),
 traditionalSearchTypes:await list('select *,is_builtin as built_in from app.note_types order by sort_order'),
 traditionalSearchFiles:await list("select id,original_name name,extension,mime_type,size_bytes::int size,sha256,uploaded_by,uploaded_at,deleted_at,case when id=$1 then encode(payload,'base64') end content_base64 from app.files where purpose='note'",[parts[3]==='download'?parts[2]:null]),traditionalSearchAudit:parts[1]==='stats'&&user.role==='admin'?await list("select l.id,entity_id item_id,action,summary,actor_id,a.display_name actor_name,occurred_at as at from audit.change_log l left join app.accounts a on a.id=l.actor_id where entity_type='note'"):[]}
 const prev=new Set(state.traditionalSearchFiles.map(f=>f.id)),actorFrom=()=>user,bodyOf=()=>input,saveState=()=>writeNotes(c,state,prev)
  if (parts[0] === "traditional-search") {
    const actor = actorFrom(req, state);
    const url = new URL(req.url);
    const canPublish = canManageKnowledge(actor);

    if (method === "GET" && parts.length === 1) {
      const query = text(url.searchParams.get("q"));
      const type = text(url.searchParams.get("type"));
      const status = text(url.searchParams.get("status"));
      const mine = url.searchParams.get("mine") === "1";
      // 「查看已停用内容」按权限表只给知识管理员及以上；普通用户即便传 status=disabled 也只会拿到 active。
      const canViewDisabled = canPublish;
      const showDisabled = status === "disabled" && canViewDisabled;
      const offset = Math.max(0, Number(url.searchParams.get("offset") || 0));
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 20), 1), 100);
      const files = new Map(state.traditionalSearchFiles.map(file => [file.id, file]));
      const visible = state.traditionalSearchItems
        // mine 只限定「是谁的」，状态照旧由 showDisabled 决定；
        // 否则「我发布的」会把已停用的也算进去，条数比「全部」还多。
        .filter(item => !mine || item.createdBy === actor.id)
        .filter(item => (showDisabled ? item.status === "disabled" : item.status === "active"))
        .filter(item => !type || type === "全部" || item.type === type)
        .map(item => ({ ...item, _attachmentNames: (item.attachmentIds || []).map(id => files.get(id)?.name).filter(Boolean) }))
        .map(item => ({ item, score: traditionalSearchScore(item, query), heat: traditionalHeatScore(item) }))
        .filter(entry => !query || entry.score > 0)
        .sort((a, b) => (b.score - a.score) || (b.heat - a.heat) || String(b.item.createdAt).localeCompare(String(a.item.createdAt)));
      // 分类筛选栏按分类热度排：热度高的分类排前面，空分类热度为 0 落到末尾并按名称稳定排序。
      const typeRanking = traditionalTypeHeatRanking(state.traditionalSearchItems);
      const rankedTypes = traditionalTypes(state).filter(item => item.status === "active").sort((a, b) => {
        const left = typeRanking.get(a.name) || { count: 0, heat: 0 };
        const right = typeRanking.get(b.name) || { count: 0, heat: 0 };
        return (right.heat - left.heat) || (right.count - left.count) || a.name.localeCompare(b.name, "zh-CN");
      });
      return {
        items: visible.slice(offset, offset + limit).map(entry => publicTraditionalItem(state, entry.item)),
        total: visible.length,
        offset,
        limit,
        hasMore: offset + limit < visible.length,
        types: rankedTypes,
        role: actor.role,
        accountId: actor.id,
        canPublish,
        canManageTypes: canPublish,
        canViewDisabled,
        canViewStats: actor.role === "admin"
      };
    }

    if (parts[1] === "types") {
      if (method === "GET" && parts.length === 2) return { items: traditionalTypes(state), canAdd: canPublish, canManage: canPublish };
      if (method === "POST" && parts.length === 2) {
        if (!canPublish) throw new ApiError(403, "FORBIDDEN", "只有知识管理员和系统管理员可以新增分类");
        const body = await bodyOf(req);
        const name = validateTraditionalTypeName(body.name);
        if (traditionalTypeByName(state, name)) throw new ApiError(409, "TYPE_EXISTS", "分类名称已存在", { field: "name" });
        const item = ensureTraditionalType(state, name, actor);
        await saveState(state);
        return { item, items: traditionalTypes(state) };
      }
      if ((method === "PATCH" || method === "POST") && parts.length === 3) {
        if (!canPublish) throw new ApiError(403, "FORBIDDEN", "只有知识管理员和系统管理员可以改名、停用或迁移分类");
        const body = await bodyOf(req);
        const allTypes = traditionalTypes(state);
        const current = allTypes.find(item => item.id === parts[2]);
        if (!current) throw new ApiError(404, "TYPE_NOT_FOUND", "分类不存在");
        let stored = state.traditionalSearchTypes.find(item => item.id === current.id);
        if (!stored) {
          stored = { ...current, updatedAt: now(), updatedBy: actor.id };
          state.traditionalSearchTypes.push(stored);
        }
        if (body.action === "rename") {
          const nextName = validateTraditionalTypeName(body.name);
          if (traditionalTypes(state).some(item => item.id !== stored.id && item.name === nextName)) throw new ApiError(409, "TYPE_EXISTS", "分类名称已存在", { field: "name" });
          const previousName = stored.name;
          stored.name = nextName;
          stored.updatedAt = now();
          stored.updatedBy = actor.id;
          state.traditionalSearchItems.filter(item => item.type === previousName).forEach(item => { item.type = nextName; item.updatedAt = now(); item.updatedBy = actor.id; traditionalAudit(state, item, actor, "type_renamed", `${previousName} → ${nextName}`); });
        } else if (body.action === "disable") {
          if (current.name === "其他") throw new ApiError(409, "TYPE_PROTECTED", "“其他”分类不可停用");
          const replacementName = validateTraditionalTypeName(body.replacementName);
          if (replacementName === current.name) throw new ApiError(400, "VALIDATION_ERROR", "替代分类不能与原分类相同", { field: "replacementName" });
          const replacement = ensureTraditionalType(state, replacementName, actor);
          state.traditionalSearchItems.filter(item => item.type === current.name).forEach(item => { item.type = replacement.name; item.updatedAt = now(); item.updatedBy = actor.id; traditionalAudit(state, item, actor, "type_migrated", `${current.name} → ${replacement.name}`); });
          stored.status = "disabled";
          stored.updatedAt = now();
          stored.updatedBy = actor.id;
        } else throw new ApiError(400, "VALIDATION_ERROR", "action 只允许 rename 或 disable", { field: "action" });
        await saveState(state);
        return { item: stored, items: traditionalTypes(state) };
      }
    }

    if (parts[1] === "files") {
      if (method === "POST" && parts.length === 2) {
        if (!canPublish) throw new ApiError(403, "FORBIDDEN", "只有知识管理员和系统管理员可以上传附件");
        const body = await bodyOf(req);
        const decoded = decodeTraditionalFile(body.file);
        const duplicate = state.traditionalSearchFiles.find(file => file.sha256 === decoded.sha256 && file.uploadedBy === actor.id && !file.deletedAt);
        if (duplicate) return { file: traditionalFileMeta(duplicate), reused: true };
        const file = { id: randomUUID(), name: decoded.name, mimeType: decoded.mimeType, extension: decoded.extension, size: decoded.size, sha256: decoded.sha256, uploadedBy: actor.id, uploadedAt: now(), deletedAt: null, gitPath: null };
        file.contentBase64 = decoded.bytes.toString("base64");
        state.traditionalSearchFiles.push(file);
        await saveState(state);
        return { file: traditionalFileMeta(file) };
      }
      if (method === "GET" && parts.length >= 3) {
        const file = state.traditionalSearchFiles.find(entry => entry.id === parts[2] && !entry.deletedAt);
        const linkedItems = state.traditionalSearchItems.filter(item => (item.attachmentIds || []).includes(parts[2]));
        const accessible = linkedItems.some(item => item.status === "active" || item.createdBy === actor.id || canPublish);
        if (!file || !accessible) throw new ApiError(404, "FILE_NOT_FOUND", "附件不存在或不可访问");
        if (parts[3] === "download") {
          let base64 = text(file.contentBase64);
          if (!base64) throw new ApiError(404, "FILE_CONTENT_MISSING", "附件内容不存在");
          return { file: traditionalFileMeta(file), base64 };
        }
        return { file: traditionalFileMeta(file) };
      }
    }

    if (parts[1] === "stats") {
      if (actor.role !== "admin") throw new ApiError(403, "FORBIDDEN", "只有系统管理员可以查看使用统计");
      if (method === "GET" && parts.length === 2) {
        const items = state.traditionalSearchItems.map(item => publicTraditionalItem(state, item)).sort((a, b) => traditionalHeatScore(b) - traditionalHeatScore(a));
        return { summary: { views: items.reduce((sum, item) => sum + item.viewCount, 0), copies: items.reduce((sum, item) => sum + item.copyCount, 0), usedItems: items.filter(item => item.viewCount || item.copyCount).length, totalItems: items.length }, items: items.slice(0, 100) };
      }
      if (method === "GET" && parts.length === 3) {
        const item = state.traditionalSearchItems.find(entry => entry.id === parts[2]);
        if (!item) throw new ApiError(404, "TRADITIONAL_ITEM_NOT_FOUND", "内容不存在");
        return { item: publicTraditionalItem(state, item), audit: state.traditionalSearchAudit.filter(entry => entry.itemId === item.id).sort((a, b) => String(b.at).localeCompare(String(a.at))) };
      }
    }

    if (parts[1] === "items") {
      if (method === "POST" && parts.length === 2) {
        if (!canPublish) throw new ApiError(403, "FORBIDDEN", "只有知识管理员和系统管理员可以发布内容");
        const body = await bodyOf(req);
        const input = normalizeTraditionalInput(body, state, actor);
        const similar = state.traditionalSearchItems.filter(item => item.status === "active").map(item => ({ item, score: traditionalSearchScore(item, input.title) })).filter(entry => entry.score > 0).sort((a, b) => b.score - a.score).slice(0, 3).map(entry => publicTraditionalItem(state, entry.item));
        const timestamp = now();
        const item = { id: randomUUID(), ...input, status: "active", viewCount: 0, copyCount: 0, createdAt: timestamp, updatedAt: timestamp, createdBy: actor.id, updatedBy: actor.id };
        state.traditionalSearchItems.push(item);
        traditionalAudit(state, item, actor, "created", "创建内容");
        await saveState(state);
        return { item: publicTraditionalItem(state, item), similar };
      }
      if (parts.length >= 3) {
        const id = parts[2];
        if (method === "PATCH" && parts.length === 3) {
          const item = traditionalItemForAction(state, actor, id, { edit: true });
          const input = normalizeTraditionalInput(await bodyOf(req), state, actor, item);
          Object.assign(item, input, { updatedAt: now(), updatedBy: actor.id });
          traditionalAudit(state, item, actor, "edited", "修改标题、分类或正文");
          await saveState(state);
          return { item: publicTraditionalItem(state, item) };
        }
        if (method === "POST" && parts[3] === "status") {
          const body = await bodyOf(req);
          const item = traditionalItemForAction(state, actor, id);
          const nextStatus = body.status === "active" ? "active" : body.status === "disabled" ? "disabled" : "";
          if (!nextStatus) throw new ApiError(400, "VALIDATION_ERROR", "status 只允许 active 或 disabled", { field: "status" });
          item.status = nextStatus;
          item.updatedAt = now();
          item.updatedBy = actor.id;
          traditionalAudit(state, item, actor, nextStatus === "active" ? "restored" : "disabled", nextStatus === "active" ? "恢复内容" : "停用内容");
          await saveState(state);
          return { item: publicTraditionalItem(state, item) };
        }
        if (method === "POST" && ["view", "copy"].includes(parts[3])) {
          const item = state.traditionalSearchItems.find(entry => entry.id === id && (entry.status === "active" || entry.createdBy === actor.id || canPublish));
          if (!item) throw new ApiError(404, "TRADITIONAL_ITEM_NOT_FOUND", "内容不存在");
          if (parts[3] === "view") item.viewCount = Number(item.viewCount || 0) + 1;
          else item.copyCount = Number(item.copyCount || 0) + 1;
          await saveState(state);
          return { viewCount: Number(item.viewCount || 0), copyCount: Number(item.copyCount || 0) };
        }
      }
    }
  }
fail(404,'未找到')})}
