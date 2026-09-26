/**
 * A tiny Chrome DevTools Protocol client over Node's global WebSocket (Node 22+).
 * No dependencies. One browser-level connection; page sessions are "flattened"
 * (Target.attachToTarget { flatten: true }) so every message carries a sessionId.
 *
 *   const cdp = await CdpClient.connect(wsUrl);
 *   const r = await cdp.send("Target.getTargets");
 *   const page = cdp.session(sessionId);      // a view that stamps sessionId
 *   await page.send("Runtime.evaluate", { expression: "1+1" });
 *   page.on("Page.loadEventFired", (params) => …);
 */

export class CdpClient {
  /** @param {WebSocket} ws */
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    /** @type {Map<number, {resolve: Function, reject: Function, method: string}>} */
    this.pending = new Map();
    /** @type {Map<string, Set<Function>>} key = `${sessionId ?? ""}|${method}` */
    this.handlers = new Map();
    ws.addEventListener("message", (ev) => this.onMessage(ev));
    ws.addEventListener("close", () => {
      for (const p of this.pending.values()) p.reject(new Error(`CDP socket closed (waiting on ${p.method})`));
      this.pending.clear();
    });
  }

  static connect(url, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const timer = setTimeout(() => reject(new Error(`CDP connect timeout: ${url}`)), timeoutMs);
      ws.addEventListener("open", () => {
        clearTimeout(timer);
        resolve(new CdpClient(ws));
      });
      ws.addEventListener("error", (e) => {
        clearTimeout(timer);
        reject(new Error(`CDP connect failed: ${e?.message ?? url}`));
      });
    });
  }

  onMessage(ev) {
    const msg = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8"));
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}${msg.error.data ? ` (${msg.error.data})` : ""}`));
      else p.resolve(msg.result);
      return;
    }
    const key = `${msg.sessionId ?? ""}|${msg.method}`;
    const set = this.handlers.get(key);
    if (set) for (const fn of [...set]) fn(msg.params);
  }

  send(method, params = {}, sessionId, timeoutMs = 120000) {
    const id = this.nextId++;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP timeout after ${timeoutMs} ms: ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        method,
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.ws.send(JSON.stringify(payload));
    });
  }

  on(method, fn, sessionId) {
    const key = `${sessionId ?? ""}|${method}`;
    if (!this.handlers.has(key)) this.handlers.set(key, new Set());
    this.handlers.get(key).add(fn);
    return () => this.handlers.get(key)?.delete(fn);
  }

  /** resolve on the next event of this method (optionally matching a predicate) */
  once(method, sessionId, predicate = () => true, timeoutMs = 60000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`timeout waiting for ${method}`));
      }, timeoutMs);
      const off = this.on(
        method,
        (params) => {
          if (!predicate(params)) return;
          clearTimeout(timer);
          off();
          resolve(params);
        },
        sessionId,
      );
    });
  }

  /** a view bound to one flattened session */
  session(sessionId) {
    return {
      id: sessionId,
      send: (method, params, timeoutMs) => this.send(method, params, sessionId, timeoutMs),
      on: (method, fn) => this.on(method, fn, sessionId),
      once: (method, predicate, timeoutMs) => this.once(method, sessionId, predicate, timeoutMs),
    };
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}
