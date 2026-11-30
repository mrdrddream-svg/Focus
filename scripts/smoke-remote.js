// Проверка опубликованного сайта: node scripts/smoke-remote.js https://your-app.onrender.com
// Создаёт тестовую задачу, проверяет основные сценарии и удаляет её.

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
const call = (path, opts = {}) =>
  fetch(BASE + path, {
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(60000),
    ...opts
  });

async function waitUntilUp() {
  // Бесплатный хостинг после простоя просыпается около минуты
  for (let i = 0; i < 30; i++) {
    try {
      if ((await call("/healthz")).ok) return true;
    } catch (_) {}
    console.log("… сервис просыпается, жду");
    await sleep(5000);
  }
  return false;
}

async function main() {
  if (!(await waitUntilUp())) {
    check("Сайт отвечает", false, "нет ответа за 2.5 минуты");
    return;
  }
  check("Сайт отвечает (/healthz)", true);

  const home = await call("/");
  check("Главная страница открывается", home.status === 200 && (await home.text()).includes("FocusRoom"));

  const health = await call("/api/health");
  check("Соединение с базой данных", health.status === 200, `HTTP ${health.status}`);

  for (const p of ["/.env", "/server.js", "/package.json", "/migrations/001_create_tasks.sql"]) {
    const r = await call(p);
    check(`Файл ${p} не отдаётся`, r.status !== 200, `HTTP ${r.status}`);
  }

  const bad = await call("/api/tasks", { method: "POST", body: JSON.stringify({ title: "" }) });
  check("Пустое название отклоняется (400)", bad.status === 400, `HTTP ${bad.status}`);

  const title = `smoke-${Date.now()}`;
  const created = await call("/api/tasks", {
    method: "POST",
    body: JSON.stringify({ title, description: "проверка", priority: "Высокий", dueDate: "2030-01-31" })
  });
  check("Создание задачи (201)", created.status === 201, `HTTP ${created.status}`);
  if (created.status !== 201) return;
  const task = await created.json();

  try {
    const list = await (await call("/api/tasks")).json();
    check("Задача видна в списке", list.some((t) => t.id === task.id && t.title === title));

    const done = await call(`/api/tasks/${task.id}`, {
      method: "PUT",
      body: JSON.stringify({ ...task, status: "Выполнена" })
    });
    const doneTask = await done.json();
    check("Отметка «Выполнена»", done.status === 200 && doneTask.status === "Выполнена");
    check("Дата выполнения записана", Boolean(doneTask.completedAt));
  } finally {
    const del = await call(`/api/tasks/${task.id}`, { method: "DELETE" });
    check("Удаление тестовой задачи (204)", del.status === 204, `HTTP ${del.status}`);
  }

  const after = await (await call("/api/tasks")).json();
  check("Задачи больше нет в списке", !after.some((t) => t.id === task.id));
}

main()
  .catch((err) => check("Проверка завершилась без ошибок", false, err.message))
  .finally(() => {
    console.log(failed ? `\nПровалено проверок: ${failed}` : "\nВсе проверки пройдены.");
    process.exit(failed ? 1 : 0);
  });
