/**
 * LLM Chat App Frontend（自包含版）
 * 自动注入：模型下拉 / 会话历史侧边栏 / 导出按钮
 */
(function () {
	"use strict";

	const chatMessages = document.getElementById("chat-messages");
	const userInput = document.getElementById("user-input");
	const sendButton = document.getElementById("send-button");
	const typingIndicator = document.getElementById("typing-indicator");

	const DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
	const WELCOME =
		"Hello! I'm an LLM chat app powered by Cloudflare Workers AI. How can I help you today?";
	const MODELS = [
		["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "Llama 3.3 70B（默认）"],
		["@cf/meta/llama-4-scout-17b-16e-instruct", "Llama 4 Scout"],
		["@cf/zai-org/glm-4.7-flash", "GLM 4.7 Flash"],
		["@cf/openai/gpt-oss-20b", "GPT-OSS 20B"],
		["@cf/qwen/qwen2.5-coder-32b-instruct", "Qwen2.5 Coder 32B"],
	];

	let chatHistory = [{ role: "assistant", content: WELCOME }];
	let isProcessing = false;
	let currentConvId = localStorage.getItem("chat_conv_id") || null;

	/* ================= 注入 UI ================= */
	const css = [
		"#cf-toolbar{display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin-bottom:.75rem}",
		"#cf-toolbar select,#cf-toolbar button{font-family:inherit;font-size:.85rem;padding:.4rem .65rem;border:1px solid #e5e7eb;border-radius:6px;background:#fff;color:#1f2937;cursor:pointer}",
		"#cf-toolbar button:hover{border-color:#f6821f;color:#f6821f}",
		"#cf-toolbar .cf-spacer{flex:1}",
		"#cf-sidebar{position:fixed;top:0;left:0;bottom:0;width:280px;background:#fff;border-right:1px solid #e5e7eb;box-shadow:2px 0 12px rgba(0,0,0,.08);transform:translateX(-100%);transition:transform .2s;z-index:100;display:flex;flex-direction:column}",
		"#cf-sidebar.open{transform:translateX(0)}",
		".cf-side-head{display:flex;align-items:center;gap:.5rem;padding:.75rem;border-bottom:1px solid #e5e7eb}",
		".cf-side-head strong{font-size:.95rem}",
		"#cf-new{margin-left:auto;font-family:inherit;font-size:.8rem;padding:.3rem .6rem;border:1px solid #f6821f;color:#f6821f;background:#fff;border-radius:6px;cursor:pointer}",
		"#cf-list{flex:1;overflow-y:auto;padding:.5rem}",
		".cf-conv{display:flex;align-items:center;gap:.4rem;padding:.5rem .6rem;border-radius:6px;font-size:.85rem}",
		".cf-conv:hover{background:#f9fafb}",
		".cf-conv.active{background:#fff2e6}",
		".cf-conv .t{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;cursor:pointer}",
		".cf-conv .d{border:0;background:none;color:#6b7280;font-size:1rem;line-height:1;cursor:pointer}",
		".cf-conv .d:hover{color:#dc2626}",
		"#cf-mask{position:fixed;inset:0;background:rgba(0,0,0,.25);display:none;z-index:99}",
		"#cf-mask.open{display:block}",
		".cf-empty{color:#6b7280;font-size:.8rem;text-align:center;padding:1rem}",
	].join("");
	const st = document.createElement("style");
	st.textContent = css;
	document.head.appendChild(st);

	const bar = document.createElement("div");
	bar.id = "cf-toolbar";
	bar.innerHTML =
		'<button id="cf-history" type="button">☰ 历史</button>' +
		'<select id="cf-model">' +
		MODELS.map((m) => '<option value="' + m[0] + '">' + m[1] + "</option>").join("") +
		"</select>" +
		'<span class="cf-spacer"></span>' +
		'<button id="cf-md" type="button">导出 MD</button>' +
		'<button id="cf-pdf" type="button">打印 PDF</button>';
	const chatContainer = document.querySelector(".chat-container");
	chatContainer.parentNode.insertBefore(bar, chatContainer);

	const mask = document.createElement("div");
	mask.id = "cf-mask";
	const side = document.createElement("aside");
	side.id = "cf-sidebar";
	side.innerHTML =
		'<div class="cf-side-head"><strong>会话历史</strong><button id="cf-new" type="button">+ 新对话</button></div><div id="cf-list"></div>';
	document.body.appendChild(mask);
	document.body.appendChild(side);

	const modelSelect = document.getElementById("cf-model");
	const convList = document.getElementById("cf-list");
	const sidebar = document.getElementById("cf-sidebar");

	const savedModel = localStorage.getItem("chat_model");
	if (savedModel) modelSelect.value = savedModel;
	modelSelect.addEventListener("change", () =>
		localStorage.setItem("chat_model", modelSelect.value),
	);

	/* ================= 侧边栏 ================= */
	document.getElementById("cf-history").addEventListener("click", () => {
		sidebar.classList.add("open");
		mask.classList.add("open");
		refreshConversations();
	});
	mask.addEventListener("click", closeSidebar);
	document.getElementById("cf-new").addEventListener("click", newChat);

	function closeSidebar() {
		sidebar.classList.remove("open");
		mask.classList.remove("open");
	}

	async function refreshConversations() {
		try {
			const r = await fetch("/api/conversations");
			const d = await r.json();
			renderConversations(d.conversations || []);
		} catch (e) {
			console.error(e);
		}
	}

	function renderConversations(list) {
		convList.innerHTML = "";
		if (!list.length) {
			convList.innerHTML = '<div class="cf-empty">还没有历史会话</div>';
			return;
		}
		for (const c of list) {
			const el = document.createElement("div");
			el.className = "cf-conv" + (c.id === currentConvId ? " active" : "");
			const t = document.createElement("span");
			t.className = "t";
			t.textContent = c.title || "新对话";
			t.title = c.title || "";
			t.addEventListener("click", () => loadConversation(c.id));
			const d = document.createElement("button");
			d.className = "d";
			d.type = "button";
			d.textContent = "×";
			d.title = "删除";
			d.addEventListener("click", async (e) => {
				e.stopPropagation();
				if (!confirm("删除这个会话？")) return;
				await fetch("/api/conversations/" + c.id, { method: "DELETE" });
				if (c.id === currentConvId) newChat();
				refreshConversations();
			});
			el.appendChild(t);
			el.appendChild(d);
			convList.appendChild(el);
		}
	}

	async function loadConversation(id) {
		try {
			const r = await fetch("/api/conversations/" + id);
			if (!r.ok) return;
			const d = await r.json();
			currentConvId = id;
			localStorage.setItem("chat_conv_id", id);
			chatHistory = (d.messages || []).map((m) => ({
				role: m.role,
				content: m.content,
			}));
			if (!chatHistory.length)
				chatHistory = [{ role: "assistant", content: WELCOME }];
			renderHistory();
			if (d.model) {
				modelSelect.value = d.model;
				localStorage.setItem("chat_model", d.model);
			}
			closeSidebar();
			refreshConversations();
		} catch (e) {
			console.error(e);
		}
	}

	function newChat() {
		currentConvId = null;
		localStorage.removeItem("chat_conv_id");
		chatHistory = [{ role: "assistant", content: WELCOME }];
		renderHistory();
		closeSidebar();
		refreshConversations();
	}

	function renderHistory() {
		chatMessages.innerHTML = "";
		for (const m of chatHistory) addMessageToChat(m.role, m.content);
	}

	async function ensureConversation(firstMessage) {
		if (currentConvId) return currentConvId;
		try {
			const r = await fetch("/api/conversations", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					title: firstMessage.slice(0, 40),
					model: modelSelect.value,
				}),
			});
			const d = await r.json();
			currentConvId = d.id;
			localStorage.setItem("chat_conv_id", currentConvId);
		} catch (e) {
			console.error(e);
		}
		return currentConvId;
	}

	function saveMessage(convId, role, content) {
		if (!convId) return;
		fetch("/api/conversations/" + convId + "/messages", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ role, content }),
		}).catch(() => {});
	}

	/* ================= 导出 ================= */
	document.getElementById("cf-md").addEventListener("click", () => {
		const lines = ["# 对话记录", "", "导出时间：" + new Date().toLocaleString(), ""];
		for (const m of chatHistory) {
			if (m.content === WELCOME) continue;
			lines.push(m.role === "user" ? "## 我" : "## AI", "", m.content, "");
		}
		const blob = new Blob([lines.join("\n")], {
			type: "text/markdown;charset=utf-8",
		});
		const a = document.createElement("a");
		a.href = URL.createObjectURL(blob);
		a.download =
			"chat-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + ".md";
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 1000);
	});

	document.getElementById("cf-pdf").addEventListener("click", () => {
		const w = window.open("", "_blank");
		if (!w) {
			alert("请允许弹出窗口后再试");
			return;
		}
		const esc = (s) =>
			String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
		const body = chatHistory
			.filter((m) => m.content !== WELCOME)
			.map(
				(m) =>
					'<div class="m ' +
					m.role +
					'"><b>' +
					(m.role === "user" ? "我" : "AI") +
					"</b><p>" +
					esc(m.content) +
					"</p></div>",
			)
			.join("");
		w.document.write(
			'<!doctype html><html><head><meta charset="utf-8"><title>对话记录</title><style>' +
				'body{font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC",sans-serif;max-width:760px;margin:24px auto;color:#1f2937}' +
				"h1{font-size:18px;color:#f6821f}.m{margin:0 0 14px;padding:10px 12px;border-radius:8px;background:#f3f4f6}" +
				".m.user{background:#fff2e6}.m b{display:block;font-size:12px;color:#6b7280;margin-bottom:4px}" +
				".m p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}</style></head><body><h1>对话记录</h1>" +
				body +
				"</body></html>",
		);
		w.document.close();
		w.focus();
		setTimeout(() => w.print(), 300);
	});

	/* ================= 聊天 ================= */
	userInput.addEventListener("input", function () {
		this.style.height = "auto";
		this.style.height = this.scrollHeight + "px";
	});
	userInput.addEventListener("keydown", function (e) {
		if (e.key === "Enter" && !e.shiftKey) {
			e.preventDefault();
			sendMessage();
		}
	});
	sendButton.addEventListener("click", sendMessage);

	async function sendMessage() {
		const message = userInput.value.trim();
		if (message === "" || isProcessing) return;

		isProcessing = true;
		userInput.disabled = true;
		sendButton.disabled = true;

		addMessageToChat("user", message);
		userInput.value = "";
		userInput.style.height = "auto";
		typingIndicator.classList.add("visible");
		chatHistory.push({ role: "user", content: message });

		const convId = await ensureConversation(message);
		saveMessage(convId, "user", message);

		try {
			const assistantMessageEl = document.createElement("div");
			assistantMessageEl.className = "message assistant-message";
			assistantMessageEl.innerHTML = "<p></p>";
			chatMessages.appendChild(assistantMessageEl);
			const assistantTextEl = assistantMessageEl.querySelector("p");
			chatMessages.scrollTop = chatMessages.scrollHeight;

			const response = await fetch("/api/chat", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					messages: chatHistory,
					model: modelSelect.value,
				}),
			});

			if (!response.ok) throw new Error("Failed to get response");
			if (!response.body) throw new Error("Response body is null");

			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let responseText = "";
			let buffer = "";
			const flush = () => {
				assistantTextEl.textContent = responseText;
				chatMessages.scrollTop = chatMessages.scrollHeight;
			};

			let sawDone = false;
			while (true) {
				const { done, value } = await reader.read();
				if (done) {
					const parsed = consumeSseEvents(buffer + "\n\n");
					for (const data of parsed.events) {
						if (data === "[DONE]") break;
						responseText += extractContent(data);
					}
					flush();
					break;
				}
				buffer += decoder.decode(value, { stream: true });
				const parsed = consumeSseEvents(buffer);
				buffer = parsed.buffer;
				for (const data of parsed.events) {
					if (data ===
