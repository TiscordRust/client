import { afterEach, expect, it, vi } from "vitest";
import { nodeManager as nodes } from "../src/lib/nodes";
import type { User } from "../src/lib/api";

class Socket {
  static OPEN = 1;
  static CONNECTING = 0;
  static instances: Socket[] = [];
  readyState = 0;
  constructor() { Socket.instances.push(this); }
  send = vi.fn();
  onopen = () => {};
  onmessage = (_event: { data: string }) => {};
  onclose = (_event: { code: number }) => {};
  close() {
    this.readyState = 3;
    this.onclose({ code: 1006 });
  }
  ready() {
    this.readyState = 1;
    this.onopen();
    this.onmessage({ data: JSON.stringify({ t: "ready", d: {} }) });
  }
}

const id = nodes.getActiveNodeId()!;
const user = { id: "local", username: "test" } as User;
function connect() {
  vi.useFakeTimers();
  vi.stubGlobal("WebSocket", Socket);
  vi.spyOn(nodes, "refreshNodeInfo").mockResolvedValue(null);
  nodes.setNodeAuth(id, "session", user);
  return Socket.instances[0];
}

afterEach(() => {
  nodes.setNodeAuth(id, null, null);
  Socket.instances.length = 0;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps a ready node online after repeated sign-in and a failed HTTP request", async () => {
  const ws = connect();
  expect(nodes.activeConnectionStatus()).toBe("connecting");
  ws.ready();
  nodes.setNodeAuth(id, "session", user);
  expect(nodes.activeConnectionStatus()).toBe("open");
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("timeout")));
  await expect(nodes.request(id, "/friends")).rejects.toThrow();
  expect(nodes.getNode(id)?.status).toBe("online");
  expect(nodes.activeConnectionStatus()).toBe("open");
  expect(Socket.instances).toHaveLength(1);
  ws.close();
  expect(nodes.activeConnectionStatus()).toBe("connecting");
  await vi.advanceTimersByTimeAsync(2000);
  expect(Socket.instances).toHaveLength(2);
  ws.ready();
  expect(nodes.activeConnectionStatus()).toBe("connecting");
  Socket.instances[1].ready();
  expect(nodes.activeConnectionStatus()).toBe("open");
});

it("retries a socket that never authenticates and ignores previous sessions", async () => {
  const stale = connect();
  await vi.advanceTimersByTimeAsync(22000);
  expect(Socket.instances).toHaveLength(2);
  const old = Socket.instances[1];
  old.ready();
  nodes.setNodeAuth(id, "different", user);
  stale.ready();
  old.ready();
  expect(nodes.activeConnectionStatus()).toBe("connecting");
  Socket.instances[2].ready();
  expect(nodes.activeConnectionStatus()).toBe("open");
});
