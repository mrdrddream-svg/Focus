-- Когда задача была выполнена (нужно для статистики и прогресса за день)
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

UPDATE tasks SET completed_at = updated_at WHERE status = 'Выполнена' AND completed_at IS NULL;
