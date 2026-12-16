const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

class StubController {
    setViewData(prop, value) { this._viewData[prop] = value; }
    setRedirect(target) { this._view = target; this._mode = 'redirect'; }
    setView(viewPath) {
        if (typeof viewPath === 'object') {
            this._view = JSON.stringify(viewPath);
            this._mode = 'json';
        } else {
            this._view = viewPath;
        }
    }
}

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === '__stub_controller__') return StubController;
    return origLoad.apply(this, arguments);
};
global.classPaths = { controller: '__stub_controller__' };
global._permissions = { _request: null };

const CProfile = require('./_controllers/c_profile.js');

function createMockDb() {
    let nextId = 1;
    const rows = [];
    return {
        rows,
        async query(sql, params = []) {
            if (/^INSERT INTO foos_api_tokens/i.test(sql.trim())) {
                const [user_id, label, token_prefix, token_hash, scopes] = params;
                const row = {
                    id: nextId++,
                    user_id,
                    label,
                    token_prefix,
                    token_hash,
                    scopes,
                    created_at: new Date().toISOString(),
                    last_used_at: null,
                    revoked_at: null
                };
                rows.push(row);
                return { insertId: row.id, affectedRows: 1 };
            }
            if (/^SELECT id, label, token_prefix/i.test(sql.trim())) {
                const [user_id] = params;
                return rows
                    .filter(r => r.user_id === user_id)
                    .map(({ id, label, token_prefix, scopes, created_at, last_used_at, revoked_at }) => ({
                        id, label, token_prefix, scopes, created_at, last_used_at, revoked_at
                    }));
            }
            if (/^UPDATE foos_api_tokens/i.test(sql.trim())) {
                const [id, user_id] = params;
                const row = rows.find(r => r.id === id && r.user_id === user_id && !r.revoked_at);
                if (!row) return { affectedRows: 0 };
                row.revoked_at = new Date().toISOString();
                return { affectedRows: 1 };
            }
            throw new Error('Unexpected SQL: ' + sql);
        }
    };
}

async function invoke(db, action, { method = 'GET', userId = null, body = {} } = {}) {
    const req = { method, session: userId ? { user_id: userId } : {}, body };
    const headers = {};
    let statusCode = 200;
    let sentBody = null;
    let redirectedTo = null;
    const res = {
        set(k, v) { headers[k.toLowerCase()] = v; return this; },
        type(v) { headers['content-type'] = v; return this; },
        status(code) { statusCode = code; return this; },
        send(payload) { sentBody = payload; },
        redirect(target) { redirectedTo = target; }
    };
    const instance = Object.create(CProfile.prototype);
    instance._request = req;
    instance._response = res;
    instance._view = null;
    instance._viewData = {};
    instance._mode = 'html';
    instance._poolOverride = db;
    await instance[action]();
    if (instance._mode === 'redirect') res.redirect(instance._view);
    else if (instance._mode === 'json') res.send(instance._view);
    return {
        statusCode,
        headers,
        redirectedTo,
        view: instance._view,
        json: typeof sentBody === 'string' ? JSON.parse(sentBody) : sentBody
    };
}

test('CProfile PAT lifecycle: auth gate, create, hash-only storage, list, owner-scoped revoke', async () => {
    const db = createMockDb();

    const anonIndex = await invoke(db, 'index');
    assert.equal(anonIndex.redirectedTo, '/login');

    const anonTokens = await invoke(db, 'tokens');
    assert.equal(anonTokens.statusCode, 401);

    const created = await invoke(db, 'create_token', {
        method: 'POST',
        userId: 7,
        body: { label: 'Ken Laptop', scopes: ['campaign:read', 'campaign:write', 'invalid:scope'] }
    });
    assert.equal(created.statusCode, 201);
    assert.match(created.json.token, /^foos_pat_[0-9a-f]{64}$/);
    assert.equal(created.json.token_prefix, created.json.token.slice(0, 12));
    assert.deepEqual(created.json.scopes, ['campaign:read', 'campaign:write']);
    assert.equal(db.rows.length, 1);
    assert.equal(db.rows[0].token_hash, CProfile.hashToken(created.json.token));

    const listed = await invoke(db, 'tokens', { userId: 7 });
    assert.equal(listed.statusCode, 200);
    assert.equal(listed.json.tokens.length, 1);
    assert.equal(listed.json.tokens[0].token_hash, undefined);
    assert.equal(listed.json.tokens[0].token, undefined);
    assert.equal(listed.json.tokens[0].label, 'Ken Laptop');

    // Another user cannot revoke user 7's token
    const otherRevoke = await invoke(db, 'revoke_token', {
        method: 'POST',
        userId: 8,
        body: { id: created.json.id }
    });
    assert.equal(otherRevoke.statusCode, 404);

    // Owner revokes token
    const ownerRevoke = await invoke(db, 'revoke_token', {
        method: 'POST',
        userId: 7,
        body: { id: created.json.id }
    });
    assert.equal(ownerRevoke.statusCode, 200);
    assert.equal(ownerRevoke.json.revoked, true);
    assert.ok(db.rows[0].revoked_at);
});
