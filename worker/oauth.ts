import { translations } from '../src/i18n/translations';
import { checkPassword, type PasswordCheck } from './auth';
import { digest, randomHex } from './crypto';
import { parseObject, readText, reply, type Env } from './http';

/**
 * OAuth 2.1 with PKCE for Claude's custom connector. The only client is Claude: a code is sent to these addresses and
 * nowhere else, so a registration needs no storage and a link made by someone else cannot carry a code away.
 */
const CALLBACKS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'];
const CLIENT_ID = 'claude';
const CODE_MS = 5 * 60_000;
const ACCESS_MS = 60 * 60_000;
const REFRESH_MS = 90 * 86_400_000;
/** A SHA-256 digest as base64url. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const MAX_BODY_BYTES = 20_000;

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

async function toChallenge(verifier: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(hash)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

const PASSWORD_ERRORS = {
  wrong_password: 'authWrongPassword',
  too_many_attempts: 'authRateLimit',
  password_not_set: 'authNoPassword',
} as const;

/**
 * The page on which the owner lets Claude in. It always asks for the password: the session cookie does not come along here.
 * Enter presses the first button of a form, so "allow" comes first.
 */
async function consentPage(env: Env, params: URLSearchParams, error?: Exclude<PasswordCheck, 'ok'>): Promise<Response> {
  const saved = await env.DB.prepare('SELECT language FROM user_settings').first<string>('language');
  const lang = saved === 'en' ? 'en' : 'tr';
  const t = translations[lang];
  const hidden = ['client_id', 'redirect_uri', 'code_challenge', 'state']
    .map((name) => `<input type="hidden" name="${name}" value="${escapeHtml(params.get(name) ?? '')}">`)
    .join('');
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Monexa</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#121214;color:#f4f4f5;font:15px/1.5 system-ui,sans-serif}
form{box-sizing:border-box;width:calc(100% - 32px);max-width:400px;padding:22px;border:1px solid #333;border-radius:16px;background:#1c1c20}
h1{margin:0 0 8px;font-size:18px}p{margin:0 0 14px;color:#b4b4bb;font-size:14px}p.error{color:#ff8a80}
input[type=password]{box-sizing:border-box;width:100%;margin-top:6px;padding:12px;border:1px solid #444;border-radius:10px;background:#121214;color:#fff;font-size:16px}
div{display:flex;flex-direction:row-reverse;gap:8px;margin-top:16px}button{flex:1;padding:12px;border:0;border-radius:10px;background:#333;color:#fff;font:inherit;font-weight:600;cursor:pointer}
button.ok{background:#ef5350}</style></head><body>
<form method="post" action="/oauth/authorize"><h1>${t.connectorConsentTitle}</h1><p>${t.connectorConsentInfo}</p>
${error ? `<p class="error" role="alert">${t[PASSWORD_ERRORS[error]]}</p>` : ''}${hidden}
<label>${t.loginPassword}<input type="password" name="password" maxlength="200" autocomplete="current-password" autofocus></label>
<div><button class="ok" name="decision" value="allow">${t.connectorAllow}</button><button name="decision" value="deny">${t.connectorDeny}</button></div>
</form></body></html>`;
  return new Response(html, {
    status: error ? (error === 'too_many_attempts' ? 429 : 401) : 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      // Browsers apply `form-action` also to the redirect after the form
      'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://claude.ai https://claude.com; frame-ancestors 'none'`,
    },
  });
}

function isValidRequest(params: URLSearchParams): boolean {
  return (
    params.get('client_id') === CLIENT_ID &&
    CALLBACKS.includes(params.get('redirect_uri') ?? '') &&
    CHALLENGE.test(params.get('code_challenge') ?? '')
  );
}

async function authorize(request: Request, url: URL, env: Env): Promise<Response> {
  if (request.method === 'GET') {
    const { searchParams } = url;
    const isCodeFlow = searchParams.get('response_type') === 'code' && searchParams.get('code_challenge_method') === 'S256';
    return isCodeFlow && isValidRequest(searchParams)
      ? consentPage(env, searchParams)
      : reply({ error: 'invalid_request' }, 400);
  }
  // Only the page above may send the form
  if (request.headers.get('Origin') !== url.origin) return reply({ error: 'access_denied' }, 403);
  const form = new URLSearchParams((await readText(request, MAX_BODY_BYTES)) ?? '');
  if (!isValidRequest(form)) return reply({ error: 'invalid_request' }, 400);

  const redirectUri = form.get('redirect_uri')!;
  const target = new URL(redirectUri);
  if (form.has('state')) target.searchParams.set('state', form.get('state')!);
  if (form.get('decision') !== 'allow') {
    target.searchParams.set('error', 'access_denied');
    return Response.redirect(target.toString(), 302);
  }
  const check = await checkPassword(request, env, form.get('password'));
  if (check !== 'ok') return consentPage(env, form, check);

  const code = randomHex();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM connector_codes WHERE expires_at < ?').bind(now),
    env.DB.prepare(
      'INSERT INTO connector_codes (code_hash, redirect_uri, code_challenge, expires_at) VALUES (?, ?, ?, ?)'
    ).bind(await digest(code), redirectUri, form.get('code_challenge'), now + CODE_MS),
  ]);
  target.searchParams.set('code', code);
  return Response.redirect(target.toString(), 302);
}

async function giveTokens(request: Request, env: Env): Promise<Response> {
  const form = new URLSearchParams((await readText(request, MAX_BODY_BYTES)) ?? '');
  const now = Date.now();
  const access = randomHex();
  const refresh = randomHex();
  const tokens = [await digest(access), now + ACCESS_MS, await digest(refresh), now + REFRESH_MS, now];
  let isGranted = false;

  if (form.get('grant_type') === 'authorization_code') {
    // Deleting it first makes the code work once, also when two requests come together
    const code = await env.DB.prepare(
      'DELETE FROM connector_codes WHERE code_hash = ? RETURNING redirect_uri, code_challenge, expires_at'
    )
      .bind(await digest(form.get('code') ?? ''))
      .first<{ redirect_uri: string; code_challenge: string; expires_at: number }>();
    isGranted =
      code !== null &&
      code.expires_at > now &&
      code.redirect_uri === form.get('redirect_uri') &&
      code.code_challenge === (await toChallenge(form.get('code_verifier') ?? ''));
    if (isGranted) {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM connector_grants WHERE refresh_expires_at < ?').bind(now),
        env.DB.prepare(
          `INSERT INTO connector_grants (access_hash, access_expires_at, refresh_hash, refresh_expires_at, last_used_at, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?5)`
        ).bind(...tokens),
      ]);
    }
  } else if (form.get('grant_type') === 'refresh_token') {
    const row = await env.DB.prepare(
      `UPDATE connector_grants
       SET access_hash = ?1, access_expires_at = ?2, refresh_hash = ?3, refresh_expires_at = ?4, last_used_at = ?5
       WHERE refresh_hash = ?6 AND refresh_expires_at > ?5 RETURNING id`
    )
      .bind(...tokens, await digest(form.get('refresh_token') ?? ''))
      .first();
    isGranted = row !== null;
  } else {
    return reply({ error: 'unsupported_grant_type' }, 400);
  }

  if (!isGranted) return reply({ error: 'invalid_grant' }, 400);
  return reply({ access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh });
}

/** The answer to a sign-in request of Claude; null when the address is not one of them. */
export async function answerOAuth(request: Request, url: URL, env: Env): Promise<Response | null> {
  const { origin } = url;
  switch (`${request.method} ${url.pathname}`) {
    case 'GET /.well-known/oauth-protected-resource':
    case 'GET /.well-known/oauth-protected-resource/mcp':
      return reply({ resource: `${origin}/mcp`, authorization_servers: [origin], bearer_methods_supported: ['header'] });
    case 'GET /.well-known/oauth-authorization-server':
      return reply({
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        registration_endpoint: `${origin}/oauth/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      });
    case 'POST /oauth/register': {
      const wanted = parseObject(await readText(request, MAX_BODY_BYTES))?.redirect_uris;
      const uris = Array.isArray(wanted) ? wanted.filter((uri) => CALLBACKS.includes(uri)) : [];
      if (!uris.length) return reply({ error: 'invalid_redirect_uri' }, 400);
      return reply(
        {
          client_id: CLIENT_ID,
          client_name: 'Claude',
          redirect_uris: uris,
          token_endpoint_auth_method: 'none',
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
        },
        201
      );
    }
    case 'GET /oauth/authorize':
    case 'POST /oauth/authorize':
      return authorize(request, url, env);
    case 'POST /oauth/token':
      return giveTokens(request, env);
    default:
      return null;
  }
}

/** True when the request carries a valid access token. */
export async function hasConnectorToken(request: Request, env: Env): Promise<boolean> {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!token) return false;
  const now = Date.now();
  const row = await env.DB.prepare(
    'UPDATE connector_grants SET last_used_at = ? WHERE access_hash = ? AND access_expires_at > ? RETURNING id'
  )
    .bind(now, await digest(token), now)
    .first();
  return row !== null;
}
