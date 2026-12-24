export class ApiError extends Error {
  constructor(public status: number, message: string, public data: Record<string, unknown> = {}) { super(message); }
}

export async function api<T = unknown>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: body === undefined ? undefined : { "Content-Type": "application/json" }, signal: AbortSignal.timeout(60_000) });
  } catch { throw new ApiError(0, "The dashboard server isn’t answering."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, String(data.error ?? "Something went wrong."), data);
  return data as T;
}

/** PRTG's units, shortened to fit: "4 msec" to "4 ms", "283,012 kbit/s" to "283 Mbit/s". */
export function pretty(v: string) {
  const kbit = /^([\d,.]+) kbit\/s$/i.exec(v);
  if (kbit) { const n = parseFloat(kbit[1].replace(/,/g, "")); if (n >= 1000) return `${n >= 10_000 ? Math.round(n / 1000).toLocaleString("en-US") : (n / 1000).toFixed(1)} Mbit/s`; }
  return v.replace(/ msec$/, " ms");
}
