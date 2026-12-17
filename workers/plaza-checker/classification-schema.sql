CREATE TABLE IF NOT EXISTS plaza_classification (
 feed_id TEXT PRIMARY KEY,
 override_category TEXT CHECK(override_category IN ('popular','social-media','new-media','traditional-media','bbs','blog','programming','design','live','multimedia','picture','anime','program-update','university','forecast','travel','shopping','game','reading','government','study','journal','finance','sport','other')),
 version INTEGER NOT NULL DEFAULT 0,
 source TEXT,
 updated_at INTEGER
);
