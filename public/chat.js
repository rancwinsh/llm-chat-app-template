/**
 * LLM Chat App Frontend
 * 支持：多模型切换 / 会话历史(D1) / 导出 Markdown / 打印 PDF / 贴 URL 读网页(后端)
 */

const chatMessages = document.getElementById("chat-messages");
const userInput = document.getElementById("user-input");
const sendButton = document.getElementById("send-button");
const typingIndicator = document.getElementById("typing-indicator");
const modelSelect = document.getElementById("model-select");
const convList = document.getElementById("conv-list");
const sidebar = document.getElementById("sidebar");
const sidebarMask = document.getElementById("sidebar-mask");

const DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const WELCOME = "Hello! I'm an LLM chat app powered by Cloudflare Workers AI. How can I help you today?";

let chatHistory = [{ role: "assistant", content: WELCOME }];
let isProcessing = false;
let currentConvId = localStorage.getItem("chat_conv_id") || null;

/* ---------- 模型选择 ---------- */
const savedModel = localStorage.getItem("chat_model");
if (savedModel) modelSelect.value = savedModel;
modelSelect.addEventListener("change", () => {
	localStorage.setItem("chat_model", modelSelect.value);
});

/* ---------- 输入框 ---------- */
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

/* ---------- 侧边栏 ---------- */
document.getElementById("toggle-sidebar").addEventListener("click", () => {
	sidebar.classList.add("open");
	sidebarMask.classList.add("open");
	refreshConversations();
});
sidebarMask.addEventListener("click", closeSidebar);
document.getElementById("new-chat").addEventListener("click", newChat);

function closeSidebar() {
	sidebar.classList.remove("open");
	sidebarMask.classList.remove("open");
}

/* ---------- 导出 ---------- */
document.getElementById("export-md").addEventListener("click", exportMarkdown);
document.getElementById("export-pdf").addEventListener("click", exportPdf);

function exportMarkdown() {
	const lines = ["# 对话记录", "", "导出时间：" + new Date().toLocaleString(), ""];
	for (const m of chatHistory) {
		if (m.content === WELCOME) continue;
		lines.push(m.role === "user" ? "## 我" : "## AI", "", m.content, "");
	}
	const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
	const a = document.createElement("a");
	a.href = URL.createObjectURL(blob);
	a.download = "chat-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + ".md";
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportPdf() {
	const w = window.open("", "_blank");
	if (!w) {
		alert("请允许弹出窗口后再试");
		return;
	}
	const esc = (s) =>
		String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
	const body = chatHistory
		.filter((m) => m.content !== WELCOME)
		.map(
			(m) =>
				'<div class="m ' + m.role + '"><b>' + (m.role === "user" ? "我" : "AI") + "</b><p>" + esc(m.content) + "</p></div>"
		)
		.join("");
	w.document.write(
		'<!doctype html><html><head><meta charset="utf-8"><title>对话记录</title><style>' +
			'body{font:14px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC",sans-serif;max-width:760px;margin:24px auto;color:#1f2937}' +
			"h1{font-size:18px;color:#f6821f}" +
			".m{margin:0 0 14px;padding:10px 12px;border-radius:8px;background:#f3f4f6}" +
			".m.user{background:#fff2e6}" +
			".m b{display:block;font-size:12px;color:#6b7280;margin-bottom:4px}" +
			".m p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}" +
			"</style></head><body><h1>对话记录</h1>" + body + "</body></html>"
	);
	w.document.close();
	w.focus();
	setTimeout(() => w.print(), 300);
}

/* ---------- 会话历史 ---------- */
async function refreshConversations() {
	try {
		const r = await fetch("/api/conversations");
		if (!r.ok) return;
		const d = await r.json();
		renderConversations(d.conversations || []);
	} catch (e) {
		console.error(e);
	}
}

function renderConversations(list) {
	convList.innerHTML = "";
	if (!list.length) {
		convList.innerHTML = '<div class="empty">还没有历史会话</div>';
		return;
	}
	for (const c of list) {
		const el = document.createElement("div");
		el.className = "conv-item" + (c.id === currentConvId ? " active" : "");

		const t = document.createElement("span");
		t.className = "title";
		t.textContent = c.title || "新对话";
		t.title = c.title || "";
		t.addEventListener("click", () => loadConversation(c.id));

		const del = document.createElement("button");
		del.className = "del";
		del.type = "button";
		del.textContent = "×";
		del.title = "删除";
		del.addEventListener("click", async (e) => {
			e.stopPropagation();
			if (!confirm("删除这个会话？")) return;
			await fetch("/api/conversations/" + c.id, { method: "DELETE" });
			if (c.id === currentConvId) newChat();
			refreshConversations();
		});

		el.appendChild(t);
		el.appendChild(del);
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
		chatHistory = (d.messages || []).map((m) => ({ role: m.role, content: m.content }));
		if (!chatHistory.length) chatHistory = [{ role: "assistant", content: WELCOME }];
		if (d.model) {
			modelSelect.value = d.model;
			localStorage.setItem("chat_model", d.model);
		}
		renderHistory();
		closeSidebar();
		refreshConversations();
	} catch (e) {
		console.error(e);
	}
}

function renderHistory() {
	chatMessages.innerHTML = "";
	for (const m of chatHistory) addMessageToChat(m.role, m.content);
}

function newChat() {
	currentConvId = null;
	localStorage.removeItem("chat_conv_id");
	chatHistory = [{ role: "assistant", content: WELCOME }];
	renderHistory();
	closeSidebar();
	refreshConversations();
	userInput.focus();
}

async function ensureConversation(firstMessage) {
	if (currentConvId) return currentConvId;
	try {
		const r = await fetch("/api/conversations", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ title: firstMessage.slice(0, 40), model: modelSelect.value }),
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
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ role, content }),
	}).catch(() => {});
}

/* ---------- 发送消息 ---------- */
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
				conversationId: convId,
			}),
		});

		if (!response.ok) throw new Error("Failed to get response");
		if (!response.body) throw new Error("Response body is null");

		const reader = response.body.getReader();
		const decoder = new TextDecoder();
		let responseText = "";
		let buffer = "";
		const flushAssistantText = () => {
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
					try {
						const jsonData = JSON.parse(data);
						let content = "";
						if (typeof jsonData.response === "string" && jsonData.response.length > 0) {
							content = jsonData.response;
						} else if (jsonData.choices?.[0]?.delta?.content) {
							content = jsonData.choices[0].delta.content;
						}
						if (content) {
							responseText += content;
							flushAssistantText();
						}
					} catch (e) {
						console.error("Error parsing SSE data as JSON:", e, data);
					}
				}
				break;
			}

			buffer += decoder.decode(value, { stream: true });
			const parsed = consumeSseEvents(buffer);
			buffer = parsed.buffer;
			for (const data of parsed.events) {
				if (data === "[DONE]") {
					sawDone = true;
					buffer = "";
					break;
				}
				try {
					const jsonData = JSON.parse(data);
					let content = "";
					if (typeof jsonData.response === "string" && jsonData.response.length > 0) {
						content = jsonData.response;
					} else if (jsonData.choices?.[0]?.delta?.content) {
						content = jsonData.choices[0].delta.content;
					}
					if (content) {
						responseText += content;
						flushAssistantText();
					}
				} catch (e) {
					console.error("Error parsing SSE data as JSON:", e, data);
				}
			}
			if (sawDone) break;
		}

		if (responseText.length > 0) {
			chatHistory.push({ role: "assistant", content: responseText });
			saveMessage(convId, "assistant", responseText);
		}
	} catch (error) {
		console.error("Error:", error);
		addMessageToChat("assistant", "Sorry, there was an error processing your request.");
	} finally {
		typingIndicator.classList.remove("visible");
		isProcessing = false;
		userInput.disabled = false;
		sendButton.disabled = false;
		userInput.focus();
		refreshConversations();
	}
}

function addMessageToChat(role, content) {
	const messageEl = document.createElement("div");
	messageEl.className = "message " + role + "-message";
	messageEl.innerHTML = "<p>" + content + "</p>";
	chatMessages.appendChild(messageEl);
	chatMessages.scrollTop = chatMessages.scrollHeight;
}

function consumeSseEvents(buffer) {
	let normalized = buffer.replace(/\r/g, "");
	const events = [];
	let eventEndIndex;
	while ((eventEndIndex = normalized.indexOf("\n\n")) !== -1) {
		const rawEvent = normalized.slice(0, eventEndIndex);
		normalized = normalized.slice(eventEndIndex + 2);
		const lines = rawEvent.split("\n");
		const dataLines = [];
		for (const line of lines) {
			if (line.startsWith("data:")) dataLines.push(line.slice("data:".length).trimStart());
		}
		if (dataLines.length === 0) continue;
		events.push(dataLines.join("\n"));
	}
	return { events, buffer: normalized };
}

/* ---------- 初始化 ---------- */
refreshConversations();
if (currentConvId) loadConversation(currentConvId);
