/**
 * Type definitions for the LLM chat application.
 */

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
