// @septena/client: thin MCP client for Septena tasks (#667, RX0).
//
// Zero runtime dependencies beyond Node 20+. Sends one `tools/call` request
// to `${baseUrl}/mcp` per action with an agent key (`Authorization: Bearer sk1.…`).
// Every write follows the server's rules (Stop, Pause, claims, human_accepts,
// duplicates, limits) and surfaces the server's refusal message verbatim.

export const DEFAULT_BASE_URL = "https://api.septena.app";

export const VIEWS = [
  "today",
  "inbox",
  "review",
  "upcoming",
  "anytime",
  "completed",
  "faded",
];

const TASK_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export class SeptenaError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string, hint?: string, retryable?: boolean, status?: number }} [details]
   */
  constructor(message, details = {}) {
    super(message);
    this.name = "SeptenaError";
    this.code = details.code ?? null;
    this.hint = details.hint ?? null;
    this.retryable = details.retryable ?? false;
    this.status = details.status ?? null;
  }
}

/**
 * Parse a JSON-RPC reply or the last `data:` event of an SSE event stream.
 * @param {string} text
 * @returns {any}
 */
export function parseRpc(text) {
  try {
    return JSON.parse(text);
  } catch {
    const data = text
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .pop();
    try {
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  }
}

/**
 * Build a `septena://task/<id>` link for a valid task id, or null.
 * @param {unknown} id
 * @returns {string | null}
 */
export function taskUrl(id) {
  if (typeof id !== "string" || !TASK_ID_RE.test(id)) return null;
  return `septena://task/${id}`;
}

function parseErrorPayload(text, status) {
  if (!text) return new SeptenaError("Septena refused the call.", { status });
  try {
    const parsed = JSON.parse(text);
    const err = parsed?.error ?? parsed;
    if (err && typeof err.message === "string") {
      return new SeptenaError(err.message, {
        code: typeof err.code === "string" ? err.code : undefined,
        hint: typeof err.hint === "string" ? err.hint : undefined,
        retryable: Boolean(err.retryable),
        status,
      });
    }
  } catch {
    // Plain-text error body.
  }
  return new SeptenaError(text, { status });
}

/**
 * Create a Septena MCP client.
 * @param {{
 *   key: string | (() => string | null | undefined),
 *   baseUrl?: string,
 *   userAgent?: string,
 *   fetch?: typeof globalThis.fetch
 * }} options
 */
export function createClient(options = {}) {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const userAgent = options.userAgent ?? "septena-client/0.1.0";
  const fetchFn = options.fetch ?? globalThis.fetch;

  function resolveKey() {
    const raw = typeof options.key === "function" ? options.key() : options.key;
    return typeof raw === "string" ? raw.trim() : "";
  }

  /**
   * Call any Septena MCP tool.
   * @param {string} tool
   * @param {Record<string, unknown>} [args]
   */
  async function call(tool, args = {}) {
    const key = resolveKey();
    if (!key) {
      throw new SeptenaError("No agent key configured.", { code: "missing_key" });
    }

    let res;
    try {
      res = await fetchFn(`${baseUrl}/mcp`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "User-Agent": userAgent,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: tool, arguments: args },
        }),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new SeptenaError(`Septena did not answer: ${msg}`, {
        code: "network_error",
        retryable: true,
      });
    }

    if (res.status === 401) {
      throw new SeptenaError(
        "Septena refused the key. It was disconnected, or it is wrong.",
        { code: "unauthorized", status: 401 },
      );
    }

    const text = await res.text();
    const body = parseRpc(text);
    if (!res.ok && !body) {
      throw new SeptenaError(`Septena answered HTTP ${res.status}.`, {
        code: "http_error",
        status: res.status,
        retryable: res.status >= 500,
      });
    }
    if (body?.error) {
      throw new SeptenaError(body.error.message ?? "Septena refused the call.", {
        code: typeof body.error.code === "string" ? body.error.code : undefined,
        status: res.status,
      });
    }

    const result = body?.result;
    const out = result?.content?.find((c) => c.type === "text")?.text ?? "";
    if (result?.isError) {
      throw parseErrorPayload(out, res.status);
    }

    try {
      return JSON.parse(out);
    } catch {
      return out;
    }
  }

  return {
    call,
    list(view = "today", opts = {}) {
      return call("tasks_list", { view, ...opts });
    },
    search(query, opts = {}) {
      return call("tasks_search", { query, ...opts });
    },
    create(task) {
      return call("tasks_create", task);
    },
    complete(id, opts = {}) {
      return call("tasks_complete", { id, ...opts });
    },
    update(id, patch) {
      return call("tasks_update", { id, ...patch });
    },
    moveToToday(id, opts = {}) {
      return call("tasks_move_to_today", { id, ...opts });
    },
    defer(id, until, opts = {}) {
      return call("tasks_defer", { id, until, ...opts });
    },
    listProjects(opts = {}) {
      return call("tasks_list_projects", opts);
    },
    listAreas(opts = {}) {
      return call("tasks_list_areas", opts);
    },
    setEndState(id, endState, note) {
      return call("tasks_set_endstate", {
        id,
        endState,
        ...(note ? { note } : {}),
      });
    },
    appendTurn(id, turn) {
      return call("tasks_thread_append", { id, turn });
    },
  };
}
