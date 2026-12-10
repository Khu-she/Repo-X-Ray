import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { app } from '../src/app.js';
import { env } from '../src/config/env.js';
import { User } from '../src/models/index.js';
import { decryptToken, encryptToken } from '../src/utils/crypto.js';
import { AUTH_COOKIE_NAME, signAuthToken, verifyAuthToken } from '../src/utils/jwt.js';

describe('Step 2: Crypto, JWT, and GitHub OAuth Routes', () => {
  let server;
  let baseUrl;
  let savedEnv;
  const origFindById = User.findById;
  const origFindOneAndUpdate = User.findOneAndUpdate;
  const origFetch = globalThis.fetch;

  before(async () => {
    savedEnv = { ...env };
    env.jwtSecret = 'test-jwt-secret-for-unit-tests';
    env.tokenEncryptionKey = crypto.randomBytes(32).toString('hex');
    env.githubClientId = 'test-client-id';
    env.githubClientSecret = 'test-client-secret';
    env.githubCallbackUrl = 'http://localhost:5000/api/auth/github/callback';
    env.clientUrl = 'http://localhost:5173';

    await new Promise((resolve) => {
      server = http.createServer(app);
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(() => {
    User.findById = origFindById;
    User.findOneAndUpdate = origFindOneAndUpdate;
    globalThis.fetch = origFetch;
  });

  after(async () => {
    Object.assign(env, savedEnv);
    await new Promise((resolve) => server.close(resolve));
  });

  it('encrypts and decrypts GitHub tokens with unique IVs and tamper detection', () => {
    const token = 'gho_secret_github_token_123';
    const cipher1 = encryptToken(token);
    const cipher2 = encryptToken(token);

    assert.notEqual(cipher1, cipher2);
    assert.equal(decryptToken(cipher1), token);
    assert.equal(decryptToken(cipher2), token);

    // Tampering with ciphertext must fail GCM authentication tag verification
    const parts = cipher1.split(':');
    parts[2] = `${parts[2].slice(0, -2)}ff`;
    assert.throws(() => decryptToken(parts.join(':')));
  });

  it('signs and verifies JWT session claims and rejects invalid tokens', () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const jwtToken = signAuthToken({
      userId,
      githubId: '999',
      username: 'octocat',
    });

    const decoded = verifyAuthToken(jwtToken);
    assert.equal(decoded.userId, userId);
    assert.equal(decoded.githubId, '999');
    assert.equal(decoded.username, 'octocat');

    assert.throws(() => verifyAuthToken(`${jwtToken}tampered`), {
      statusCode: 401,
    });
  });

  it('GET /api/auth/me returns 401 without cookie and 200 with valid httpOnly JWT cookie', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(unauthRes.status, 401);

    const userId = new mongoose.Types.ObjectId();
    User.findById = async (id) => {
      if (String(id) !== String(userId)) return null;
      return {
        _id: userId,
        githubId: '42',
        username: 'khushi',
        avatarUrl: 'https://avatars.githubusercontent.com/u/42',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      };
    };

    const token = signAuthToken({
      userId: userId.toString(),
      githubId: '42',
      username: 'khushi',
    });

    const authRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: `${AUTH_COOKIE_NAME}=${token}` },
    });
    const body = await authRes.json();

    assert.equal(authRes.status, 200);
    assert.equal(body.success, true);
    assert.equal(body.user.username, 'khushi');
    assert.equal(body.user.encryptedAccessToken, undefined);
  });

  it('GET /api/auth/github redirects to GitHub OAuth with CSRF state cookie', async () => {
    const res = await fetch(`${baseUrl}/api/auth/github`, { redirect: 'manual' });
    assert.equal(res.status, 302);

    const location = res.headers.get('location');
    assert.ok(location.startsWith('https://github.com/login/oauth/authorize?'));
    assert.ok(location.includes('client_id=test-client-id'));

    const setCookie = res.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('repo_xray_oauth_state='));
    assert.ok(setCookie.includes('HttpOnly'));
  });

  it('GET /api/auth/github/callback validates state, encrypts token, sets httpOnly JWT cookie, and redirects', async () => {
    // Mismatched state should fail with 400
    const badRes = await fetch(
      `${baseUrl}/api/auth/github/callback?code=abc&state=wrong`,
      { headers: { Cookie: 'repo_xray_oauth_state=expected' }, redirect: 'manual' }
    );
    assert.equal(badRes.status, 400);

    // Valid OAuth exchange flow with mocked GitHub API and User upsert
    let savedDoc = null;
    User.findOneAndUpdate = async (_filter, update) => {
      savedDoc = {
        _id: new mongoose.Types.ObjectId(),
        githubId: update.$setOnInsert.githubId,
        username: update.$set.username,
        avatarUrl: update.$set.avatarUrl,
        encryptedAccessToken: update.$set.encryptedAccessToken,
      };
      return savedDoc;
    };

    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith(baseUrl)) {
        return origFetch(url, init);
      }
      if (String(url).includes('login/oauth/access_token')) {
        return new Response(JSON.stringify({ access_token: 'gho_live_token' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (String(url).includes('api.github.com/user')) {
        return new Response(
          JSON.stringify({
            id: 777,
            login: 'octocat',
            avatar_url: 'https://avatars.githubusercontent.com/u/777',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    };

    const okRes = await fetch(
      `${baseUrl}/api/auth/github/callback?code=valid_code&state=state123`,
      { headers: { Cookie: 'repo_xray_oauth_state=state123' }, redirect: 'manual' }
    );

    assert.equal(okRes.status, 302);
    assert.equal(okRes.headers.get('location'), 'http://localhost:5173/dashboard');
    assert.equal(decryptToken(savedDoc.encryptedAccessToken), 'gho_live_token');

    const cookies = okRes.headers.getSetCookie();
    const authCookie = cookies.find((c) => c.startsWith(`${AUTH_COOKIE_NAME}=`));
    assert.ok(authCookie);
    assert.ok(authCookie.includes('HttpOnly'));
  });

  it('POST /api/auth/logout clears the session cookie', async () => {
    const res = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
    const body = await res.json();

    assert.equal(res.status, 200);
    assert.equal(body.success, true);
    const setCookie = res.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes(`${AUTH_COOKIE_NAME}=;`));
  });
});
