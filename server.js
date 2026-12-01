require("dotenv").config({ quiet: true });

const fs = require("fs");
const path = require("path");
const express = require("express");
const { pool } = require("./db");
const { router: authRouter, requireAuth } = require("./auth");

const STATUSES = ["Новая", "В работе", "Выполнена"];
const PRIORITIES = ["Низкий", "Средний", "Высокий"];

// due_date отдаём строкой YYYY-MM-DD, чтобы не зависеть от часовых поясов
const COLUMNS = `
  id,
  title,
  description,
  status,
  priority,
  due_date::text AS "dueDate",
  created_at     AS "createdAt",
  updated_at     AS "updatedAt",
  completed_at   AS "completedAt"
`;

const app = express();

// За прокси хостинга (Render): TRUST_PROXY=1, иначе req.ip и req.secure будут неверными
if (process.env.TRUST_PROXY) app.set("trust proxy", Number(process.env.TRUST_PROXY));
app.disable("x-powered-by");

app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
      "base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
  });
  if (req.secure) res.set("Strict-Transport-Security", "max-age=15552000");
  if (req.path.startsWith("/api")) res.set("Cache-Control", "no-store");
  next();
});

// Защита от CSRF: изменяющие запросы принимаем только с нашего же сайта
app.use((req, res, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.get("origin")) {
    let same = false;
    try { same = new URL(req.get("origin")).host === req.get("host"); } catch (_) {}
    if (!same) return res.status(403).json({ error: "Недопустимый источник запроса" });
  }
  next();
});

app.use(express.json({ limit: "20kb" }));
// Раздаём только папку public, а не весь проект
app.use(express.static(path.join(__dirname, "public")));

function parseTask(body) {
  const b = body || {};
  const title = String(b.title ?? "").trim();
  const description = String(b.description ?? "");
  const status = b.status ?? STATUSES[0];
  const priority = b.priority ?? PRIORITIES[1];
  const dueDate = b.dueDate || null;

  if (!title) return { error: "Название обязательно" };
  if (title.length > 200) return { error: "Название не длиннее 200 символов" };
  if (!STATUSES.includes(status)) return { error: "Недопустимый статус" };
  if (!PRIORITIES.includes(priority)) return { error: "Недопустимый приоритет" };
  if (dueDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return { error: "Срок должен быть в формате ГГГГ-ММ-ДД" };
  }

  return { value: { title, description, status, priority, dueDate } };
}

function isValidId(id) {
  return /^\d{1,18}$/.test(id);
}

// Для проверок хостинга: не трогает базу, чтобы не будить её зря
app.get("/healthz", (req, res) => res.json({ ok: true }));

app.get("/api/health", async (req, res) => {
  await pool.query("SELECT 1");
  res.json({ ok: true });
});

app.use("/api/auth", authRouter);
app.use("/api/tasks", requireAuth);

app.get("/api/tasks", async (req, res) => {
  const result = await pool.query(
    `SELECT ${COLUMNS} FROM tasks WHERE user_id = $1 ORDER BY created_at DESC, id DESC`,
    [req.user.id]
  );
  res.json(result.rows);
});

app.post("/api/tasks", async (req, res) => {
  const { value, error } = parseTask(req.body);
  if (error) return res.status(400).json({ error });

  const result = await pool.query(
    `INSERT INTO tasks (title, description, status, priority, due_date, completed_at, user_id)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $3::text = 'Выполнена' THEN now() END, $6)
     RETURNING ${COLUMNS}`,
    [value.title, value.description, value.status, value.priority, value.dueDate, req.user.id]
  );

  res.status(201).json(result.rows[0]);
});

app.put("/api/tasks/:id", async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "Некорректный id" });

  const { value, error } = parseTask(req.body);
  if (error) return res.status(400).json({ error });

  const result = await pool.query(
    `UPDATE tasks
        SET title = $1, description = $2, status = $3, priority = $4,
            due_date = $5, updated_at = now(),
            completed_at = CASE WHEN $3::text = 'Выполнена'
                                THEN COALESCE(completed_at, now()) END
      WHERE id = $6 AND user_id = $7
      RETURNING ${COLUMNS}`,
    [value.title, value.description, value.status, value.priority, value.dueDate, req.params.id, req.user.id]
  );

  if (result.rowCount === 0) return res.status(404).json({ error: "Задача не найдена" });
  res.json(result.rows[0]);
});

app.delete("/api/tasks/:id", async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "Некорректный id" });

  const result = await pool.query("DELETE FROM tasks WHERE id = $1 AND user_id = $2", [req.params.id, req.user.id]);

  if (result.rowCount === 0) return res.status(404).json({ error: "Задача не найдена" });
  res.status(204).end();
});

// Express 5 сам передаёт сюда ошибки из async-обработчиков
app.use((err, req, res, next) => {
  const status = err.status || (String(err.code).startsWith("22") ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({
    error: status >= 500 ? "Внутренняя ошибка сервера" : err.message
  });
});

// Проверяем, что применены все миграции из папки migrations/
async function checkMigrations() {
  const files = fs.readdirSync(path.join(__dirname, "migrations")).filter((f) => f.endsWith(".sql"));
  let applied = [];
  try {
    applied = (await pool.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name);
  } catch (err) {
    if (err.code !== "42P01") throw err; // таблицы schema_migrations ещё нет
  }
  return files.filter((f) => !applied.includes(f)).sort();
}

async function start() {
  try {
    const pending = await checkMigrations();
    if (pending.length > 0) {
      console.error(`Не применены миграции: ${pending.join(", ")}`);
      console.error("Выполните в папке проекта: npm run migrate, затем снова npm start");
      process.exit(1);
    }
  } catch (err) {
    console.error("Не удалось подключиться к PostgreSQL:", err.code || "", err.message || "");
    console.error("Проверьте, что сервер запущен и значения в .env верны.");
    process.exit(1);
  }

  const port = process.env.PORT || 3000;
  const server = app.listen(port, () => {
    console.log(`FocusRoom запущен: http://localhost:${port}`);
  });

  const shutdown = () => {
    server.close(() => pool.end().then(() => process.exit(0)));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

start();
