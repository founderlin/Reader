CREATE TABLE IF NOT EXISTS work_versions (
  owner TEXT NOT NULL, id TEXT NOT NULL, revision INTEGER NOT NULL,
  title TEXT NOT NULL, changed INTEGER NOT NULL, snapshot TEXT NOT NULL,
  PRIMARY KEY (owner, id, revision)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS run_usage (
  owner TEXT NOT NULL, request_id TEXT NOT NULL, status TEXT NOT NULL,
  changed INTEGER NOT NULL, result TEXT,
  PRIMARY KEY (owner, request_id)
);
