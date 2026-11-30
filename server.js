require("dotenv").config({ quiet: true });

const path = require("path");
const express = require("express");
const cors = require("cors");
const { pool } = require("./db");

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

app.use(cors());
app.use(express.json());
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

app.get("/api/tasks", async (req, res) => {
  const result = await pool.query(
    `SELECT ${COLUMNS} FROM tasks ORDER BY created_at DESC, id DESC`
  );
  res.json(result.rows);
});

app.post("/api/tasks", async (req, res) => {
  const { value, error } = parseTask(req.body);
  if (error) return res.status(400).json({ error });

  const result = await pool.query(
    `INSERT INTO tasks (title, description, status, priority, due_date, completed_at)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $3::text = 'Выполнена' THEN now() END)
     RETURNING ${COLUMNS}`,
    [value.title, value.description, value.status, value.priority, value.dueDate]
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
      WHERE id = $6
      RETURNING ${COLUMNS}`,
    [value.title, value.description, value.status, value.priority, value.dueDate, req.params.id]
  );

  if (result.rowCount === 0) return res.status(404).json({ error: "Задача не найдена" });
  res.json(result.rows[0]);
});

app.delete("/api/tasks/:id", async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ error: "Некорректный id" });

  const result = await pool.query("DELETE FROM tasks WHERE id = $1", [req.params.id]);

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

async function start() {
  try {
    const { rows } = await pool.query("SELECT to_regclass('public.tasks') AS tasks");
    if (!rows[0].tasks) {
      console.error("Таблица tasks не найдена. Выполните миграции: npm run migrate");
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
