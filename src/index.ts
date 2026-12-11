/**
 * LLM Chat Application Template
 *
 * A simple chat application using Cloudflare Workers AI.
 * This template demonstrates how to implement an LLM-powered chat interface with
 * streaming responses using Server-Sent Events (SSE).
 *
 * @license MIT
 */
// ① 顶部
import { authGate } from "./auth";

import {
  handleImageRequest,
  serveImage,
  serveAssets,
  IMAGE_PANEL_JS,
  IMAGE_PAGE,
} from "./image-gen";

import { Env, ChatMessage } from "./types";

import { handleConversations } from "./conversations";

// Model ID for Workers AI model
// https://developers.cloudflare.com/workers-ai/models/
// 改前：@cf/meta/llama-3.1-8b-instruct-fp8   ← 2026-11-20 已下线
const MODEL_ID = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";


// Default system prompt
const SYSTEM_PROMPT =
	"You are a helpful, friendly assistant. Provide concise and accurate responses.";

export interface Env {
  AI: Ai;
  ASSETS: Fetcher;
  IMAGES: KVNamespace;
  AUTH_PASSWORD: string;
  DB: D1Database;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
	// ③ fetch 里，紧跟在 const path = url.pathname; 之后
	const gate = await authGate(request, env, url, path);
	if (gate) return gate;  

    // ---- 文生图 ----
    if (path.startsWith("/img/")) return serveImage(env, path.slice(5));
    if (path === "/api/generate") return handleImageRequest(request, env, url);
    if (path === "/image" || path === "/image/") {
      return new Response(IMAGE_PAGE, {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (path === "/image-panel.js") {
      return new Response(IMAGE_PANEL_JS, {
        headers: {
          "content-type": "application/javascript; charset=utf-8",
          "cache-control": "public, max-age=300",
        },
      });
    }

    // ---- 静态资源（会往 index.html 注入浮动面板）----
    if (path === "/" || !path.startsWith("/api/")) {
      return serveAssets(request, env);
    }
	
	if (path.startsWith("/api/conversations")) {
      return handleConversations(request, env, url);
    }  
    // ---- 聊天 ----
    if (path === "/api/chat") {
      if (request.method === "POST") {
        return handleChatWithWeb(request, env);   // ← 原来是 handleChatRequest
      }
      return new Response("Method not allowed", { status: 405 });
    }

      }
      return new Response("Method not allowed", { status: 405 });
    }
 
    return new Response("Not found", { status: 404 });
  },
	
} satisfies ExportedHandler<Env>;

/**
 * Handles chat API requests
 */
/**
 * Handles chat API requests
 */
async function handleChatRequest(
	request: Request,
	env: Env,
): Promise<Response> {
	try {
		const body = (await request.json()) as {
			messages: ChatMessage[];
			model?: string;
		};
		const messages = body.messages ?? [];

		// Add system prompt if not present
		if (!messages.some((msg) => msg.role === "system")) {
			messages.unshift({ role: "system", content: SYSTEM_PROMPT });
		}

		const ALLOWED_MODELS = [
			"@cf/meta/llama-3.3-70b-instruct-fp8-fast",
			"@cf/meta/llama-4-scout-17b-16e-instruct",
			"@cf/zai-org/glm-4.7-flash",
			"@cf/openai/gpt-oss-20b",
			"@cf/qwen/qwen2.5-coder-32b-instruct",
		];
		const model =
			body.model && ALLOWED_MODELS.includes(body.model) ? body.model : MODEL_ID;

		const inputs = {
			messages,
			max_tokens: 1024,
			stream: true,
		} satisfies AiTextGenerationInput & { stream: true };

		const stream = await env.AI.run(model as any, inputs);

		return new Response(stream, {
			headers: {
				"content-type": "text/event-stream; charset=utf-8",
				"cache-control": "no-cache",
				connection: "keep-alive",
			},
		});
	} catch (error) {
		console.error("Error processing chat request:", error);
		return new Response(
			JSON.stringify({ error: "Failed to process request" }),
			{
				status: 500,
				headers: { "content-type": "application/json" },
			},
		);
	}
}

/* ===== 贴 URL 读网页 ===== */

function extractUrls(text: string): string[] {
	const m = text.match(/https?:\/\/[^\s<>"'）)】\]]+/g) || [];
	const out: string[] = [];
	for (const u of m) {
		try {
			const p = new URL(u);
			if (p.protocol !== "http:" && p.protocol !== "https:") continue;
			const h = p.hostname;
			if (
				h === "localhost" ||
				h === "0.0.0.0" ||
				h === "[::1]" ||
				/^127\./.test(h) ||
				/^10\./.test(h) ||
				/^192\.168\./.test(h) ||
				/^169\.254\./.test(h) ||
				/^172\.(1[6-9]|2\d|3[01])\./.test(h)
			)
				continue;
			if (!out.includes(u)) out.push(u);
		} catch {
			/* 忽略非法 URL */
		}
	}
	return out.slice(0, 3);
}

function htmlToText(html: string): string {
	return html
		.replace(/<script[\s\S]*?<\/script>/gi, " ")
		.replace(/<style[\s\S]*?<\/style>/gi, " ")
		.replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
		.replace(/<!--[\s\S]*?-->/g, " ")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/(p|div|li|h[1-6]|tr|section|article)>/gi, "\n")
		.replace(/<[^>]+>/g, " ")
		.replace(/&nbsp;/g, " ")
		.replace(/&amp;/g, "&")
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'");
}

async function fetchPages(urls: string[]) {
	const out: { url: string; text: string }[] = [];
	for (const u of urls) {
		try {
			const res = await fetch(u, {
				headers: {
					"user-agent": "Mozilla/5.0 (compatible; ChatBot/1.0)",
					accept: "text/html,application/xhtml+xml,text/plain,application/json",
				},
				redirect: "follow",
			});
			if (!res.ok) {
				out.push({ url: u, text: "抓取失败：HTTP " + res.status });
				continue;
			}
			const ct = res.headers.get("content-type") || "";
			if (!/text\/html|text\/plain|application\/json/.test(ct)) {
				out.push({ url: u, text: "不支持的内容类型：" + ct });
				continue;
			}
			let body = await res.text();
			if (body.length > 400000) body = body.slice(0, 400000);
			let text = ct.includes("html") ? htmlToText(body) : body;
			text = text
				.replace(/[ \t\u00a0]+/g, " ")
				.replace(/\n{3,}/g, "\n\n")
				.trim()
				.slice(0, 6000);
			out.push({ url: u, text: text || "(无正文)" });
		} catch (e: any) {
			out.push({ url: u, text: "抓取失败：" + (e?.message || String(e)) });
		}
	}
	return out;
}

async function handleChatWithWeb(
	request: Request,
	env: Env,
): Promise<Response> {
	let body: any = null;
	try {
		body = await request.clone().json();
	} catch {
		return handleChatRequest(request, env);
	}

	const msgs = Array.isArray(body?.messages) ? body.messages : [];
	let lastUser: any = null;
	for (let i = msgs.length - 1; i >= 0; i--) {
		if (msgs[i]?.role === "user") {
			lastUser = msgs[i];
			break;
		}
	}
	const text = typeof lastUser?.content === "string" ? lastUser.content : "";
	const urls = extractUrls(text);
	if (!urls.length) return handleChatRequest(request, env);

	const pages = await fetchPages(urls);
	if (!pages.length) return handleChatRequest(request, env);

	const ctx = pages.map((p) => "### " + p.url + "\n" + p.text).join("\n\n");
	body.messages = [
		{
			role: "system",
			content:
				"用户消息里包含网页链接。下面是抓取到的网页正文，请优先依据这些内容回答，并在引用时注明来源 URL：\n\n" +
				ctx,
		},
		...msgs,
	];

	const req2 = new Request(request.url, {
		method: "POST",
		headers: request.headers,
		body: JSON.stringify(body),
	});
	return handleChatRequest(req2, env);
}
