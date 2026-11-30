// Применяет SQL-файлы из папки migrations/ по порядку имён.
// Уже применённые миграции записываются в таблицу schema_migrations и пропускаются.

const fs = require("fs");
const path = require("path");
const { pool } = require("../db");

const MIGRATIONS_DIR = path.join(__dirname, "..", "migrations");
const LOCK_ID = 727274; // произвольный ключ advisory-блокировки

async function main() {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort();

  const client = await pool.connect();

  try {
    // Не даём двум запускам миграций работать одновременно
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_ID]);

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name       TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const { rows } = await client.query("SELECT name FROM schema_migrations");
    const applied = new Set(rows.map((row) => row.name));

    let count = 0;
    for (const file of files) {
      if (applied.has(file)) continue;

      const sql = fs
        .readFileSync(path.join(MIGRATIONS_DIR, file), "utf8")
        .replace(/^\uFEFF/, "");

      console.log(`Применяю ${file}`);
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Миграция ${file} не применена: ${err.message}`);
      }
      count++;
    }

    console.log(count === 0 ? "Нет новых миграций." : `Готово, применено миграций: ${count}.`);
  } finally {
    try {
      await client.query("SELECT pg_advisory_unlock($1)", [LOCK_ID]);
    } catch (_) {
      /* соединение могло оборваться, блокировка снимется сама */
    }
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err.code || "", err.message || err);
  process.exit(1);
});
