// Мини-клиент для скриптов проверки: помнит cookie сессии между запросами.
function makeClient(base) {
  let cookie = "";
  return async (path, { method = "GET", body } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(60000),
      redirect: "manual"
    });
    const set = res.headers.get("set-cookie");
    if (set && set.startsWith("fr_sid=")) cookie = set.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, json, text, headers: res.headers };
  };
}
module.exports = { makeClient };
