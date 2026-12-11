/**
 * LLM Chat App Frontend（自包含版）
 * 自动注入：模型下拉 / 会话历史侧边栏 / 导出按钮
 */
(function () {
"use strict";

var cm = document.getElementById("chat-messages");
var ui = document.getElementById("user-input");
var sb = document.getElementById("send-button");
var ti = document.getElementById("typing-indicator");
if (!cm || !ui || !sb) return;

var W = "Hello! I'm an LLM chat app powered by Cloudflare Workers AI. How can I help you today?";
var MODELS = [
  ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "Llama 3.3 70B"],
  ["@cf/meta/llama-4-scout-17b-16e-instruct", "Llama 4 Scout"],
  ["@cf/zai-org/glm-4.7-flash", "GLM 4.7 Flash"],
  ["@cf/openai/gpt-oss-20b", "GPT-OSS 20B"],
  ["@cf/qwen/qwen2.5-coder-32b-instruct", "Qwen2.5 Coder"]
];

var H = [{ role: "assistant", content: W }];
var busy = false;
var cid = localStorage.getItem("chat_conv_id") || null;

var st = document.createElement("style");
st.textContent = [
"#cfb{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:10px}",
"#cfb select,#cfb button{font:inherit;font-size:13px;padding:5px 9px;border:1px solid #e5e7eb;border-radius:6px;background:#fff;cursor:pointer}",
"#cfb button:hover{border-color:#f6821f;color:#f6821f}",
"#cfs{position:fixed;top:0;left:0;bottom:0;width:270px;background:#fff;border-right:1px solid #e5e7eb;box-shadow:2px 0 10px rgba(0,0,0,.08);transform:translateX(-100%);transition:.2s;z-index:100;display:flex;flex-direction:column}",
"#cfs.on{transform:none}",
"#cfs .h{display:flex;align-items:center;gap:8px;padding:10px;border-bottom:1px solid #e5e7eb}",
"#cfs .h button{margin-left:auto;font-size:12px;padding:3px 8px;border:1px solid #f6821f;color:#f6821f;background:#fff;border-radius:6px;cursor:pointer}",
"#cfl{flex:1;overflow:auto;padding:6px}",
".ci{padding:6px 8px;border-radius:6px;font-size:13px;cursor:pointer;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
".ci:hover{background:#f9fafb}",
".ci.on{background:#fff2e6}",
"#cfm{position:fixed;inset:0;background:rgba(0,0,0,.25);display:none;z-index:99}",
"#cfm.on{display:block}"
].join("");
document.head.appendChild(st);

var opts = "";
for (var i = 0; i < MODELS.length; i++) {
  opts += '<option value="' + MODELS[i][0] + '">' + MODELS[i][1] + "</option>";
}
var bar = document.createElement("div");
bar.id = "cfb";
bar.innerHTML = '<button id="cfh" type="button">☰ 历史</button><select id="cfsel">' + opts + '</select><span style="flex:1"></span><button id="cfmd" type="button">导出 MD</button><button id="cfpdf" type="button">打印 PDF</button>';
var cc = document.querySelector(".chat-container");
if (cc && cc.parentNode) cc.parentNode.insertBefore(bar, cc);

var mk = document.createElement("div");
mk.id = "cfm";
var sd = document.createElement("aside");
sd.id = "cfs";
sd.innerHTML = '<div class="h"><strong>会话历史</strong><button id="cfnew" type="button">+ 新对话</button></div><div id="cfl"></div>';
document.body.appendChild(mk);
document.body.appendChild(sd);

var sel = document.getElementById("cfsel");
var lst = document.getElementById("cfl");
var savedModel = localStorage.getItem("chat_model");
if (savedModel) sel.value = savedModel;
sel.onchange = function () { localStorage.setItem("chat_model", sel.value); };

document.getElementById("cfh").onclick = function () {
  sd.classList.add("on");
  mk.classList.add("on");
  refresh();
};
mk.onclick = closeSide;
document.getElementById("cfnew").onclick = newChat;

function closeSide() {
  sd.classList.remove("on");
  mk.classList.remove("on");
}
/* ---------- 会话历史 ---------- */
function refresh() {
  fetch("/api/conversations")
    .then(function (r) { return r.json(); })
    .then(function (d) { render(d.conversations || []); })
    .catch(function () {});
}

function render(list) {
  lst.innerHTML = "";
  if (!list.length) {
    lst.innerHTML = '<div style="color:#6b7280;font-size:12px;text-align:center;padding:12px">还没有历史会话</div>';
    return;
  }
  for (var i = 0; i < list.length; i++) {
    (function (c) {
      var el = document.createElement("div");
      el.className = "ci" + (c.id === cid ? " on" : "");
      el.textContent = c.title || "新对话";
      el.title = c.title || "";
      el.onclick = function () { load(c.id); };
      lst.appendChild(el);
    })(list[i]);
  }
}

function load(id) {
  fetch("/api/conversations/" + id)
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) {
      if (!d) return;
      cid = id;
      localStorage.setItem("chat_conv_id", id);
      H = (d.messages || []).map(function (m) { return { role: m.role, content: m.content }; });
      if (!H.length) H = [{ role: "assistant", content: W }];
      draw();
      if (d.model) { sel.value = d.model; localStorage.setItem("chat_model", d.model); }
      closeSide();
      refresh();
    })
    .catch(function () {});
}

function newChat() {
  cid = null;
  localStorage.removeItem("chat_conv_id");
  H = [{ role: "assistant", content: W }];
  draw();
  closeSide();
  refresh();
}

function draw() {
  cm.innerHTML = "";
  for (var i = 0; i < H.length; i++) add(H[i].role, H[i].content);
}

function add(role, txt) {
  var el = document.createElement("div");
  el.className = "message " + role + "-message";
  var p = document.createElement("p");
  p.textContent = txt;
  el.appendChild(p);
  cm.appendChild(el);
  cm.scrollTop = cm.scrollHeight;
}

function ensure(msg) {
  if (cid) return Promise.resolve(cid);
  return fetch("/api/conversations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: msg.slice(0, 40), model: sel.value })
  })
    .then(function (r) { return r.json(); })
    .then(function (d) {
      cid = d.id;
      localStorage.setItem("chat_conv_id", cid);
      return cid;
    })
    .catch(function () { return null; });
}

function save(id, role, txt) {
  if (!id) return;
  fetch("/api/conversations/" + id + "/messages", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ role: role, content: txt })
  }).catch(function () {});
}
/* ---------- 导出 ---------- */
document.getElementById("cfmd").onclick = function () {
  var lines = ["# 对话记录", "", "导出时间：" + new Date().toLocaleString(), ""];
  for (var i = 0; i < H.length; i++) {
    var m = H[i];
    if (m.content === W) continue;
    lines.push(m.role === "user" ? "## 我" : "## AI", "", m.content, "");
  }
  var blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "chat-" + Date.now() + ".md";
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
};

document.getElementById("cfpdf").onclick = function () {
  var w = window.open("", "_blank");
  if (!w) { alert("请允许弹出窗口后再试"); return; }
  function esc(t) {
    return String(t).replace(/[&<>]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c];
    });
  }
  var body = "";
  for (var i = 0; i < H.length; i++) {
    var m = H[i];
    if (m.content === W) continue;
    body += '<div class="m ' + m.role + '"><b>' + (m.role === "user" ? "我" : "AI") + "</b><p>" + esc(m.content) + "</p></div>";
  }
  w.document.write(
    '<!doctype html><html><head><meta charset="utf-8"><title>对话记录</title><style>' +
    'body{font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;max-width:760px;margin:24px auto;color:#1f2937}' +
    'h1{font-size:18px;color:#f6821f}.m{margin:0 0 14px;padding:10px 12px;border-radius:8px;background:#f3f4f6}' +
    '.m.user{background:#fff2e6}.m b{display:block;font-size:12px;color:#6b7280}.m p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}' +
    '</style></head><body><h1>对话记录</h1>' + body + "</body></html>"
  );
  w.document.close();
  w.focus();
  setTimeout(function () { w.print(); }, 300);
};

/* ---------- 发送 ---------- */
function pick(d) {
  try {
    var j = JSON.parse(d);
    if (typeof j.response === "string" && j.response) return j.response;
    if (j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content) return j.choices[0].delta.content;
  } catch (e) {}
  return "";
}

function parseSse(s) {
  var out = [], i;
  while ((i = s.indexOf("\n\n")) !== -1) {
    var raw = s.slice(0, i);
    s = s.slice(i + 2);
    var lines = raw.split("\n"), data = [];
    for (var j = 0; j < lines.length; j++) {
      if (lines[j].indexOf("data:") === 0) data.push(lines[j].slice(5).trim());
    }
    if (data.length) out.push(data.join("\n"));
  }
  return { events: out, buffer: s };
}

function send() {
  var msg = ui.value.trim();
  if (!msg || busy) return;
  busy = true;
  ui.disabled = true;
  sb.disabled = true;
  add("user", msg);
  ui.value = "";
  ui.style.height = "auto";
  if (ti) ti.classList.add("visible");
  H.push({ role: "user", content: msg });

  var txt = "";

  ensure(msg).then(function (id) {
    save(id, "user", msg);
    return fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: H, model: sel.value })
    });
  }).then(function (r) {
    if (!r.ok) throw new Error("HTTP " + r.status);
    if (!r.body) throw new Error("no body");
    var el = document.createElement("div");
    el.className = "message assistant-message";
    var p = document.createElement("p");
    el.appendChild(p);
    cm.appendChild(el);
    cm.scrollTop = cm.scrollHeight;
    var reader = r.body.getReader();
    var dec = new TextDecoder();
    var buf = "";
    function flush() {
      p.textContent = txt;
      cm.scrollTop = cm.scrollHeight;
    }
    return new Promise(function (resolve) {
      function step() {
        reader.read().then(function (x) {
          if (x.done) {
            var q = parseSse(buf + "\n\n");
            for (var k = 0; k < q.events.length; k++) {
              if (q.events[k] === "[DONE]") break;
              txt += pick(q.events[k]);
            }
            flush();
            resolve();
            return;
          }
          buf += dec.decode(x.value, { stream: true });
          var q = parseSse(buf);
          buf = q.buffer;
                    for (var k = 0; k < q.events.length; k++) {
            if (q.events[k] === "[DONE]") { resolve(); return; }
            txt += pick(q.events[k]);
          }
          flush();
          step();
        });
      }
      step();
    });
  }).then(function () {
    if (txt) {
      H.push({ role: "assistant", content: txt });
      save(cid, "assistant", txt);
    }
  }).catch(function (err) {
    console.error(err);
    add("assistant", "Sorry, there was an error processing your request.");
  }).then(function () {
    busy = false;
    ui.disabled = false;
    sb.disabled = false;
    if (ti) ti.classList.remove("visible");
    ui.focus();
    refresh();
  });
}

ui.addEventListener("input", function () {
  this.style.height = "auto";
  this.style.height = this.scrollHeight + "px";
});
ui.addEventListener("keydown", function (e) {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
});
sb.onclick = send;

refresh();
})();

