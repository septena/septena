-- Opt-in, content-free agent index (ADR 0091 §6, docs/AGENT_INDEX_SPEC.md §4.1).
-- Rows hold only daily aggregate counts per metric and normalised agent client.
-- No user, account, task, or device identifier column may ever be added here.

CREATE TABLE agent_index_days (
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  agent_client TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (day, metric, agent_client)
);

CREATE INDEX agent_index_days_client_day
  ON agent_index_days (agent_client, day);
