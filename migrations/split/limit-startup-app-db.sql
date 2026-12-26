CREATE TABLE user_bookmarks (
      user_id TEXT PRIMARY KEY,
      data_json TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    );
CREATE TABLE user_preferences(user_id TEXT PRIMARY KEY,prefs_json TEXT NOT NULL DEFAULT '{}',updated_at INTEGER NOT NULL);
