import "server-only";
import { env } from "@/lib/env";

/** Minimal Google Drive v3 client (fetch only). Scope drive.file: the app only sees files it created itself. */
export const DRIVE_SCOPES = ["https://www.googleapis.com/auth/drive.file", "openid", "email"];
const FOLDER = "application/vnd.google-apps.folder";

export function googleConfigured() {
  const e = env();
  return !!(e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET);
}

export function redirectUri() {
  return `${env().APP_BASE_URL.replace(/\/$/, "")}/api/google/oauth/callback`;
}

export function authUrl(state: string, loginHint?: string) {
  const p = new URLSearchParams({
    client_id: env().GOOGLE_CLIENT_ID!, redirect_uri: redirectUri(), response_type: "code", scope: DRIVE_SCOPES.join(" "),
    access_type: "offline", prompt: "consent", include_granted_scopes: "true", state,
  });
  if (loginHint) p.set("login_hint", loginHint);
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function tokenRequest(body: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: env().GOOGLE_CLIENT_ID!, client_secret: env().GOOGLE_CLIENT_SECRET!, ...body }),
  });
  const json = (await res.json()) as { access_token?: string; refresh_token?: string; id_token?: string; error?: string; error_description?: string };
  if (!res.ok || !json.access_token) throw new Error(`google token: ${json.error ?? res.status} ${json.error_description ?? ""}`.trim());
  return json;
}

export async function exchangeCode(code: string) {
  const t = await tokenRequest({ code, grant_type: "authorization_code", redirect_uri: redirectUri() });
  const info = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${t.access_token}` } });
  const user = (await info.json()) as { email?: string; email_verified?: boolean };
  return { refreshToken: t.refresh_token ?? null, email: user.email_verified === false ? null : (user.email ?? null) };
}

export class Drive {
  private constructor(private token: string) {}

  static async fromRefreshToken(refreshToken: string) {
    const t = await tokenRequest({ refresh_token: refreshToken, grant_type: "refresh_token" });
    return new Drive(t.access_token!);
  }

  private async api<T>(url: string, init: RequestInit = {}): Promise<T> {
    const res = await fetch(url, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${this.token}` } });
    if (!res.ok) throw new Error(`drive ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return (await res.json()) as T;
  }

  /** Finds (or creates) a folder by name inside a parent; only folders this app created are visible to it. */
  async folder(name: string, parent?: string): Promise<string> {
    const esc = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const q = [`name = '${esc}'`, `mimeType = '${FOLDER}'`, "trashed = false", parent ? `'${parent}' in parents` : "'root' in parents"].join(" and ");
    const found = await this.api<{ files: { id: string }[] }>(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({ q, fields: "files(id)", pageSize: "1" })}`);
    if (found.files[0]) return found.files[0].id;
    const made = await this.api<{ id: string }>("https://www.googleapis.com/drive/v3/files?fields=id", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}) }),
    });
    return made.id;
  }

  async upload(name: string, mime: string, bytes: Uint8Array, parent: string, description?: string): Promise<string> {
    const boundary = `fpi${crypto.randomUUID().replace(/-/g, "")}`;
    const meta = JSON.stringify({ name, parents: [parent], ...(description ? { description } : {}) });
    const head = new TextEncoder().encode(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`);
    const tail = new TextEncoder().encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(head.length + bytes.length + tail.length);
    body.set(head, 0); body.set(bytes, head.length); body.set(tail, head.length + bytes.length);
    const made = await this.api<{ id: string }>("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
      method: "POST", headers: { "content-type": `multipart/related; boundary=${boundary}` }, body,
    });
    return made.id;
  }

  async download(fileId: string): Promise<Response> {
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, { headers: { authorization: `Bearer ${this.token}` } });
    if (!res.ok) throw new Error(`drive download ${res.status}`);
    return res;
  }
}
