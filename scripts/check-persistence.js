// Автопроверка: создаёт задачу, перезапускает сервер и проверяет, что задача сохранилась.
// Запуск: npm run check:persistence   (нужны .env и применённые миграции)

const { spawn } = require("child_process");
const path = require("path");

const PORT = process.env.CHECK_PORT || "3100";
const BASE = `http://localhost:${PORT}`;
const TITLE = `persistence-check-${Date.now()}`;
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
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch (_) {
      /* ещё не поднялся */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Сервер не ответил за 10 секунд");
}

async function stopServer(child) {
  child.kill();
  await child.exited;
}

async function main() {
  let server = startServer();
  let createdId;

  try {
    await waitForServer(server);

    const res = await fetch(`${BASE}/api/tasks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: TITLE,
        description: "Проверка сохранения в PostgreSQL",
        status: "Новая",
        priority: "Высокий",
        dueDate: "2030-01-31"
      })
    });
    if (res.status !== 201) throw new Error(`POST вернул ${res.status}`);
    createdId = (await res.json()).id;
    console.log(`1. Задача создана, id=${createdId}`);

    await stopServer(server);
    console.log("2. Сервер остановлен");

    server = startServer();
    await waitForServer(server);
    console.log("3. Сервер запущен заново");

    const tasks = await (await fetch(`${BASE}/api/tasks`)).json();
    const found = tasks.find((t) => t.id === createdId && t.title === TITLE);
    if (!found) throw new Error("Задача НЕ найдена после перезапуска");
    if (found.dueDate !== "2030-01-31" || found.priority !== "Высокий") {
      throw new Error(`Поля задачи изменились: ${JSON.stringify(found)}`);
    }
    console.log("4. Задача найдена после перезапуска: ", JSON.stringify(found));

    const del = await fetch(`${BASE}/api/tasks/${createdId}`, { method: "DELETE" });
    if (del.status !== 204) throw new Error(`DELETE вернул ${del.status}`);
    console.log("5. Тестовая задача удалена");
    console.log("\nOK: данные сохраняются между перезапусками.");
  } finally {
    await stopServer(server);
  }
}

main().catch((err) => {
  console.error("\nПРОВЕРКА НЕ ПРОЙДЕНА:", err.message);
  process.exit(1);
});
