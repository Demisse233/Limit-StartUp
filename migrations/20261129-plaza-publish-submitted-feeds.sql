-- Publication no longer depends on the first successful health check.
-- Moderator visibility is stored separately in plaza_feed_controls.
UPDATE plaza_feeds SET published = 1 WHERE published = 0;
