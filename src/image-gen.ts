/**
 * 文生图模块 —— 由 text-to-image-template 合并而来
 *
 * 依赖的 bindings：
 *   AI      Workers AI
 *   IMAGES  KV 命名空间（text-to-image-store），图片保留 30 天
 *   ASSETS  静态资源
 */

export const IMAGE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";
export const IMAGE_MODELS: Record<string, string> = {
  "@cf/black-forest-labs/flux-2-klein-4b": "Flux 2 Klein 4B（快）",
  "@cf/black-forest-labs/flux-2-klein-9b": "Flux 2 Klein 9B（精细）",
  "@cf/black-forest-labs/flux-2-dev": "Flux 2 Dev（最高质量）",
};
const STEPS = 4;

const TTL_SECONDS = 60 * 60 * 24 * 30; // 30 天
const INDEX_KEY = "__index";

const STYLES: Record<string, string> = {
  none: "",
  photo: "photorealistic, 35mm photograph, natural lighting, sharp focus, high detail",
  anime: "anime style, cel shaded, vibrant colors, clean line art",
  oil: "oil painting, visible brush strokes, rich texture, classical composition",
  watercolor: "watercolor painting, soft washes, paper texture, delicate",
  render3d: "3D render, octane render, soft studio lighting, subsurface scattering",
  cyberpunk: "cyberpunk, neon lights, rain-slicked streets, cinematic, volumetric fog",
  flat: "flat vector illustration, minimal, bold shapes, limited color palette",
  pixel: "pixel art, 16-bit, crisp pixels, retro game palette",
  vector: "vector illustration, flat vector art, clean crisp outlines, solid flat colors, minimal shading, scalable graphic design, SVG style",
  ui: "UI design mockup, clean modern interface, dashboard layout, flat design, high fidelity, dribbble style",
  interior: "interior design rendering, architectural visualization, photorealistic, soft natural light, wide angle, 8k",
  product: "product design rendering, studio lighting, clean background, commercial photography, high detail",
  poster: "graphic design poster, bold typography layout, strong visual hierarchy, print ready",

};

const RATIOS: Record<string, { hint: string; width: number; height: number }> = {
  "1:1": { hint: "square 1:1 composition, centered subject", width: 1024, height: 1024 },
  "16:9": { hint: "wide cinematic 16:9 composition, panoramic framing", width: 1024, height: 576 },
  "9:16": { hint: "tall vertical 9:16 composition, portrait framing", width: 576, height: 1024 },
  "4:3": { hint: "4:3 landscape composition", width: 1024, height: 768 },
  "3:4": { hint: "3:4 portrait composition", width: 768, height: 1024 },
};

export interface ImageEnv {
  AI: any;
  IMAGES: KVNamespace;
  ASSETS: Fetcher;
}

function buildPrompt(prompt: string, style: string, ratio: string): string {
  const parts = [prompt];
  if (STYLES[style]) parts.push(STYLES[style]);
  if (RATIOS[ratio]) parts.push(RATIOS[ratio].hint);
  return parts.join(", ");
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
    },
  });
}

function sniffType(bytes: Uint8Array): string {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return "image/jpeg";
  if (bytes.length > 12 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  return "image/jpeg";
}

async function toBytes(res: any): Promise<Uint8Array> {
  if (res instanceof Response) return new Uint8Array(await res.arrayBuffer());
  if (res instanceof ReadableStream) return new Uint8Array(await new Response(res).arrayBuffer());
  if (res instanceof ArrayBuffer) return new Uint8Array(res);
  if (ArrayBuffer.isView(res)) return new Uint8Array(res.buffer, res.byteOffset, res.byteLength);
  if (res && typeof res.image === "string") {
    const bin = atob(res.image);
    return Uint8Array.from(bin, (c) => c.codePointAt(0)!);
  }
  if (res && res.body instanceof ReadableStream) return new Uint8Array(await new Response(res.body).arrayBuffer());
  throw new Error("unexpected model response: " + JSON.stringify(Object.keys(res || {})));
}

async function generate(env: ImageEnv, model: string, prompt: string, width: number, height: number, seed: number): Promise<Uint8Array> {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("width", String(width));
  form.append("height", String(height));
  form.append("seed", String(seed));
  // 过一遍 Response 才能拿到带 boundary 的 content-type
  const formResponse = new Response(form);
  const res = await env.AI.run(model, {
    multipart: {
      body: formResponse.body,
      contentType: formResponse.headers.get("content-type"),
    },
  });
  return toBytes(res);
}

/** POST /api/generate（也支持 GET ?prompt=...） */
export async function handleImageRequest(request: Request, env: ImageEnv, url: URL): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET,POST,OPTIONS",
        "access-control-allow-headers": "content-type",
      },
    });
  }

  let prompt = url.searchParams.get("prompt");
  let style = url.searchParams.get("style") || "none";
  let ratio = url.searchParams.get("ratio") || "1:1";
  let model = url.searchParams.get("model") || IMAGE_MODEL;
  let seedParam = url.searchParams.get("seed");

  if (request.method === "POST") {
    try {
      const body: any = await request.json();
      if (body.prompt) prompt = String(body.prompt);
      if (body.style) style = String(body.style);
      if (body.ratio) ratio = String(body.ratio);
      if (body.seed) seedParam = String(body.seed);
      if (body.model) model = String(body.model);

    } catch {
      /* 忽略非法 body */
    }
  }

  if (!prompt) return json({ error: "missing prompt" }, 400);
  if (!STYLES[style]) style = "none";
  if (!RATIOS[ratio]) ratio = "1:1";
  if (!IMAGE_MODELS[model]) model = IMAGE_MODEL;


  const dims = RATIOS[ratio];
  let seed = seedParam ? parseInt(seedParam, 10) : NaN;
  if (!Number.isFinite(seed) || seed < 0) seed = Math.floor(Math.random() * 2147483647);
  seed = Math.floor(seed);

  const fullPrompt = buildPrompt(prompt, style, ratio);

  try {
    const bytes = await generate(env, model, fullPrompt, dims.width, dims.height, seed);
    const id = crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    const contentType = sniffType(bytes);
    const meta = {
      model,
      prompt,

      fullPrompt,
      style,
      ratio,
      width: dims.width,
      height: dims.height,
      steps: STEPS,
      seed,
      contentType,
      createdAt: new Date().toISOString(),
    };
    await env.IMAGES.put(id, bytes, { metadata: meta, expirationTtl: TTL_SECONDS });
    await pushIndex(env, {
      id,
      url: "/img/" + id,
      prompt,
      style,
      ratio,
      model,
      createdAt: meta.createdAt,
    });
    return json({ id, url: "/img/" + id, ...meta });

  } catch (err: any) {
    return json({ error: err?.message || String(err) }, 502);
  }
}

/** GET /img/<id> */
export async function serveImage(env: ImageEnv, id: string): Promise<Response> {
  if (!id) return new Response("Not found", { status: 404 });
  const obj = await env.IMAGES.getWithMetadata(id, "arrayBuffer");
  if (!obj.value) return new Response("Not found", { status: 404 });
  const meta: any = obj.metadata || {};
  return new Response(obj.value, {
    headers: {
      "content-type": meta.contentType || "image/jpeg",
      "cache-control": "public, max-age=31536000, immutable",
      "access-control-allow-origin": "*",
    },
  });
}
async function pushIndex(env: ImageEnv, item: any) {
  try {
    const raw = await env.IMAGES.get(INDEX_KEY);
    let arr: any[] = [];
    if (raw) {
      try {
        arr = JSON.parse(raw);
      } catch {
        arr = [];
      }
    }
    arr.unshift(item);
    if (arr.length > 60) arr = arr.slice(0, 60);
    await env.IMAGES.put(INDEX_KEY, JSON.stringify(arr));
  } catch {
    /* 索引失败不影响出图 */
  }
}

export async function listImages(env: ImageEnv): Promise<Response> {
  let arr: any[] = [];
  try {
    const raw = await env.IMAGES.get(INDEX_KEY);
    if (raw) arr = JSON.parse(raw);
  } catch {
    arr = [];
  }
  return new Response(JSON.stringify({ images: arr }), {
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

/** 静态资源 + 往 index.html 注入浮动面板脚本 */
export async function serveAssets(request: Request, env: ImageEnv): Promise<Response> {
  let res = await env.ASSETS.fetch(request);

  // 非静态路径（SPA 路由）回退到 index.html
  if (res.status === 404 && (request.headers.get("accept") || "").includes("text/html")) {
    const u = new URL(request.url);
    u.pathname = "/index.html";
    res = await env.ASSETS.fetch(new Request(u.toString(), { method: "GET", headers: request.headers }));
  }

  const ct = res.headers.get("content-type") || "";
  if (!ct.includes("text/html")) return res;

  try {
    return new HTMLRewriter()
      .on("body", {
        element(el) {
          el.append('<script src="/image-panel.js" defer></script>', { html: true });
        },
      })
      .transform(res);
  } catch {
    return res;
  }
}

/** 注入到聊天页的浮动面板脚本 */
export const IMAGE_PANEL_JS = `
(function () {
  if (window.__imgPanelInit) return;
  window.__imgPanelInit = true;

  var RATIOS = [["1:1","1:1 方形"],["16:9","16:9 横屏"],["9:16","9:16 竖屏"],["4:3","4:3"],["3:4","3:4"]];
  var STYLES = [["none","默认"],["photo","写实摄影"],["anime","动漫"],["oil","油画"],["watercolor","水彩"],["render3d","3D 渲染"],["cyberpunk","赛博朋克"],["flat","扁平插画"],["pixel","像素艺术"],["vector","矢量图"],["ui","UI 设计稿"],["interior","室内效果图"],["product","产品效果图"],["poster","海报设计"]
];
  var MODELS = [["@cf/black-forest-labs/flux-2-klein-4b","Flux 2 Klein 4B"],["@cf/black-forest-labs/flux-2-klein-9b","Flux 2 Klein 9B"],["@cf/black-forest-labs/flux-2-dev","Flux 2 Dev"]];

  function opts(list) {
    return list.map(function (x) { return '<option value="' + x[0] + '">' + x[1] + '</option>'; }).join("");
  }

  var css = [
    "#img-fab{position:fixed;right:20px;bottom:20px;z-index:2147483000;width:52px;height:52px;border-radius:50%;border:0;background:#2b6cff;color:#fff;font-size:22px;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.3)}",
    "#img-fab:hover{background:#1a5cf0}",
    "#img-panel{position:fixed;right:20px;bottom:84px;z-index:2147483000;width:min(420px,calc(100vw - 40px));max-height:min(70vh,640px);display:none;flex-direction:column;background:#15181f;color:#e6e8ee;border:1px solid #2c313c;border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.45);font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif;overflow:hidden}",
    "#img-panel.open{display:flex}",
    ".ip-head{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #23262e;font-weight:600}",
    ".ip-head span{font-weight:400;color:#8b93a7;font-size:11px}",
    ".ip-close{margin-left:auto;background:none;border:0;color:#8b93a7;font-size:20px;cursor:pointer;line-height:1}",
    ".ip-body{padding:12px 14px;overflow:auto}",
    ".ip-opts{display:flex;gap:12px;flex-wrap:wrap;font-size:12px;color:#8b93a7;margin-bottom:10px}",
    ".ip-opts label{display:flex;align-items:center;gap:6px}",
    ".ip-opts select{background:#0f1115;color:#e6e8ee;border:1px solid #2c313c;border-radius:8px;padding:5px 7px;font-size:12px}",
    ".ip-row{display:flex;gap:8px}",
    ".ip-prompt{flex:1;min-width:0;padding:10px 12px;border-radius:10px;border:1px solid #2c313c;background:#0f1115;color:#e6e8ee;font-size:14px;outline:none}",
    ".ip-prompt:focus{border-color:#2b6cff}",
    ".ip-go{padding:10px 16px;border:0;border-radius:10px;background:#2b6cff;color:#fff;font-size:14px;cursor:pointer}",
    ".ip-go:disabled{opacity:.5;cursor:default}",
    ".ip-out{margin-top:12px;font-size:12px;color:#8b93a7}",
    ".ip-out img{display:block;width:100%;border-radius:10px;margin-bottom:8px}",
    ".ip-out a{color:#7aa2ff;text-decoration:none;margin-right:12px}",
    ".ip-hist{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:12px}",
    ".ip-hist img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:6px;cursor:pointer;border:1px solid #2c313c}",
    ".ip-hist img:hover{border-color:#2b6cff}",
    ".ip-hist .e{grid-column:1/-1;color:#8b93a7;font-size:12px;text-align:center;padding:8px}"

  ].join("");

  var st = document.createElement("style");
  st.textContent = css;
  document.head.appendChild(st);

  var fab = document.createElement("button");
  fab.id = "img-fab";
  fab.type = "button";
  fab.title = "文生图";
  fab.textContent = "\\uD83C\\uDFA8";

  var panel = document.createElement("div");
  panel.id = "img-panel";
  panel.innerHTML =
    '<div class="ip-head">文生图 <span>flux-2-klein-4b</span><button type="button" class="ip-close">\\u00D7</button></div>' +
    '<div class="ip-body">' +
    '<div class="ip-opts"><label>模型 <select class="ip-model">' + opts(MODELS) + '</select></label>' +
    '<label>比例 <select class="ip-ratio">' + opts(RATIOS) + '</select></label>' +
    '<label>风格 <select class="ip-style">' + opts(STYLES) + '</select></label></div>' +

    '<div class="ip-row"><input class="ip-prompt" placeholder="描述画面，回车生成"><button type="button" class="ip-go">生成</button></div>' +
    '<div class="ip-out"></div><div class="ip-hist"></div></div>';


  document.body.appendChild(fab);
  document.body.appendChild(panel);

  var q = panel.querySelector(".ip-prompt");
  var go = panel.querySelector(".ip-go");
  var out = panel.querySelector(".ip-out");
  var modelEl = panel.querySelector(".ip-model");
  var histEl = panel.querySelector(".ip-hist");

  function showResult(d) {
    out.innerHTML = "";
    var img = document.createElement("img");
    img.src = d.url;
    img.alt = d.prompt || "";
    out.appendChild(img);
    var a = document.createElement("a");
    a.href = d.url;
    a.target = "_blank";
    a.textContent = "打开原图";
    out.appendChild(a);
    var b = document.createElement("a");
    b.href = d.url;
    b.download = "image-" + d.id + ".jpg";
    b.textContent = "下载";
    out.appendChild(b);
  }

  function loadHistory() {
    fetch("/api/images")
      .then(function (r) { return r.json(); })
      .then(function (d) {
        var list = d.images || [];
        histEl.innerHTML = "";
        if (!list.length) {
          histEl.innerHTML = '<div class="e">还没有生成记录</div>';
          return;
        }
        for (var i = 0; i < list.length; i++) {
          (function (it) {
            var im = document.createElement("img");
            im.src = it.url;
            im.title = it.prompt || "";
            im.onclick = function () { showResult(it); };
            histEl.appendChild(im);
          })(list[i]);
        }
      })
      .catch(function () {});
  }

  var ratioEl = panel.querySelector(".ip-ratio");
  var styleEl = panel.querySelector(".ip-style");


  fab.onclick = function () {
    panel.classList.toggle("open");
    if (panel.classList.contains("open")) {
      q.focus();
      loadHistory();
    }
  };

  panel.querySelector(".ip-close").onclick = function () { panel.classList.remove("open"); };

  async function run() {
    var p = q.value.trim();
    if (!p || go.disabled) return;
    go.disabled = true;
    out.textContent = "生成中…";
    try {
      var r = await fetch("/api/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: p, ratio: ratioEl.value, style: styleEl.value, model: modelEl.value })

      });
      var d = await r.json();
      if (!r.ok || d.error) throw new Error(d.error || ("HTTP " + r.status));
      showResult(d);
      loadHistory();

    } catch (e) {
      out.textContent = "生成失败：" + (e && e.message ? e.message : e);
    }
    go.disabled = false;
  }

  go.onclick = run;
  q.addEventListener("keydown", function (e) {
    if (e.key === "Enter") { e.preventDefault(); run(); }
  });
})();
`;

/** GET /image 独立页面 */
export const IMAGE_PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>文生图</title>
<style>html,body{margin:0;height:100%;background:#0f1115;color:#e6e8ee;font:15px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif}</style>
</head>
<body>
<div style="padding:24px;max-width:640px">
  <h1 style="font-size:18px;margin:0 0 8px">文生图</h1>
  <p style="color:#8b93a7;font-size:13px;margin:0">点右下角 🎨 按钮开始生成</p>
</div>
<script src="/image-panel.js"></script>
<script>document.getElementById("img-panel").classList.add("open");</script>
</body>
</html>`;
