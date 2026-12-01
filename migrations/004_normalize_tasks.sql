-- Приводит таблицу tasks, созданную вручную (id uuid, даты без часового пояса и т.п.),
-- к структуре приложения с сохранением всех строк.
-- Если id уже bigint (таблицу создала миграция 001), ничего не делает.

DO $$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'tasks' AND column_name = 'id') <> 'bigint' THEN

    CREATE TABLE tasks_new (
      id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      title        VARCHAR(200) NOT NULL CHECK (length(btrim(title)) > 0),
      description  TEXT         NOT NULL DEFAULT '',
      status       TEXT         NOT NULL DEFAULT 'Новая'
                   CHECK (status IN ('Новая', 'В работе', 'Выполнена')),
      priority     TEXT         NOT NULL DEFAULT 'Средний'
                   CHECK (priority IN ('Низкий', 'Средний', 'Высокий')),
      due_date     DATE,
      created_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
      updated_at   TIMESTAMPTZ  NOT NULL DEFAULT now(),
      completed_at TIMESTAMPTZ,
      user_id      BIGINT REFERENCES users (id) ON DELETE CASCADE
    );

    INSERT INTO tasks_new (title, description, status, priority, due_date,
                           created_at, updated_at, completed_at, user_id)
    SELECT
      COALESCE(NULLIF(left(btrim(title), 200), ''), 'Без названия'),
      COALESCE(description, ''),
      CASE WHEN status IN ('Новая', 'В работе', 'Выполнена') THEN status ELSE 'Новая' END,
      CASE WHEN priority IN ('Низкий', 'Средний', 'Высокий') THEN priority ELSE 'Средний' END,
      due_date,
      COALESCE(created_at::timestamptz, now()),
      COALESCE(updated_at::timestamptz, now()),
      completed_at,
      user_id
    FROM tasks
    ORDER BY created_at;

    DROP TABLE tasks;
    ALTER TABLE tasks_new RENAME TO tasks;

    CREATE INDEX IF NOT EXISTS tasks_created_at_idx ON tasks (created_at DESC);
    CREATE INDEX IF NOT EXISTS tasks_user_idx ON tasks (user_id, created_at DESC);
  END IF;
END $$;
