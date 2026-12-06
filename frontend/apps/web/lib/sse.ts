import { ApiError, getApiLocale } from "@zomeli/api";

export type EventFrame = { id?: number; event: string; data: string };

export function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export function parseFrame(raw: string): EventFrame | null {
  if (!raw) return null;
  const event: EventFrame = { event: "message", data: "" };
  let hasField = false;
  for (const line of raw.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "id") {
      const parsed = Number(value);
      if (Number.isSafeInteger(parsed)) event.id = parsed;
      hasField = true;
    } else if (field === "event") {
      event.event = value;
      hasField = true;
    } else if (field === "data") {
      event.data += (event.data ? "\n" : "") + value;
      hasField = true;
    }
  }
  return hasField ? event : null;
}

export async function streamEvents(
  url: string,
  after: number,
  signal: AbortSignal,
  onConnect: () => void,
  onEvent: (event: EventFrame) => void,
): Promise<void> {
  const locale = getApiLocale();
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "Last-Event-ID": String(after),
      "Accept-Language": locale === "en" ? "en" : "zh-CN",
    },
    signal,
  });
  if (!response.ok || !response.body) {
    const expired = locale === "en" ? "Session expired. Please sign in again." : "登录状态已过期";
    const failed = locale === "en" ? "Failed to connect to task stream. Please retry." : "连接任务失败，请重试";
    throw new ApiError(response.status === 401 ? expired : failed, response.status);
  }
  onConnect();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
      let boundary: number;
      while ((boundary = buffer.indexOf("\n\n")) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const parsed = parseFrame(frame);
        if (parsed) onEvent(parsed);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
