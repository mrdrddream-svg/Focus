require("dotenv").config({ quiet: true });

const { Pool } = require("pg");

function buildConfig() {
  if (process.env.DATABASE_URL) {
    return { connectionString: process.env.DATABASE_URL };
  }

  const required = ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD"];
  const missing = required.filter((name) => !process.env[name]);

  if (missing.length > 0) {
    console.error(
      `Не заданы переменные окружения: ${missing.join(", ")}.\n` +
        "Создайте файл .env на основе .env.example (см. README)."
    );
    process.exit(1);
  }

  return {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD
  };
}

const pool = new Pool({
  ...buildConfig(),
  max: 5,
  connectionTimeoutMillis: 15000, // запас на «пробуждение» базы на бесплатных тарифах
  idleTimeoutMillis: 30000
});

// Без обработчика обрыв простаивающего соединения завершил бы процесс
pool.on("error", (err) => console.error("Ошибка простаивающего соединения с БД:", err.message));

module.exports = { pool };
