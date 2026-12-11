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

    // ---- 聊天 ----
    if (path === "/api/chat") {
      if (request.method === "POST") {
        return handleChatRequest(request, env);
      }
      return new Response("Method not allowed", { status: 405 });
    }

	if (path.startsWith("/api/conversations")) {
      return handleConversations(request, env, url);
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
