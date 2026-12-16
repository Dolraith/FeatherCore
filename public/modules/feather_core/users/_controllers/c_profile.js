/* global global */
const crypto = require('node:crypto');
const Controller = require(global.classPaths.controller);

const ALLOWED_SCOPES = new Set(['campaign:read', 'campaign:write', 'inventory:read', 'inventory:write']);
const DEFAULT_SCOPES = ['campaign:read', 'campaign:write'];

let sharedPool = null;
function getPool() {
    if (!sharedPool) {
        sharedPool = require('mariadb').createPool(global.settings.getDBConnection());
    }
    return sharedPool;
}

function hashToken(rawToken) {
    return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function generateRawToken() {
    return 'foos_pat_' + crypto.randomBytes(32).toString('hex');
}

function normalizeScopes(input) {
    const list = Array.isArray(input)
        ? input
        : typeof input === 'string'
            ? input.split(',').map(s => s.trim()).filter(Boolean)
            : DEFAULT_SCOPES;
    const valid = [...new Set(list.filter(s => ALLOWED_SCOPES.has(s)))];
    return valid.length ? valid : DEFAULT_SCOPES;
}

class CProfile extends Controller {
    _db() {
        return this._poolOverride || getPool();
    }

    _sessionUserId() {
        const id = Number(this._request?.session?.user_id);
        return Number.isInteger(id) && id > 0 ? id : null;
    }

    _json(status, payload) {
        this._response.set('Cache-Control', 'no-store');
        this._response.type('application/json');
        this._response.status(status);
        this.setView(payload);
    }

    async index() {
        const userId = this._sessionUserId();
        if (!userId) {
            this.setRedirect('/login');
            return;
        }
        this.setViewData('user_id', userId);
        this.setView('modules/feather_core/users/_views/v_profile');
    }

    async tokens() {
        const userId = this._sessionUserId();
        if (!userId) return this._json(401, { error: 'Sign in to manage access tokens.' });
        try {
            const rows = await this._db().query(
                `SELECT id, label, token_prefix, scopes, created_at, last_used_at, revoked_at
                 FROM foos_api_tokens
                 WHERE user_id = ?
                 ORDER BY revoked_at IS NOT NULL ASC, id DESC`,
                [userId]
            );
            const tokens = rows.map(row => ({
                id: Number(row.id),
                label: row.label,
                token_prefix: row.token_prefix,
                scopes: String(row.scopes || '').split(',').filter(Boolean),
                created_at: row.created_at,
                last_used_at: row.last_used_at,
                revoked_at: row.revoked_at
            }));
            this._json(200, { tokens });
        } catch (err) {
            console.error('CProfile.tokens:', err.code || err.message);
            this._json(500, { error: 'Token storage unavailable. Ensure pat_schema.sql has been applied.' });
        }
    }

    async create_token() {
        if (this._request.method !== 'POST') {
            return this._json(405, { error: 'Use POST to create a token.' });
        }
        const userId = this._sessionUserId();
        if (!userId) return this._json(401, { error: 'Sign in to create an access token.' });

        const rawLabel = typeof this._request.body?.label === 'string' ? this._request.body.label.trim() : '';
        if (!rawLabel || rawLabel.length > 120) {
            return this._json(400, { error: 'Enter a token label between 1 and 120 characters.' });
        }

        const scopes = normalizeScopes(this._request.body?.scopes);
        const token = generateRawToken();
        const tokenPrefix = token.slice(0, 12);
        const tokenHash = hashToken(token);

        try {
            const result = await this._db().query(
                `INSERT INTO foos_api_tokens (user_id, label, token_prefix, token_hash, scopes)
                 VALUES (?, ?, ?, ?, ?)`,
                [userId, rawLabel, tokenPrefix, tokenHash, scopes.join(',')]
            );
            this._json(201, {
                id: Number(result.insertId),
                label: rawLabel,
                token_prefix: tokenPrefix,
                token,
                scopes
            });
        } catch (err) {
            console.error('CProfile.create_token:', err.code || err.message);
            this._json(500, { error: 'Could not create token. Ensure pat_schema.sql has been applied.' });
        }
    }

    async revoke_token() {
        if (this._request.method !== 'POST') {
            return this._json(405, { error: 'Use POST to revoke a token.' });
        }
        const userId = this._sessionUserId();
        if (!userId) return this._json(401, { error: 'Sign in to revoke an access token.' });

        const tokenId = Number(this._request.body?.id);
        if (!Number.isInteger(tokenId) || tokenId < 1) {
            return this._json(400, { error: 'Provide a valid token id.' });
        }

        try {
            const result = await this._db().query(
                `UPDATE foos_api_tokens
                 SET revoked_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
                [tokenId, userId]
            );
            if (!result.affectedRows) {
                return this._json(404, { error: 'Active token not found.' });
            }
            this._json(200, { revoked: true, id: tokenId });
        } catch (err) {
            console.error('CProfile.revoke_token:', err.code || err.message);
            this._json(500, { error: 'Could not revoke token.' });
        }
    }
}

CProfile.hashToken = hashToken;
CProfile.generateRawToken = generateRawToken;
CProfile.normalizeScopes = normalizeScopes;

module.exports = CProfile;
