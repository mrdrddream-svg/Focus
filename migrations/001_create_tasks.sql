-- Таблица задач FocusRoom

CREATE TABLE IF NOT EXISTS tasks (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  title       VARCHAR(200) NOT NULL CHECK (length(btrim(title)) > 0),
  description TEXT         NOT NULL DEFAULT '',
  status      TEXT         NOT NULL DEFAULT 'Новая'
              CHECK (status IN ('Новая', 'В работе', 'Выполнена')),
  priority    TEXT         NOT NULL DEFAULT 'Средний'
              CHECK (priority IN ('Низкий', 'Средний', 'Высокий')),
  due_date    DATE,
  created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tasks_created_at_idx ON tasks (created_at DESC);
