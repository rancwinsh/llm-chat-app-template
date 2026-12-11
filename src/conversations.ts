function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export async function handleConversations(request: Request, env: any, url: URL): Promise<Response> {
  const parts = url.pathname.split("/").filter(Boolean); // api / conversations / :id / messages
  const id = parts[2];
  const sub = parts[3];

  // 列表 / 新建
  if (!id) {
    if (request.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT id, title, model, created_at, updated_at FROM conversations ORDER BY updated_at DESC LIMIT 200"
      ).all();
      return jsonResp({ conversations: results });
    }
    if (request.method === "POST") {
      const body: any = await request.json().catch(() => ({}));
      const now = new Date().toISOString();
      const cid = crypto.randomUUID();
      const title = String(body.title || "新对话").slice(0, 80);
      await env.DB.prepare(
        "INSERT INTO conversations (id, title, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?)"
      ).bind(cid, title, body.model || "", now, now).run();
      return jsonResp({ id: cid, title, model: body.model || "", created_at: now, updated_at: now });
    }
    return new Response("Method not allowed", { status: 405 });
  }

  // 追加消息
  if (sub === "messages") {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    const body: any = await request.json();
    const role = body.role === "assistant" ? "assistant" : "user";
    const content = String(body.content || "");
    if (!content) return jsonResp({ error: "empty content" }, 400);

    const now = new Date().toISOString();
    await env.DB.prepare(
      "INSERT INTO messages (conversation_id, role, content, created_at) VALUES (?, ?, ?, ?)"
    ).bind(id, role, content, now).run();
    await env.DB.prepare("UPDATE conversations SET updated_at = ? WHERE id = ?").bind(now, id).run();

    if (role === "user") {
      const conv: any = await env.DB.prepare("SELECT title FROM conversations WHERE id = ?").bind(id).first();
      if (conv && (!conv.title || conv.title === "新对话")) {
        const t = content.replace(/\s+/g, " ").trim().slice(0, 40);
        await env.DB.prepare("UPDATE conversations SET title = ? WHERE id = ?").bind(t || "新对话", id).run();
      }
    }
    return jsonResp({ ok: true });
  }

  // 单个会话
  if (request.method === "GET") {
    const conv: any = await env.DB.prepare("SELECT * FROM conversations WHERE id = ?").bind(id).first();
    if (!conv) return jsonResp({ error: "not found" }, 404);
    const { results } = await env.DB.prepare(
      "SELECT role, content, created_at FROM messages WHERE conversation_id = ? ORDER BY id ASC"
    ).bind(id).all();
    return jsonResp({ ...conv, messages: results });
  }

  if (request.method === "PATCH") {
    const body: any = await request.json().catch(() => ({}));
    if (body.title) {
      await env.DB.prepare("UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?")
        .bind(String(body.title).slice(0, 80), new Date().toISOString(), id).run();
    }
    return jsonResp({ ok: true });
  }

  if (request.method === "DELETE") {
    await env.DB.prepare("DELETE FROM messages WHERE conversation_id = ?").bind(id).run();
    await env.DB.prepare("DELETE FROM conversations WHERE id = ?").bind(id).run();
    return jsonResp({ ok: true });
  }

  return new Response("Method not allowed", { status: 405 });
}
