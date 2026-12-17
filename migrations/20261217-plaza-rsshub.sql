ALTER TABLE plaza_classification RENAME TO plaza_classification_legacy;
CREATE TABLE IF NOT EXISTS plaza_classification (
 feed_id TEXT PRIMARY KEY,
 override_category TEXT CHECK(override_category IN ('popular','social-media','new-media','traditional-media','bbs','blog','programming','design','live','multimedia','picture','anime','program-update','university','forecast','travel','shopping','game','reading','government','study','journal','finance','sport','other')),
 version INTEGER NOT NULL DEFAULT 0,
 source TEXT,
 updated_at INTEGER
);

INSERT INTO plaza_classification SELECT feed_id,CASE override_category WHEN 'technology' THEN 'new-media' WHEN 'development' THEN 'programming' WHEN 'news' THEN 'traditional-media' WHEN 'gaming' THEN 'game' WHEN 'culture' THEN 'reading' WHEN 'life' THEN 'blog' ELSE override_category END,version,source,updated_at FROM plaza_classification_legacy;
UPDATE plaza_feeds SET category=CASE category WHEN 'technology' THEN 'new-media' WHEN 'development' THEN 'programming' WHEN 'news' THEN 'traditional-media' WHEN 'gaming' THEN 'game' WHEN 'culture' THEN 'reading' WHEN 'life' THEN 'blog' ELSE category END WHERE category IN ('technology','development','news','gaming','culture','life','other');
DROP TABLE plaza_classification_legacy;
