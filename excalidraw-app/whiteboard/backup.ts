/**
 * 无限白板：云端备份（WebDAV / 微软云盘 OneDrive / 谷歌云盘 Google Drive）。
 *
 * 纯前端实现，所有配置与授权令牌只保存在当前浏览器的 localStorage 里：
 * - WebDAV：Basic Auth + HTTP PUT，直接写进用户提供的目录地址；
 * - OneDrive：OAuth 2.0 授权码 + PKCE（Azure 应用注册的「单页应用程序」平台），
 *   写入 Graph `special/approot`（应用专属目录）下的同名 JSON；
 * - Google Drive：OAuth 2.0 授权码 + PKCE，写入应用创建的 JSON 文件（drive.file 权限）。
 *
 * 这个模块只负责「配置存取 / OAuth 换令牌 / 上传」这些纯逻辑，
 * 状态与 UI 通知由 store.ts 统一管理。
 */

export type BackupProviderId = "webdav" | "onedrive" | "gdrive";
export type OAuthBackupProviderId = "onedrive" | "gdrive";

export interface WebDavConfig {
  enabled: boolean;
  /** 备份目录地址（以 / 结尾更佳），例如 https://dav.example.com/remote.php/dav/files/me/whiteboard/ */
  url: string;
  username: string;
  password: string;
}

export interface OAuthAppConfig {
  enabled: boolean;
  /** OAuth 应用（客户端）ID */
  clientId: string;
}

export interface GDriveConfig extends OAuthAppConfig {
  /** 「Web 应用」类型的 OAuth 客户端换令牌时必填（会随浏览器保存，仅适合自部署） */
  clientSecret: string;
}

export interface BackupConfig {
  webdav: WebDavConfig;
  onedrive: OAuthAppConfig;
  gdrive: GDriveConfig;
}

export interface BackupToken {
  accessToken: string;
  refreshToken: string | null;
  /** 毫秒时间戳；0 表示未知 */
  expiresAt: number;
  /** 账号标识（邮箱 / 用户名），仅用于展示 */
  account: string | null;
  clientId?: string;
  clientSecret?: string;
}

export type BackupTokens = Partial<Record<OAuthBackupProviderId, BackupToken>>;

export interface BackupProviderStatus {
  syncing: boolean;
  /** null = 还没同步过 */
  ok: boolean | null;
  lastSyncAt: number | null;
  error: string | null;
}

export type BackupStatusMap = Record<BackupProviderId, BackupProviderStatus>;

// ---------------------------------------------------------------------------
// 本地存储
// ---------------------------------------------------------------------------

const CONFIG_KEY = "infinite-whiteboard:backup-config";
const TOKENS_KEY = "infinite-whiteboard:backup-tokens";
const GDRIVE_IDS_KEY = "infinite-whiteboard:backup-gdrive-ids";
const OAUTH_PENDING_KEY = "infinite-whiteboard:backup-oauth-pending";
export const OAUTH_RETURN_PARAM = "wb_oauth";

export function defaultBackupConfig(): BackupConfig {
  return {
    webdav: { enabled: false, url: "", username: "", password: "" },
    onedrive: { enabled: false, clientId: "" },
    gdrive: { enabled: false, clientId: "", clientSecret: "" },
  };
}

export function defaultProviderStatus(): BackupProviderStatus {
  return { syncing: false, ok: null, lastSyncAt: null, error: null };
}

export function defaultBackupStatus(): BackupStatusMap {
  return {
    webdav: defaultProviderStatus(),
    onedrive: defaultProviderStatus(),
    gdrive: defaultProviderStatus(),
  };
}

const asString = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;

export function loadBackupConfig(): BackupConfig {
  const base = defaultBackupConfig();
  try {
    const raw = JSON.parse(localStorage.getItem(CONFIG_KEY) || "null");
    if (raw && typeof raw === "object") {
      const w = raw.webdav;
      if (w && typeof w === "object") {
        base.webdav = {
          enabled: !!w.enabled,
          url: asString(w.url),
          username: asString(w.username),
          password: asString(w.password),
        };
      }
      const o = raw.onedrive;
      if (o && typeof o === "object") {
        base.onedrive = {
          enabled: !!o.enabled,
          clientId: asString(o.clientId),
        };
      }
      const g = raw.gdrive;
      if (g && typeof g === "object") {
        base.gdrive = {
          enabled: !!g.enabled,
          clientId: asString(g.clientId),
          clientSecret: asString(g.clientSecret),
        };
      }
    }
  } catch {
    // 配置损坏时退回默认值
  }
  return base;
}

export function saveBackupConfig(config: BackupConfig): void {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch {
    // ignore storage errors
  }
}

export function loadBackupTokens(): BackupTokens {
  try {
    const raw = JSON.parse(localStorage.getItem(TOKENS_KEY) || "null");
    if (!raw || typeof raw !== "object") {
      return {};
    }
    const out: BackupTokens = {};
    for (const id of ["onedrive", "gdrive"] as const) {
      const t = raw[id];
      if (t && typeof t === "object" && typeof t.accessToken === "string") {
        out[id] = {
          accessToken: t.accessToken,
          refreshToken:
            typeof t.refreshToken === "string" ? t.refreshToken : null,
          expiresAt: typeof t.expiresAt === "number" ? t.expiresAt : 0,
          account: typeof t.account === "string" ? t.account : null,
          clientId: typeof t.clientId === "string" ? t.clientId : undefined,
          clientSecret:
            typeof t.clientSecret === "string" ? t.clientSecret : undefined,
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveBackupTokens(tokens: BackupTokens): void {
  try {
    localStorage.setItem(TOKENS_KEY, JSON.stringify(tokens));
  } catch {
    // ignore storage errors
  }
}

export function loadGdriveFileIds(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(GDRIVE_IDS_KEY) || "null");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const out: Record<string, string> = {};
      for (const [key, value] of Object.entries(raw)) {
        if (typeof value === "string" && value) {
          out[key] = value;
        }
      }
      return out;
    }
  } catch {
    // ignore
  }
  return {};
}

export function saveGdriveFileIds(ids: Record<string, string>): void {
  try {
    localStorage.setItem(GDRIVE_IDS_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage errors
  }
}

// ---------------------------------------------------------------------------
// 通用小工具
// ---------------------------------------------------------------------------

function base64Url(bytes: Uint8Array): string {
  let bin = "";
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomToken(length = 48): string {
  const bytes = new Uint8Array(length);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return base64Url(bytes).slice(0, length);
}

async function sha256Challenge(verifier: string): Promise<{
  challenge: string;
  method: "S256" | "plain";
}> {
  try {
    if (typeof crypto !== "undefined" && crypto.subtle) {
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(verifier),
      );
      return { challenge: base64Url(new Uint8Array(digest)), method: "S256" };
    }
  } catch {
    // 非安全上下文（http 局域网 IP）没有 SubtleCrypto，退回 plain
  }
  return { challenge: verifier, method: "plain" };
}

async function readErrorDetail(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) {
      return "";
    }
    try {
      const data = JSON.parse(text);
      const detail =
        data?.error_description ||
        data?.error?.message ||
        (typeof data?.error === "string" ? data.error : "") ||
        data?.message ||
        "";
      if (detail) {
        return String(detail).slice(0, 200);
      }
    } catch {
      // not json
    }
    return text.replace(/\s+/g, " ").trim().slice(0, 120);
  } catch {
    return "";
  }
}

async function httpError(res: Response, prefix: string): Promise<Error> {
  const detail = await readErrorDetail(res);
  return new Error(
    `${prefix}（HTTP ${res.status}${detail ? `：${detail}` : ""}）`,
  );
}

// ---------------------------------------------------------------------------
// WebDAV
// ---------------------------------------------------------------------------

/** 把备份文件名拼到用户填写的 WebDAV 目录地址后面（保留已有的查询参数） */
export function buildWebdavUrl(baseUrl: string, fileName: string): string {
  const trimmed = baseUrl.trim();
  if (!trimmed) {
    throw new Error("未填写 WebDAV 地址");
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("WebDAV 地址格式不正确（需要以 http:// 或 https:// 开头）");
  }
  const dir = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  url.pathname = `${dir}${encodeURIComponent(fileName)}`;
  return url.toString();
}

function basicAuthHeader(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let bin = "";
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return `Basic ${btoa(bin)}`;
}

export function validateWebdavConfig(config: WebDavConfig): void {
  if (!config.url.trim()) {
    throw new Error("未填写 WebDAV 地址");
  }
  buildWebdavUrl(config.url, "test.json");
}

/** 测试 WebDAV 目录是否可达（PROPFIND Depth 0，兼容 Nextcloud / 坚果云 / Apache / nginx dav） */
export async function testWebdav(config: WebDavConfig): Promise<void> {
  validateWebdavConfig(config);
  const url = config.url.trim();
  let res: Response;
  try {
    res = await fetch(url, {
      method: "PROPFIND",
      headers: {
        Depth: "0",
        Authorization: basicAuthHeader(config.username, config.password),
      },
    });
  } catch {
    throw new Error("无法连接（地址不可达，或服务器没有允许跨域 CORS）");
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(`认证失败（HTTP ${res.status}），请检查用户名和密码`);
  }
  if (res.status === 404) {
    throw new Error("目录不存在（HTTP 404），请检查 WebDAV 地址");
  }
  if (!res.ok && res.status !== 207) {
    throw await httpError(res, "WebDAV 连接失败");
  }
}

export async function backupWebdav(
  config: WebDavConfig,
  fileName: string,
  json: string,
): Promise<void> {
  const url = buildWebdavUrl(config.url, fileName);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: basicAuthHeader(config.username, config.password),
        "Content-Type": "application/json; charset=utf-8",
      },
      body: json,
    });
  } catch {
    throw new Error("无法连接（地址不可达，或服务器没有允许跨域 CORS）");
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error(`认证失败（HTTP ${res.status}）`);
  }
  if (!res.ok) {
    throw await httpError(res, "WebDAV 上传失败");
  }
}

// ---------------------------------------------------------------------------
// OAuth 2.0（OneDrive / Google Drive）
// ---------------------------------------------------------------------------

const ONEDRIVE_AUTH_URL =
  "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
const ONEDRIVE_TOKEN_URL =
  "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const ONEDRIVE_SCOPES = [
  "Files.ReadWrite.AppFolder",
  "User.Read",
  "offline_access",
];

const GDRIVE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GDRIVE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GDRIVE_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/drive.file",
];

export interface PendingOAuth {
  provider: OAuthBackupProviderId;
  state: string;
  verifier: string;
  challengeMethod: "S256" | "plain";
  redirectUri: string;
  clientId: string;
  clientSecret: string;
  createdAt: number;
}

/** OAuth 回调地址：当前页面的 origin + pathname（部署在根路径时就是站点首页） */
export function getOAuthRedirectUri(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

function buildAuthUrl(
  provider: OAuthBackupProviderId,
  opts: {
    clientId: string;
    redirectUri: string;
    state: string;
    challenge: string;
    challengeMethod: "S256" | "plain";
  },
): string {
  const params = new URLSearchParams();
  params.set("client_id", opts.clientId);
  params.set("response_type", "code");
  params.set("redirect_uri", opts.redirectUri);
  params.set("state", opts.state);
  params.set("code_challenge", opts.challenge);
  params.set("code_challenge_method", opts.challengeMethod);
  if (provider === "onedrive") {
    params.set("response_mode", "query");
    params.set("scope", ONEDRIVE_SCOPES.join(" "));
    params.set("prompt", "select_account");
    return `${ONEDRIVE_AUTH_URL}?${params.toString()}`;
  }
  params.set("scope", GDRIVE_SCOPES.join(" "));
  params.set("access_type", "offline");
  params.set("prompt", "consent");
  params.set("include_granted_scopes", "true");
  return `${GDRIVE_AUTH_URL}?${params.toString()}`;
}

/** 发起授权：保存 PKCE / state 到 sessionStorage，然后整页跳到授权页 */
export async function startOAuth(
  provider: OAuthBackupProviderId,
  config: { clientId: string; clientSecret?: string },
): Promise<void> {
  const clientId = config.clientId.trim();
  if (!clientId) {
    throw new Error("请先填写 OAuth Client ID");
  }
  const verifier = randomToken(64);
  const { challenge, method } = await sha256Challenge(verifier);
  const state = randomToken(24);
  const redirectUri = getOAuthRedirectUri();
  const pending: PendingOAuth = {
    provider,
    state,
    verifier,
    challengeMethod: method,
    redirectUri,
    clientId,
    clientSecret: (config.clientSecret || "").trim(),
    createdAt: Date.now(),
  };
  try {
    sessionStorage.setItem(OAUTH_PENDING_KEY, JSON.stringify(pending));
  } catch {
    // ignore
  }
  window.location.assign(
    buildAuthUrl(provider, {
      clientId,
      redirectUri,
      state,
      challenge,
      challengeMethod: method,
    }),
  );
}

export function takePendingOAuth(): PendingOAuth | null {
  try {
    const raw = JSON.parse(sessionStorage.getItem(OAUTH_PENDING_KEY) || "null");
    if (!raw || typeof raw !== "object") {
      return null;
    }
    if (
      (raw.provider !== "onedrive" && raw.provider !== "gdrive") ||
      typeof raw.state !== "string" ||
      typeof raw.verifier !== "string" ||
      typeof raw.redirectUri !== "string" ||
      typeof raw.clientId !== "string"
    ) {
      return null;
    }
    return raw as PendingOAuth;
  } catch {
    return null;
  }
}

export function clearPendingOAuth(): void {
  try {
    sessionStorage.removeItem(OAUTH_PENDING_KEY);
  } catch {
    // ignore
  }
}

export interface OAuthReturnParams {
  provider: OAuthBackupProviderId;
  code: string | null;
  state: string | null;
  error: string | null;
  errorDescription: string | null;
}

/** 检查当前 URL 是否是 OAuth 回调（?wb_oauth=gdrive&code=...&state=...） */
export function readOAuthReturn(): OAuthReturnParams | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const provider = params.get(OAUTH_RETURN_PARAM);
    if (provider !== "onedrive" && provider !== "gdrive") {
      return null;
    }
    return {
      provider,
      code: params.get("code"),
      state: params.get("state"),
      error: params.get("error"),
      errorDescription: params.get("error_description"),
    };
  } catch {
    return null;
  }
}

/** 把回调参数从地址栏清掉，避免刷新页面时重复换令牌 */
export function cleanOAuthUrl(): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete(OAUTH_RETURN_PARAM);
    url.searchParams.delete("code");
    url.searchParams.delete("state");
    url.searchParams.delete("error");
    url.searchParams.delete("error_description");
    url.searchParams.delete("session_state");
    window.history.replaceState({}, "", url.toString());
  } catch {
    // ignore
  }
}

async function postToken(
  url: string,
  params: Record<string, string>,
): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(params).toString(),
    });
  } catch {
    throw new Error("无法连接授权服务器（网络错误或被跨域拦截）");
  }
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || !data || !data.access_token) {
    const detail =
      (data && (data.error_description || data.error?.message || data.error)) ||
      `HTTP ${res.status}`;
    throw new Error(String(detail).slice(0, 240));
  }
  return data;
}

async function fetchAccount(
  provider: OAuthBackupProviderId,
  accessToken: string,
): Promise<string | null> {
  try {
    if (provider === "onedrive") {
      const res = await fetch(
        "https://graph.microsoft.com/v1.0/me?$select=userPrincipalName,displayName,mail",
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (!res.ok) {
        return null;
      }
      const data = await res.json();
      return data?.userPrincipalName || data?.mail || data?.displayName || null;
    }
    const res = await fetch(
      "https://openidconnect.googleapis.com/v1/userinfo",
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) {
      return null;
    }
    const data = await res.json();
    return data?.email || data?.name || null;
  } catch {
    return null;
  }
}

async function tokenFromResponse(
  provider: OAuthBackupProviderId,
  data: any,
  prev: Partial<BackupToken> | null,
  client: { clientId?: string; clientSecret?: string },
): Promise<BackupToken> {
  const expiresIn = Number(data.expires_in);
  const token: BackupToken = {
    accessToken: String(data.access_token),
    refreshToken:
      (typeof data.refresh_token === "string" && data.refresh_token) ||
      prev?.refreshToken ||
      null,
    expiresAt:
      Number.isFinite(expiresIn) && expiresIn > 0
        ? Date.now() + expiresIn * 1000
        : 0,
    account: prev?.account ?? null,
    clientId: client.clientId,
    clientSecret: client.clientSecret,
  };
  if (!token.account) {
    token.account = await fetchAccount(provider, token.accessToken);
  }
  return token;
}

/** 用授权码换令牌 */
export async function exchangeOAuthCode(
  provider: OAuthBackupProviderId,
  pending: PendingOAuth,
  code: string,
): Promise<BackupToken> {
  const params: Record<string, string> = {
    client_id: pending.clientId,
    code,
    redirect_uri: pending.redirectUri,
    grant_type: "authorization_code",
    code_verifier: pending.verifier,
  };
  if (provider === "gdrive" && pending.clientSecret) {
    params.client_secret = pending.clientSecret;
  }
  const data = await postToken(
    provider === "onedrive" ? ONEDRIVE_TOKEN_URL : GDRIVE_TOKEN_URL,
    params,
  );
  return tokenFromResponse(provider, data, null, {
    clientId: pending.clientId,
    clientSecret: pending.clientSecret || undefined,
  });
}

/** 访问令牌快过期 / 过期时用 refresh_token 续期 */
export async function refreshOAuthToken(
  provider: OAuthBackupProviderId,
  config: { clientId: string; clientSecret?: string },
  token: BackupToken,
): Promise<BackupToken> {
  if (!token.refreshToken) {
    throw new Error("授权已过期，请重新连接");
  }
  const params: Record<string, string> = {
    client_id: config.clientId.trim() || token.clientId || "",
    grant_type: "refresh_token",
    refresh_token: token.refreshToken,
  };
  if (provider === "onedrive") {
    params.scope = ONEDRIVE_SCOPES.join(" ");
  } else {
    const secret = config.clientSecret?.trim() || token.clientSecret || "";
    if (secret) {
      params.client_secret = secret;
    }
  }
  const data = await postToken(
    provider === "onedrive" ? ONEDRIVE_TOKEN_URL : GDRIVE_TOKEN_URL,
    params,
  );
  return tokenFromResponse(provider, data, token, {
    clientId: params.client_id,
    clientSecret: config.clientSecret?.trim() || token.clientSecret,
  });
}

// ---------------------------------------------------------------------------
// OneDrive（Microsoft Graph）
// ---------------------------------------------------------------------------

/** 上传到 OneDrive 应用专属目录（AppFolder：/Apps/<应用名>/），同名文件自动覆盖 */
export async function backupOneDrive(
  accessToken: string,
  fileName: string,
  json: string,
): Promise<void> {
  const url = `https://graph.microsoft.com/v1.0/me/drive/special/approot:/${encodeURIComponent(
    fileName,
  )}:/content`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=utf-8",
      },
      body: json,
    });
  } catch {
    throw new Error("无法连接 OneDrive（网络错误或被跨域拦截）");
  }
  if (res.status === 401) {
    throw new Error("授权已失效，请重新连接（HTTP 401）");
  }
  if (!res.ok) {
    throw await httpError(res, "OneDrive 上传失败");
  }
}

// ---------------------------------------------------------------------------
// Google Drive
// ---------------------------------------------------------------------------

async function findGdriveFileId(
  accessToken: string,
  fileName: string,
): Promise<string | null> {
  const escaped = fileName.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const q = `name = '${escaped}' and trashed = false`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    q,
  )}&spaces=drive&pageSize=5&fields=${encodeURIComponent("files(id,name)")}`;
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    throw new Error("无法连接 Google Drive（网络错误或被跨域拦截）");
  }
  if (res.status === 401) {
    throw new Error("授权已失效，请重新连接（HTTP 401）");
  }
  if (!res.ok) {
    throw await httpError(res, "Google Drive 查询失败");
  }
  const data = await res.json();
  const file = Array.isArray(data?.files) ? data.files[0] : null;
  return file && typeof file.id === "string" ? file.id : null;
}

/**
 * 备份到 Google Drive：已有同名文件就更新内容，没有就新建。
 * 返回文件 id（下次可直接更新，省一次查询；文件被删则自动重建）。
 */
export async function backupGdrive(
  accessToken: string,
  fileName: string,
  json: string,
  knownFileId?: string | null,
): Promise<string | null> {
  let fileId = knownFileId || null;
  if (!fileId) {
    fileId = await findGdriveFileId(accessToken, fileName);
  }
  if (fileId) {
    let res: Response;
    try {
      res = await fetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
          fileId,
        )}?uploadType=media&fields=id`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json; charset=utf-8",
          },
          body: json,
        },
      );
    } catch {
      throw new Error("无法连接 Google Drive（网络错误或被跨域拦截）");
    }
    if (res.ok) {
      return fileId;
    }
    if (res.status === 401) {
      throw new Error("授权已失效，请重新连接（HTTP 401）");
    }
    if (res.status !== 404) {
      throw await httpError(res, "Google Drive 更新失败");
    }
    // 404：云端文件已被删除 → 继续走新建
  }

  let metaRes: Response;
  try {
    metaRes = await fetch(
      "https://www.googleapis.com/drive/v3/files?fields=id",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify({ name: fileName, mimeType: "application/json" }),
      },
    );
  } catch {
    throw new Error("无法连接 Google Drive（网络错误或被跨域拦截）");
  }
  if (metaRes.status === 401) {
    throw new Error("授权已失效，请重新连接（HTTP 401）");
  }
  if (!metaRes.ok) {
    throw await httpError(metaRes, "Google Drive 新建失败");
  }
  const meta = await metaRes.json();
  const newId = typeof meta?.id === "string" ? meta.id : "";
  if (!newId) {
    throw new Error("Google Drive 新建文件失败（没有返回文件 id）");
  }

  let upRes: Response;
  try {
    upRes = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
        newId,
      )}?uploadType=media`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=utf-8",
        },
        body: json,
      },
    );
  } catch {
    throw new Error("无法连接 Google Drive（网络错误或被跨域拦截）");
  }
  if (!upRes.ok) {
    throw await httpError(upRes, "Google Drive 上传失败");
  }
  return newId;
}
