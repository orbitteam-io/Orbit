/** Same-origin workspace API. Never place an approval grant, contact or selection in a URL. */
export async function pilotRequest<T>(orgId: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  if (!/^[a-zA-Z0-9-]+$/.test(orgId) || !/^[a-zA-Z0-9_/-]+(?:\?[^#]*)?$/.test(path))
    throw new Error("Invalid workspace route");
  const response = await fetch(`/api/app/organizations/${orgId}/master/${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal,
    ...(body === undefined
      ? {}
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const failure = await response.json().catch(() => null);
    const detail = failure?.error?.message ?? failure?.message;
    throw Object.assign(new Error(typeof detail === "string" ? detail : `Orbit (${response.status})`), {
      status: response.status,
      code: failure?.error?.code,
    });
  }
  return (await response.json()) as T;
}
