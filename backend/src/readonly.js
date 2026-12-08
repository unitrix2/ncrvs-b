import app from "./index.js";

const origin = "https://unitrix2.github.io";
const headers = {
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Preview-Key",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};

function error(status, message) {
  return Response.json({ok: false, error: message}, {status, headers});
}

// Expose only result-reading methods for single application-owned SELECTs.
function readDatabase(db) {
  function reader(statement) {
    return {
      bind: (...args) => reader(statement.bind(...args)),
      first: (...args) => statement.first(...args),
      all: () => statement.all()
    };
  }
  return {
    prepare(sql) {
      if (!/^\s*SELECT\s/i.test(sql) || sql.includes(";")) throw new Error("Read-only query required");
      return reader(db.prepare(sql));
    }
  };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, {status: 204, headers});
    const path = new URL(request.url).pathname;
    const login = request.method === "POST" && path === "/api/auth/login";
    if (request.method !== "GET" && !login) return error(405, "Read-only preview. Changes are disabled.");
    if (!env.AUTH_SECRET || !env.PREVIEW_KEY) return error(503, "Preview setup pending.");
    if (path !== "/api/health" && request.headers.get("X-Preview-Key") !== env.PREVIEW_KEY) {
      return error(403, "Open your private NCRVS backup shortcut to view live data.");
    }
    if (!login && path !== "/api/health" && !request.headers.get("Authorization")) {
      return error(401, "Sign in to the read-only preview.");
    }
    const readerEnv = {DB: readDatabase(env.DB), AUTH_SECRET: env.AUTH_SECRET, READ_ONLY: true};
    // Require a verified reader session even for otherwise public lookups.
    if (path.startsWith("/api/public/") || path === "/api/auth/self-register/status") {
      const me = new Request(new URL("/api/auth/me", request.url), {headers: request.headers});
      const check = await app.fetch(me, readerEnv);
      if (!check.ok) return error(401, "Sign in to the read-only preview.");
    }
    const response = await app.fetch(request, readerEnv);
    const data = await response.json();
    const body = JSON.stringify(data, (key, value) => /^(admin_plain_pass|password_hash|password)$/i.test(key) ? undefined : value);
    return new Response(body, {status: response.status, headers});
  }
};
