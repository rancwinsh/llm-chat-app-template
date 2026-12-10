/**
 * 访问密码保护
 *
 * 依赖 secret：AUTH_PASSWORD（仪表盘 Settings → Variables and Secrets）
 *
 * 行为：
 *   未登录访问页面  -> 302 跳转 /login
 *   未登录访问接口  -> 401 JSON
 *   登录成功        -> 下发 30 天有效的签名 Cookie（HttpOnly / Secure / SameSite=Lax）
 */

const AUTH_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface AuthEnv {
  AUTH_PASSWORD?: string;
}

export const LOGIN_PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>需要访问密码</title>
<style>
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0f1115;color:#e6e8ee;font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif}
.card{width:min(360px,calc(100vw - 40px));background:#15181f;border:1px solid #2c313c;border-radius:16px;padding:28px 24px;box-shadow:0 12px 40px rgba(0,0,0,.45)}
h1{font-size:18px;margin:0 0 6px}
p.sub{margin:0 0 18px;color:#8b93a7;font-size:13px}
input{width:100%;padding:12px 14px;border-radius:10px;border:1px solid #2c313c;background:#0f1115;color:#e6e8ee;font-size:15px;outline:none;font-family:inherit}
input:focus{border-color:#2b6cff}
button{margin-top:12px;width:100%;padding:12px;border:0;border-radius:10px;background:#2b6cff;color:#fff;font-size:15px;cursor:pointer;font-family:inherit}
button:hover{background:#1a5cf0}
.err{margin:0 0 14px;color:#ff6b6b;font-size:13px}
</style></head>
<body><form class="card" method="POST" action="/login">
<h1>访问受限</h1>
<p class="sub">请输入访问密码后继续</p>
<!--ERR-->
<input type="password" name="password" placeholder="访问密码" autocomplete="current-password" autofocus required>
<button type="submit">进入</button>
</form></body></html>`;

/** 常量时间字符串比较，避免时序侧信道 */
function ctEq(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let r = 0;
  for (let i = 0; i < x.length; i++) r |= x[i] ^ y[i];
  return r === 0;
}

/** 用 AUTH_PASSWORD 作为 HMAC 密钥签名 */
async function authSign(env: AuthEnv, data: string): Promise<string> {
  const pw = env.AUTH_PASSWORD || "";
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pw),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  const bytes = new Uint8Array(sig);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** 校验 Cookie：chat_auth=<过期时间戳>.<签名> */
export async function authOk(request: Request, env: AuthEnv): Promise<boolean> {
  const pw = env.AUTH_PASSWORD || "";
  if (!pw) return false;

  const cookie = request.headers.get("cookie") || "";
  const m = cookie.match(/(?:^|;\s*)chat_auth=([^;]+)/);
  if (!m) return false;

  const parts = m[1].split(".");
  if (parts.length !== 2) return false;

  const exp = parseInt(parts[0], 10);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;

  const expected = await authSign(env, parts[0]);
  return ctEq(parts[1], expected);
}

/**
 * 鉴权入口。返回 Response 表示已拦截，返回 null 表示放行。
 */
export async function authGate(
  request: Request,
  env: AuthEnv,
  url: URL,
  path: string
): Promise<Response | null> {
  // 登录页本身不设防
  if (path === "/login" || path === "/login/") {
    if (request.method === "POST") return authLogin(request, env);
    return new Response(LOGIN_PAGE, {
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }

  if (await authOk(request, env)) return null;

  // 接口返回 401，页面跳登录
  if (path.startsWith("/api/") || path.startsWith("/img/")) {
    return new Response(JSON.stringify({ error: "unauthorized" }), {
      status: 401,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }

  return new Response(null, { status: 302, headers: { location: "/login" } });
}

/** 处理 POST /login */
async function authLogin(request: Request, env: AuthEnv): Promise<Response> {
  const pw = env.AUTH_PASSWORD || "";
  if (!pw) return new Response("AUTH_PASSWORD not configured", { status: 500 });

  let input = "";
  try {
    const form = await request.formData();
    input = String(form.get("password") || "");
  } catch {
    /* 非法 body，按密码错误处理 */
  }

  if (!ctEq(input, pw)) {
    // 简单延迟，削弱暴力尝试
    await new Promise((r) => setTimeout(r, 600));
    return new Response(LOGIN_PAGE.replace("<!--ERR-->", '<p class="err">密码错误，请重试</p>'), {
      status: 401,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const exp = String(Date.now() + AUTH_TTL_MS);
  const sig = await authSign(env, exp);

  return new Response(null, {
    status: 302,
    headers: {
      location: "/",
      "set-cookie":
        "chat_auth=" +
        exp +
        "." +
        sig +
        "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" +
        Math.floor(AUTH_TTL_MS / 1000),
    },
  });
}
