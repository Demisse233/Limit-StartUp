CREATE TABLE IF NOT EXISTS passport_merge_guards (
 id TEXT PRIMARY KEY,
 allowed INTEGER NOT NULL CHECK(allowed=1)
);
