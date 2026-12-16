import { createApp } from 'https://unpkg.com/vue@3/dist/vue.esm-browser.js';

export function initVue(initData, components) {
    const app = createApp({
        data() {
            const data = {
                tokens: [],
                loading: true,
                busy: false,
                error: '',
                newLabel: '',
                scopePreset: 'readwrite',
                createdToken: null,
                copied: false
            };
            for (const key in initData) {
                data[key] = initData[key];
            }
            return data;
        },
        template: '#vuetemplate',
        async mounted() {
            await this.loadTokens();
        },
        methods: {
            formatDate(value) {
                try {
                    return new Date(value).toLocaleString();
                } catch {
                    return String(value);
                }
            },
            async loadTokens() {
                this.loading = true;
                this.error = '';
                try {
                    const res = await fetch('/profile/tokens', { credentials: 'same-origin' });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Could not load tokens.');
                    this.tokens = data.tokens || [];
                } catch (err) {
                    this.error = err.message;
                } finally {
                    this.loading = false;
                }
            },
            async createToken() {
                const label = this.newLabel.trim();
                if (!label || this.busy) return;
                this.busy = true;
                this.error = '';
                this.copied = false;
                const scopes = this.scopePreset === 'readonly'
                    ? ['campaign:read']
                    : ['campaign:read', 'campaign:write'];
                try {
                    const res = await fetch('/profile/create_token', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ label, scopes })
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Could not create token.');
                    this.createdToken = data;
                    this.newLabel = '';
                    await this.loadTokens();
                } catch (err) {
                    this.error = err.message;
                } finally {
                    this.busy = false;
                }
            },
            async revokeToken(id) {
                if (this.busy) return;
                this.busy = true;
                this.error = '';
                try {
                    const res = await fetch('/profile/revoke_token', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ id })
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Could not revoke token.');
                    await this.loadTokens();
                } catch (err) {
                    this.error = err.message;
                } finally {
                    this.busy = false;
                }
            },
            async copyToken(token) {
                try {
                    await navigator.clipboard.writeText(token);
                    this.copied = true;
                } catch {
                    this.copied = false;
                }
            }
        }
    });
    for (const key in components) {
        app.component(key, components[key]);
    }
    app.mount('#vuemain');
    window.vue = app;
}
