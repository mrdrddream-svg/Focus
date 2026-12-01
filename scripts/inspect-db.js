// Показывает, что сейчас в базе: таблицы, колонки tasks, число строк, применённые миграции.
// Запуск: npm run db:inspect   Ничего не изменяет.

const { pool } = require("../db");

const BASE = {
  id: "bigint", title: "character varying", description: "text", status: "text", priority: "text",
  due_date: "date", created_at: "timestamp with time zone", updated_at: "timestamp with time zone"
};

async function main() {
  const tables = (await pool.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1"
  )).rows.map((r) => r.table_name);
  console.log("Таблицы:", tables.join(", ") || "(нет)");

  if (tables.includes("schema_migrations")) {
    const m = (await pool.query("SELECT name FROM schema_migrations ORDER BY name")).rows.map((r) => r.name);
    console.log("Применённые миграции:", m.join(", ") || "(нет)");
  } else {
    console.log("Применённые миграции: таблицы schema_migrations нет (миграции ещё не запускались)");
  }

  if (!tables.includes("tasks")) return console.log("\nТаблицы tasks нет: просто выполните npm run migrate.");

  const cols = (await pool.query(
    "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'tasks' ORDER BY ordinal_position"
  )).rows;
  console.log("\nКолонки tasks:");
  cols.forEach((c) => console.log(`  ${c.column_name}: ${c.data_type}`));

  const count = (await pool.query("SELECT count(*)::int AS n FROM tasks")).rows[0].n;
  console.log(`\nСтрок в tasks: ${count}`);

  const have = Object.fromEntries(cols.map((c) => [c.column_name, c.data_type]));
  const problems = Object.entries(BASE).filter(([name, type]) => have[name] !== type)
    .map(([name, type]) => (have[name] ? `колонка ${name}: тип ${have[name]}, нужен ${type}` : `нет колонки ${name}`));
  console.log(problems.length
    ? `\nСтруктура tasks НЕ совпадает с ожидаемой:\n  - ${problems.join("\n  - ")}\nМиграция 004 приведёт таблицу к нужному виду с сохранением строк: выполните npm run migrate.`
    : "\nСтруктура tasks совпадает с ожидаемой: можно выполнять npm run migrate.");
}

main().catch((e) => { console.error(e.code || "", e.message || e); process.exitCode = 1; }).finally(() => pool.end());
