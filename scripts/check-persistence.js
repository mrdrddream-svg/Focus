// Автопроверка: регистрируется, создаёт задачу, перезапускает сервер и проверяет,
// что сессия и задача сохранились. Временный аккаунт в конце удаляется.
// Запуск: npm run check:persistence   (нужны .env и применённые миграции)

const { spawn } = require("child_process");
const path = require("path");
const { makeClient } = require("./http");

const PORT = process.env.CHECK_PORT || "3100";
const BASE = `http://localhost:${PORT}`;
const TITLE = `persistence-check-${Date.now()}`;
const EMAIL = `check-${Date.now()}@example.test`;
const PASSWORD = "Check-pass-123";
const SERVER = path.join(__dirname, "..", "server.js");

function startServer() {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT },
    stdio: ["ignore", "inherit", "inherit"]
  });
  child.exited = new Promise((resolve) => child.on("exit", resolve));
  return child;
}

async function waitForServer(child) {
  for (let i = 0; i < 50; i++) {
    if (child.exitCode !== null) throw new Error("Сервер завершился при запуске (см. вывод выше)");
    try {
      if ((await fetch(`${BASE}/healthz`)).ok) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Сервер не ответил за 10 секунд");
}

async function stopServer(child) {
  child.kill();
  await child.exited;
}

async function main() {
  const api = makeClient(BASE);
  let server = startServer();
  let registered = false;

  try {
    await waitForServer(server);

    const reg = await api("/api/auth/register", { method: "POST", body: { name: "Check", email: EMAIL, password: PASSWORD } });
    if (reg.status !== 201) throw new Error(`Регистрация вернула ${reg.status}: ${reg.text}`);
    registered = true;
    console.log("1. Пользователь зарегистрирован");

    const created = await api("/api/tasks", {
      method: "POST",
      body: { title: TITLE, description: "Проверка сохранения", priority: "Высокий", dueDate: "2030-01-31" }
    });
    if (created.status !== 201) throw new Error(`POST вернул ${created.status}`);
    const id = created.json.id;
    console.log(`2. Задача создана, id=${id}`);

    await stopServer(server);
    console.log("3. Сервер остановлен");
    server = startServer();
    await waitForServer(server);
    console.log("4. Сервер запущен заново");

    const me = await api("/api/auth/me");
    if (me.status !== 200) throw new Error("Сессия не пережила перезапуск");
    const found = (await api("/api/tasks")).json.find((t) => t.id === id && t.title === TITLE);
    if (!found) throw new Error("Задача НЕ найдена после перезапуска");
    if (found.dueDate !== "2030-01-31" || found.priority !== "Высокий") {
      throw new Error(`Поля задачи изменились: ${JSON.stringify(found)}`);
    }
    console.log("5. Сессия и задача на месте после перезапуска");
    console.log("\nOK: данные сохраняются между перезапусками.");
  } finally {
    if (registered) {
      const del = await api("/api/auth/me", { method: "DELETE", body: { password: PASSWORD } });
      console.log(del.status === 204 ? "Временный аккаунт удалён." : `Не удалось удалить временный аккаунт (${del.status}): ${EMAIL}`);
    }
    await stopServer(server);
  }
}

main().catch((err) => {
  console.error("\nПРОВЕРКА НЕ ПРОЙДЕНА:", err.message);
  process.exit(1);
});
