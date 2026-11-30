-- Projects use app-generated string IDs and a schema-validated JSON snapshot.
-- Keep the original projects table intact for installations that already have it.
CREATE TABLE IF NOT EXISTS project_snapshots (
  id TEXT PRIMARY KEY,
  snapshot JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_project_snapshots_updated_at ON project_snapshots(updated_at DESC);
