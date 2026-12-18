import { db } from './index';

export interface WebDavConfig {
  webdavUrl: string;
  webdavUser: string;
  webdavPass: string;
  webdavFile?: string;
}

export interface WebDavSyncResult {
  action: 'merged' | 'uploaded' | 'downloaded';
  progressCount: number;
  wrongCount: number;
  dailyCount: number;
  syncedAt: number;
  syncRev: number;
}

interface RawHttpResponse {
  status: number;
  body: string;
  headers?: Record<string, string>;
}

const DEFAULT_TIMEOUT = 30000;

export function isWebDavConfigured(cfg: Partial<WebDavConfig> | null | undefined): boolean {
  return Boolean(cfg && cfg.webdavUrl && cfg.webdavUrl.trim());
}

export function canUseNativeWebDavHttp(): boolean {
  const win = window as any;
  if (win.mygo && typeof win.mygo.call === 'function') return true;
  if (
    win.Capacitor &&
    typeof win.Capacitor.isNativePlatform === 'function' &&
    win.Capacitor.isNativePlatform() &&
    typeof win.Capacitor.nativePromise === 'function'
  ) {
    return true;
  }
  return false;
}

export function resolveUrls(cfg: WebDavConfig): { dirUrl: string; fileUrl: string } {
  const raw = String(cfg.webdavUrl || '').trim();
  if (!/^https?:\/\//i.test(raw)) {
    throw new Error('WebDAV 地址需要以 http:// 或 https:// 开头');
  }
  const rawFile = String(cfg.webdavFile || 'ciyu-sync.json')
    .trim()
    .replace(/^\/+/, '');

  if (/\.json$/i.test(raw)) {
    const idx = raw.lastIndexOf('/');
    return {
      dirUrl: idx > 8 ? raw.slice(0, idx + 1) : raw + '/',
      fileUrl: raw
    };
  }

  const baseDir = raw.endsWith('/') ? raw : `${raw}/`;
  const segments = rawFile
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);

  if (!segments.length) {
    return { dirUrl: baseDir, fileUrl: `${baseDir}ciyu-sync.json` };
  }

  // 如果最后一段不带 .json，视为目录路径，自动追加 ciyu-sync.json
  if (!/\.json$/i.test(segments[segments.length - 1])) {
    segments.push('ciyu-sync.json');
  }

  const encoded = segments.map((s) => encodeURIComponent(s));
  const fileUrl = `${baseDir}${encoded.join('/')}`;
  const dirSegments = encoded.slice(0, -1);
  const dirUrl = dirSegments.length ? `${baseDir}${dirSegments.join('/')}/` : baseDir;
  return { dirUrl, fileUrl };
}

function encodeBasicAuth(user: string, pass: string): string {
  const bytes = new TextEncoder().encode(`${user}:${pass}`);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `Basic ${btoa(binary)}`;
}

function buildHeaders(cfg: WebDavConfig, extra: Record<string, string> = {}): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (cfg.webdavUser || cfg.webdavPass) {
    headers.Authorization = encodeBasicAuth(cfg.webdavUser || '', cfg.webdavPass || '');
  }
  return headers;
}

async function rawRequest(
  method: string,
  url: string,
  headers: Record<string, string>,
  body = '',
  timeoutMs = DEFAULT_TIMEOUT
): Promise<RawHttpResponse> {
  const win = window as any;

  // 1. Desktop (MyGo native Go net/http)
  if (win.mygo && typeof win.mygo.call === 'function') {
    const res = await win.mygo.call('DesktopService.HttpRequest', {
      method,
      url,
      headers,
      body,
      timeoutMs
    });
    return {
      status: Number(res?.status) || 0,
      body: typeof res?.body === 'string' ? res.body : String(res?.body ?? ''),
      headers: res?.headers || {}
    };
  }

  // 2. Android (CapacitorHttp)
  if (
    win.Capacitor &&
    typeof win.Capacitor.isNativePlatform === 'function' &&
    win.Capacitor.isNativePlatform() &&
    typeof win.Capacitor.nativePromise === 'function'
  ) {
    const payload: Record<string, unknown> = {
      url,
      method,
      headers,
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      responseType: 'text'
    };
    if (body) payload.data = body;
    const res = await win.Capacitor.nativePromise('CapacitorHttp', 'request', payload);
    return {
      status: Number(res?.status) || 0,
      body: typeof res?.data === 'string' ? res.data : res?.data ? JSON.stringify(res.data) : '',
      headers: res?.headers || {}
    };
  }

  // 3. Browser fetch fallback
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body || undefined,
      signal: controller.signal
    });
    const text = await res.text();
    const resHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      resHeaders[k.toLowerCase()] = v;
    });
    return { status: res.status, body: text, headers: resHeaders };
  } catch (err: any) {
    if (err?.name === 'AbortError') throw new Error('WebDAV 请求超时，请检查网络或服务器地址');
    if (err instanceof TypeError) {
      throw new Error('浏览器请求被 CORS 拦截或地址不可达（Android 与桌面端走原生通道不受 CORS 限制）');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function describeStatus(status: number, action: string): string {
  if (status === 401 || status === 403) return `${action}失败（HTTP ${status}）：账号或应用密码无效`;
  if (status === 404) return `${action}失败（HTTP 404）：远端目录或文件不存在`;
  if (status === 405) return `${action}失败（HTTP 405）：服务器不支持该 WebDAV 方法`;
  if (status === 409) return `${action}失败（HTTP 409）：父目录不存在，请先在网盘中创建上级目录`;
  return `${action}失败（HTTP ${status || '网络错误'}）`;
}

export async function testWebDavConnection(cfg: WebDavConfig): Promise<{
  ok: boolean;
  dirExists: boolean;
  remoteExists: boolean;
  latency: number;
}> {
  const { dirUrl, fileUrl } = resolveUrls(cfg);
  const started = performance.now();

  let res: RawHttpResponse;
  try {
    res = await rawRequest('PROPFIND', dirUrl, buildHeaders(cfg, { Depth: '0' }), '', 15000);
  } catch {
    res = await rawRequest('HEAD', dirUrl, buildHeaders(cfg), '', 15000);
  }

  if (res.status === 401 || res.status === 403) {
    throw new Error(describeStatus(res.status, '连接验证'));
  }

  const dirExists = res.status >= 200 && res.status < 300;
  if (!dirExists && res.status !== 404) {
    throw new Error(describeStatus(res.status, '连接验证'));
  }

  let remoteExists = false;
  if (dirExists) {
    try {
      const fileRes = await rawRequest('HEAD', fileUrl, buildHeaders(cfg), '', 10000);
      remoteExists = fileRes.status >= 200 && fileRes.status < 300;
    } catch {
      remoteExists = false;
    }
  }

  return {
    ok: true,
    dirExists,
    remoteExists,
    latency: Math.round(performance.now() - started)
  };
}

async function putSnapshot(
  cfg: WebDavConfig,
  jsonText: string,
  ifMatchEtag?: string
): Promise<{ status: number; etag: string }> {
  const { dirUrl, fileUrl } = resolveUrls(cfg);
  const extra: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8' };
  if (ifMatchEtag) extra['If-Match'] = ifMatchEtag;
  const headers = buildHeaders(cfg, extra);
  let res = await rawRequest('PUT', fileUrl, headers, jsonText);

  // 412 表示另一台设备刚写入了更新版本，交由上层重新拉取合并后重试
  if (res.status === 412) {
    return { status: 412, etag: '' };
  }

  // 若目录尚不存在（404 / 409），尝试 MKCOL 自动创建后重试一次
  if (res.status === 404 || res.status === 409) {
    const mk = await rawRequest('MKCOL', dirUrl, buildHeaders(cfg), '');
    if ((mk.status >= 200 && mk.status < 300) || mk.status === 405) {
      res = await rawRequest('PUT', fileUrl, headers, jsonText);
    }
  }

  if (res.status < 200 || res.status >= 300) {
    throw new Error(describeStatus(res.status, '上传'));
  }
  return { status: res.status, etag: res.headers?.etag || '' };
}

async function getRemoteSnapshot(cfg: WebDavConfig): Promise<{ data: any; etag: string } | null> {
  const { fileUrl } = resolveUrls(cfg);
  const res = await rawRequest('GET', fileUrl, buildHeaders(cfg));
  if (res.status === 404) return null;
  if (res.status < 200 || res.status >= 300) {
    throw new Error(describeStatus(res.status, '拉取'));
  }
  try {
    return {
      data: JSON.parse(res.body),
      etag: res.headers?.etag || ''
    };
  } catch {
    throw new Error('云端同步文件不是合法 JSON');
  }
}

/**
 * 版本化无损双向合并（LWW + 单调不减 + 软删除墓碑）：
 * - syncMeta.rev: 取 max(localRev, remoteRev) + 1
 * - deletedWrong: 合并两侧错词删除墓碑；若删除时间晚于对方 last_at，则保持删除不复活
 * - progress: 按 word_id 取 last_seen 较新者调度状态，累计次数不倒退
 * - wrong: 按 word_id 取 last_at 较新者状态（含掌握标记），wrong_count 取较大值
 * - analyses: 按 word_id 取 updated_at 较新者
 * - daily: 按 day 取较大值
 * - session: 按 syncMeta.sessionUpdatedAt 取最近操作过的会话
 */
export function mergeSnapshots(local: any, remote: any) {
  const localMeta = local.syncMeta || {};
  const remoteMeta = remote.syncMeta || {};

  // 合并错词删除墓碑（保留 90 天内最新删除时间）
  const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const deletedWrong: Record<string, number> = {};
  for (const src of [localMeta.deletedWrong, remoteMeta.deletedWrong]) {
    if (!src || typeof src !== 'object') continue;
    for (const [id, ts] of Object.entries(src)) {
      const n = Number(ts) || 0;
      if (n >= cutoff && n > (deletedWrong[id] || 0)) {
        deletedWrong[id] = n;
      }
    }
  }

  const progressMap = new Map<string, any>();
  for (const row of local.progress || []) {
    if (row?.word_id) progressMap.set(row.word_id, { ...row });
  }
  for (const row of remote.progress || []) {
    if (!row?.word_id) continue;
    const prev = progressMap.get(row.word_id);
    if (!prev) {
      progressMap.set(row.word_id, { ...row });
    } else {
      const remoteNewer = (Number(row.last_seen) || 0) >= (Number(prev.last_seen) || 0);
      const base = remoteNewer ? { ...row } : { ...prev };
      base.seen_count = Math.max(Number(prev.seen_count) || 0, Number(row.seen_count) || 0);
      base.correct_count = Math.max(Number(prev.correct_count) || 0, Number(row.correct_count) || 0);
      base.wrong_count = Math.max(Number(prev.wrong_count) || 0, Number(row.wrong_count) || 0);
      progressMap.set(row.word_id, base);
    }
  }

  const wrongMap = new Map<string, any>();
  for (const row of local.wrong || []) {
    if (row?.word_id) wrongMap.set(row.word_id, { ...row });
  }
  for (const row of remote.wrong || []) {
    if (!row?.word_id) continue;
    const prev = wrongMap.get(row.word_id);
    if (!prev) {
      wrongMap.set(row.word_id, { ...row });
    } else {
      const remoteNewer = (Number(row.last_at) || 0) >= (Number(prev.last_at) || 0);
      const base = remoteNewer ? { ...row } : { ...prev };
      base.wrong_count = Math.max(Number(prev.wrong_count) || 0, Number(row.wrong_count) || 0);
      wrongMap.set(row.word_id, base);
    }
  }
  // 应用错词删除墓碑：若移出时间晚于该错词最近修改时间，则保持移出状态
  for (const [id, row] of wrongMap.entries()) {
    const delAt = deletedWrong[id] || 0;
    if (delAt > (Number(row.last_at) || 0)) {
      wrongMap.delete(id);
    }
  }

  const analysesMap = new Map<string, any>();
  for (const row of local.analyses || []) {
    if (row?.word_id) analysesMap.set(row.word_id, { ...row });
  }
  for (const row of remote.analyses || []) {
    if (!row?.word_id) continue;
    const prev = analysesMap.get(row.word_id);
    if (!prev || (Number(row.updated_at) || 0) >= (Number(prev.updated_at) || 0)) {
      analysesMap.set(row.word_id, { ...row });
    }
  }

  const dailyMap = new Map<string, any>();
  for (const row of local.daily || []) {
    if (row?.day) dailyMap.set(row.day, { day: row.day, count: Number(row.count) || 0 });
  }
  for (const row of remote.daily || []) {
    if (!row?.day) continue;
    const prev = dailyMap.get(row.day);
    dailyMap.set(row.day, {
      day: row.day,
      count: Math.max(Number(prev?.count) || 0, Number(row.count) || 0)
    });
  }

  const localSessionTs = Number(localMeta.sessionUpdatedAt) || 0;
  const remoteSessionTs = Number(remoteMeta.sessionUpdatedAt) || 0;
  const pickRemoteSession =
    remote.session &&
    Array.isArray(remote.session.ids) &&
    remote.session.ids.length > 0 &&
    (remoteSessionTs > localSessionTs || !(local.session && local.session.ids?.length));

  const nextRev = Math.max(Number(localMeta.rev) || 0, Number(remoteMeta.rev) || 0) + 1;

  return {
    ...local,
    exportedAt: new Date().toISOString(),
    syncMeta: {
      rev: nextRev,
      deviceId: localMeta.deviceId || '',
      sessionUpdatedAt: Math.max(localSessionTs, remoteSessionTs),
      deletedWrong
    },
    progress: [...progressMap.values()],
    wrong: [...wrongMap.values()],
    analyses: [...analysesMap.values()],
    daily: [...dailyMap.values()].sort((a, b) => a.day.localeCompare(b.day)),
    session: pickRemoteSession ? remote.session : local.session || null
  };
}

export async function syncWebDav(cfg: WebDavConfig): Promise<WebDavSyncResult> {
  const MAX_RETRIES = 2;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const local = JSON.parse(db.exportData());
    const remoteRes = await getRemoteSnapshot(cfg);

    if (!remoteRes) {
      const nextRev = (Number(local.syncMeta?.rev) || 0) + 1;
      local.syncMeta = { ...(local.syncMeta || {}), rev: nextRev };
      await putSnapshot(cfg, JSON.stringify(local, null, 2));
      const syncedAt = Date.now();
      db.saveSettings({ webdavLastSync: syncedAt, webdavSyncRev: nextRev });
      return {
        action: 'uploaded',
        progressCount: local.progress.length,
        wrongCount: local.wrong.length,
        dailyCount: local.daily.length,
        syncedAt,
        syncRev: nextRev
      };
    }

    const merged = mergeSnapshots(local, remoteRes.data);
    const nextRev = Number(merged.syncMeta?.rev) || 1;
    const putRes = await putSnapshot(cfg, JSON.stringify(merged, null, 2), remoteRes.etag || undefined);

    if (putRes.status === 412 && attempt < MAX_RETRIES) {
      // 另一台设备并发写入了更新版本：重新拉取并再次合并
      continue;
    }
    if (putRes.status === 412) {
      throw new Error('云端版本并发冲突，请稍后重试同步');
    }

    await db.importData(merged);
    const syncedAt = Date.now();
    db.saveSettings({ webdavLastSync: syncedAt, webdavSyncRev: nextRev });

    return {
      action: 'merged',
      progressCount: merged.progress.length,
      wrongCount: merged.wrong.length,
      dailyCount: merged.daily.length,
      syncedAt,
      syncRev: nextRev
    };
  }

  throw new Error('同步重试次数超限，请稍后再试');
}

export async function uploadWebDav(cfg: WebDavConfig): Promise<WebDavSyncResult> {
  const parsed = JSON.parse(db.exportData());
  const nextRev = (Number(parsed.syncMeta?.rev) || 0) + 1;
  parsed.syncMeta = { ...(parsed.syncMeta || {}), rev: nextRev };
  await putSnapshot(cfg, JSON.stringify(parsed, null, 2));
  const syncedAt = Date.now();
  db.saveSettings({ webdavLastSync: syncedAt, webdavSyncRev: nextRev });
  return {
    action: 'uploaded',
    progressCount: parsed.progress.length,
    wrongCount: parsed.wrong.length,
    dailyCount: parsed.daily.length,
    syncedAt,
    syncRev: nextRev
  };
}

export async function downloadWebDav(cfg: WebDavConfig): Promise<WebDavSyncResult> {
  const remoteRes = await getRemoteSnapshot(cfg);
  if (!remoteRes) {
    throw new Error('云端还没有同步文件，请先上传或执行双向同步');
  }
  const remote = remoteRes.data;
  await db.importData(remote);
  const syncedAt = Date.now();
  const remoteRev = Number(remote?.syncMeta?.rev) || Number(db.getSettings().webdavSyncRev) || 1;
  db.saveSettings({ webdavLastSync: syncedAt, webdavSyncRev: remoteRev });
  return {
    action: 'downloaded',
    progressCount: Array.isArray(remote.progress) ? remote.progress.length : 0,
    wrongCount: Array.isArray(remote.wrong) ? remote.wrong.length : 0,
    dailyCount: Array.isArray(remote.daily) ? remote.daily.length : 0,
    syncedAt,
    syncRev: remoteRev
  };
}


/* ---------------------------------------------------------- auto-sync -- */
export interface AutoSyncOutcome {
  ok: boolean;
  result?: WebDavSyncResult;
  error?: string;
}

type AutoSyncCallback = (outcome: AutoSyncOutcome) => void;

let syncInFlight = false;
let pendingResync = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let lastCallback: AutoSyncCallback | null = null;

export function isAutoSyncEnabled(settings: any): boolean {
  return Boolean(isWebDavConfigured(settings) && settings?.webdavAutoSync !== false);
}

async function runLockedAutoSync(onDone?: AutoSyncCallback) {
  if (onDone) lastCallback = onDone;
  if (syncInFlight) {
    pendingResync = true;
    return;
  }
  const settings = db.getSettings();
  if (!isAutoSyncEnabled(settings)) return;

  syncInFlight = true;
  pendingResync = false;
  try {
    const result = await syncWebDav({
      webdavUrl: settings.webdavUrl,
      webdavUser: settings.webdavUser,
      webdavPass: settings.webdavPass,
      webdavFile: settings.webdavFile
    });
    lastCallback?.({ ok: true, result });
  } catch (err: any) {
    lastCallback?.({ ok: false, error: err?.message || '自动同步失败' });
  } finally {
    syncInFlight = false;
    if (pendingResync) {
      pendingResync = false;
      void runLockedAutoSync();
    }
  }
}

export function scheduleAutoSync(
  onDone?: AutoSyncCallback,
  options: { immediate?: boolean; delayMs?: number } = {}
) {
  if (onDone) lastCallback = onDone;
  const settings = db.getSettings();
  if (!isAutoSyncEnabled(settings)) return;

  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  if (options.immediate) {
    void runLockedAutoSync(onDone);
    return;
  }

  const delay = options.delayMs ?? 8000;
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void runLockedAutoSync(onDone);
  }, delay);
}

export function flushPendingAutoSync(onDone?: AutoSyncCallback) {
  if (!debounceTimer) return;
  clearTimeout(debounceTimer);
  debounceTimer = null;
  void runLockedAutoSync(onDone);
}

export function syncIfStale(onDone?: AutoSyncCallback, minIntervalMs = 60000) {
  const settings = db.getSettings();
  if (!isAutoSyncEnabled(settings)) return;
  const last = Number(settings.webdavLastSync) || 0;
  if (Date.now() - last < minIntervalMs) return;
  void runLockedAutoSync(onDone);
}
