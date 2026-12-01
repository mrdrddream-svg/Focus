// Проверка опубликованного сайта: node scripts/smoke-remote.js https://your-app.onrender.com
// Создаёт двух временных пользователей, проверяет основные сценарии и защиту, затем удаляет их.

const { makeClient } = require("./http");

const BASE = (process.argv[2] || process.env.BASE_URL || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("Использование: npm run smoke:remote -- https://адрес-вашего-сайта");
  process.exit(1);
}

let failed = 0;
const check = (name, cond, extra = "") => {
  console.log(`${cond ? "✔" : "✘"} ${name}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failed++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PASSWORD = "Smoke-pass-123";
const stamp = Date.now();

async function waitUntilUp(anon) {
  // Бесплатный хостинг после простоя просыпается около минуты
  for (let i = 0; i < 30; i++) {
    try {
      if ((await anon("/healthz")).status === 200) return true;
    } catch (_) {}
    console.log("… сервис просыпается, жду");
    await sleep(5000);
  }
  return false;
}

async function main() {
  const anon = makeClient(BASE), a = makeClient(BASE), b = makeClient(BASE);
  const created = [];

  if (!(await waitUntilUp(anon))) return check("Сайт отвечает", false, "нет ответа за 2.5 минуты");
  check("Сайт отвечает (/healthz)", true);

  const home = await anon("/auth.html");
  check("Страница входа открывается", home.status === 200 && home.text.includes("FocusRoom"));
  check("Соединение с базой данных", (await anon("/api/health")).status === 200);

  for (const p of ["/.env", "/server.js", "/db.js", "/package.json", "/migrations/003_users_and_sessions.sql"]) {
    check(`Файл ${p} не отдаётся`, (await anon(p)).status !== 200);
  }
  const hdr = (await anon("/auth.html")).headers;
  check("Заголовки безопасности (CSP, nosniff)", Boolean(hdr.get("content-security-policy")) && hdr.get("x-content-type-options") === "nosniff");

  check("Задачи без входа недоступны (401)", (await anon("/api/tasks")).status === 401);
  check("Создание без входа запрещено (401)", (await anon("/api/tasks", { method: "POST", body: { title: "x" } })).status === 401);
  check("Чужой Origin отклоняется (403)", (await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: "{}" })).status === 403);

  const emailA = `smoke-a-${stamp}@example.test`, emailB = `smoke-b-${stamp}@example.test`;
  try {
    check("Слабый пароль отклоняется (400)", (await anon("/api/auth/register", { method: "POST", body: { name: "Smoke", email: emailA, password: "123" } })).status === 400);
    const ra = await a("/api/auth/register", { method: "POST", body: { name: "Smoke A", email: emailA, password: PASSWORD } });
    check("Регистрация (201)", ra.status === 201, `HTTP ${ra.status}`);
    if (ra.status !== 201) return;
    created.push([a, "A"]);
    check("Повторный email отклоняется (409)", (await anon("/api/auth/register", { method: "POST", body: { name: "Smoke", email: emailA.toUpperCase(), password: PASSWORD } })).status === 409);
    check("Неверный пароль (401)", (await anon("/api/auth/login", { method: "POST", body: { email: emailA, password: "wrong-password" } })).status === 401);
    check("Профиль после входа", (await a("/api/auth/me")).json?.email === emailA);

    check("Пустое название отклоняется (400)", (await a("/api/tasks", { method: "POST", body: { title: "" } })).status === 400);
    const title = `smoke-${stamp}`;
    const t = await a("/api/tasks", { method: "POST", body: { title, description: "проверка", priority: "Высокий", dueDate: "2030-01-31" } });
    check("Создание задачи (201)", t.status === 201, `HTTP ${t.status}`);
    const task = t.json;
    check("Задача видна в списке", (await a("/api/tasks")).json.some((x) => x.id === task.id && x.title === title));

    const done = await a(`/api/tasks/${task.id}`, { method: "PUT", body: { ...task, status: "Выполнена" } });
    check("Отметка «Выполнена» и дата выполнения", done.status === 200 && Boolean(done.json.completedAt));

    const rb = await b("/api/auth/register", { method: "POST", body: { name: "Smoke B", email: emailB, password: PASSWORD } });
    check("Второй пользователь зарегистрирован", rb.status === 201);
    created.push([b, "B"]);
    check("Второй пользователь не видит чужие задачи", !(await b("/api/tasks")).json.some((x) => x.id === task.id));
    check("Чужую задачу нельзя изменить (404)", (await b(`/api/tasks/${task.id}`, { method: "PUT", body: { ...task, title: "hack" } })).status === 404);
    check("Чужую задачу нельзя удалить (404)", (await b(`/api/tasks/${task.id}`, { method: "DELETE" })).status === 404);
    check("Задача владельца не пострадала", (await a("/api/tasks")).json.some((x) => x.id === task.id && x.title === title));

    check("Удаление своей задачи (204)", (await a(`/api/tasks/${task.id}`, { method: "DELETE" })).status === 204);

    check("Выход (204)", (await a("/api/auth/logout", { method: "POST" })).status === 204);
    check("После выхода задачи недоступны (401)", (await a("/api/tasks")).status === 401);
    const login = await a("/api/auth/login", { method: "POST", body: { email: emailA, password: PASSWORD } });
    check("Повторный вход (200)", login.status === 200);
  } finally {
    for (const [client, label] of created) {
      const del = await client("/api/auth/me", { method: "DELETE", body: { password: PASSWORD } });
      check(`Временный пользователь ${label} удалён`, del.status === 204, `HTTP ${del.status}`);
    }
  }
}

main()
  .catch((err) => check("Проверка завершилась без ошибок", false, err.message))
  .finally(() => {
    console.log(failed ? `\nПровалено проверок: ${failed}` : "\nВсе проверки пройдены.");
    process.exit(failed ? 1 : 0);
  });
