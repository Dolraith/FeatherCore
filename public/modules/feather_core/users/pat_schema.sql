-- Personal Access Tokens for external apps (e.g., FOOS Companion).
-- Safe to run multiple times on the FeatherCore MariaDB database.
CREATE TABLE IF NOT EXISTS foos_api_tokens (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id INT UNSIGNED NOT NULL,
    label VARCHAR(120) NOT NULL,
    token_prefix CHAR(12) NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    scopes VARCHAR(255) NOT NULL DEFAULT 'campaign:read,campaign:write',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at TIMESTAMP NULL,
    revoked_at TIMESTAMP NULL,
    INDEX idx_tokens_user (user_id, revoked_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
