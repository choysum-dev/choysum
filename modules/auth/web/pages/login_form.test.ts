// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ref, nextTick } from 'vue';
import { ChoysumError } from '../error';
import {
  decodeLoginRedirectPath,
  formatLoginError,
  isUnsafeLoginRedirectPath,
  normalizeLoginRedirectOrigin,
  resolveLoginRedirect,
  resolveLoginRedirectOrigin,
  runLoginSubmit,
  runHandledAuthSubmit,
  validateLoginForm,
  watchClearPageErrorOnCredentialChange,
  type LoginFieldErrors,
  type LoginFormFields,
} from './login_form';

const t = (msg: string) => msg;

function emptyErrors(): LoginFieldErrors {
  return { username: '', password: '' };
}

test('resolveLoginRedirect: defaults to / when query missing or blank', () => {
  expect(resolveLoginRedirect(undefined)).toBe('/');
  expect(resolveLoginRedirect(null)).toBe('/');
  expect(resolveLoginRedirect('   ')).toBe('/');
});

test('resolveLoginRedirect: keeps same-origin relative paths', () => {
  expect(resolveLoginRedirect('/auth/tokens')).toBe('/auth/tokens');
  expect(resolveLoginRedirect('/web/?tab=1')).toBe('/web/?tab=1');
  expect(resolveLoginRedirect('/web/#section')).toBe('/web/#section');
});

test('resolveLoginRedirect: rejects absolute and protocol-relative URLs', () => {
  expect(resolveLoginRedirect('https://evil.example/phish')).toBe('/');
  expect(resolveLoginRedirect('http://evil.example')).toBe('/');
  expect(resolveLoginRedirect('//evil.example/path')).toBe('/');
  expect(resolveLoginRedirect('auth/tokens')).toBe('/');
});

test('resolveLoginRedirect: rejects backslash open-redirect payloads', () => {
  expect(resolveLoginRedirect('/\\evil.example/phish')).toBe('/');
  expect(resolveLoginRedirect('/\\\\evil.example')).toBe('/');
});

test('resolveLoginRedirect: rejects normalization that yields protocol-relative paths', () => {
  expect(resolveLoginRedirect('/..//evil.example')).toBe('/');
  expect(resolveLoginRedirect('/a/..//evil.com')).toBe('/');
  expect(resolveLoginRedirect('/%2e%2e/%2e%2e//evil.com')).toBe('/');
});

test('resolveLoginRedirect: rejects percent-encoded separators that decode to // or \\', () => {
  expect(resolveLoginRedirect('/%2f%2fevil.com')).toBe('/');
  expect(resolveLoginRedirect('/%2F%2Fevil.com')).toBe('/');
  expect(resolveLoginRedirect('/ok%2f%2fevil')).toBe('/');
  expect(resolveLoginRedirect('/ok%5cevil')).toBe('/');
  // Multiply-encoded separators survive a single decode pass.
  expect(resolveLoginRedirect('/%252f%252fevil.example')).toBe('/');
});

test('resolveLoginRedirect: rejects path when decodeURIComponent throws', () => {
  // Malformed percent-encoding must fail closed (encoded checks alone are insufficient).
  expect(
    resolveLoginRedirect('/ok', {
      origin: 'http://localhost',
      createUrl: () => ({
        origin: 'http://localhost',
        pathname: '/%E0%A4%A',
        search: '',
        hash: '',
      }),
    }),
  ).toBe('/');
  expect(resolveLoginRedirect('/%2f%2fevil.com%ZZ')).toBe('/');
});

test('decodeLoginRedirectPath: stabilizes after multi-pass decode', () => {
  expect(decodeLoginRedirectPath('/auth/tokens')).toBe('/auth/tokens');
  // Leading `/` plus decoded `%2f%2f` yields `///evil`, still protocol-relative-like.
  expect(decodeLoginRedirectPath('/%252f%252fevil')).toBe('///evil');
  expect(isUnsafeLoginRedirectPath(decodeLoginRedirectPath('/%252f%252fevil') || '')).toBe(true);
  expect(decodeLoginRedirectPath('/%E0%A4%A')).toBeNull();
  // Still changing after 3 passes: return the last decoded value (loop fallthrough).
  expect(decodeLoginRedirectPath('/%252525252f')).toBe('/%252f');
});

test('isUnsafeLoginRedirectPath: flags protocol-relative, empty segments, slash, and ..', () => {
  expect(isUnsafeLoginRedirectPath('/ok')).toBe(false);
  expect(isUnsafeLoginRedirectPath('//evil')).toBe(true);
  expect(isUnsafeLoginRedirectPath('/a//b')).toBe(true);
  expect(isUnsafeLoginRedirectPath('/a\\b')).toBe(true);
  expect(isUnsafeLoginRedirectPath('/../x')).toBe(true);
  expect(isUnsafeLoginRedirectPath('relative')).toBe(true);
});

test('resolveLoginRedirect: rejects off-origin URL results', () => {
  expect(
    resolveLoginRedirect('/ok', {
      origin: 'http://localhost',
      createUrl: () => ({
        origin: 'https://evil.example',
        pathname: '/ok',
        search: '',
        hash: '',
      }),
    }),
  ).toBe('/');
});

test('resolveLoginRedirect: fails closed when URL construction throws', () => {
  expect(
    resolveLoginRedirect('/ok', {
      createUrl: () => {
        throw new Error('bad url');
      },
    }),
  ).toBe('/');
});

test('resolveLoginRedirect: honors explicit origin override', () => {
  expect(resolveLoginRedirect('/meta/modules', { origin: 'https://app.example' })).toBe('/meta/modules');
  // Trailing slash / path on the override must not fail closed for same-origin paths.
  expect(resolveLoginRedirect('/meta/modules', { origin: 'https://app.example/' })).toBe('/meta/modules');
  expect(resolveLoginRedirect('/meta/modules', { origin: 'https://app.example/app' })).toBe('/meta/modules');
});

test('normalizeLoginRedirectOrigin: strips path and trailing slash', () => {
  expect(normalizeLoginRedirectOrigin('https://app.example/')).toBe('https://app.example');
  expect(normalizeLoginRedirectOrigin('https://app.example/app')).toBe('https://app.example');
  expect(normalizeLoginRedirectOrigin('not a url')).toBe('not a url');
  expect(
    normalizeLoginRedirectOrigin('https://app.example', () => {
      throw new Error('bad url');
    }),
  ).toBe('https://app.example');
});

test('resolveLoginRedirectOrigin: uses window origin or localhost fallback', () => {
  expect(resolveLoginRedirectOrigin({ windowOrigin: 'https://app.example' })).toBe('https://app.example');
  expect(resolveLoginRedirectOrigin({ windowOrigin: '  ' })).toBe('http://localhost');
  expect(resolveLoginRedirectOrigin({ windowOrigin: null })).toBe('http://localhost');
  expect(resolveLoginRedirectOrigin()).toMatch(/^https?:\/\//);
});

test('validateLoginForm: requires username and password', () => {
  const form: LoginFormFields = { username: '', password: '' };
  const errors = emptyErrors();
  expect(validateLoginForm(form, errors, t)).toBe(false);
  expect(errors.username).toBe('Enter username');
  expect(errors.password).toBe('Enter password');
});

test('validateLoginForm: accepts trimmed non-empty credentials', () => {
  const form: LoginFormFields = { username: '  admin  ', password: 'secret' };
  const errors = emptyErrors();
  expect(validateLoginForm(form, errors, t)).toBe(true);
  expect(errors.username).toBe('');
  expect(errors.password).toBe('');
});

test('formatLoginError: uses ChoysumError message', () => {
  const err = new ChoysumError({ domain: 'auth', code: 'INVALID_CREDENTIALS', message: 'bad creds' });
  expect(formatLoginError(err, 'fallback')).toBe('bad creds');
});

test('formatLoginError: falls back when ChoysumError message is empty', () => {
  const err = new ChoysumError({ domain: 'auth', code: 'INVALID_CREDENTIALS', message: '' });
  expect(formatLoginError(err, 'fallback')).toBe('fallback');
});

test('formatLoginError: falls back for unknown errors', () => {
  expect(formatLoginError(new Error('boom'), 'Login failed. Please try again later.')).toBe(
    'Login failed. Please try again later.',
  );
});

test('runLoginSubmit: skips while loading', async () => {
  let calls = 0;
  const ok = await runLoginSubmit({
    loading: true,
    username: 'a',
    password: 'b',
    rememberMe: true,
    loginFailedMessage: 'Login failed. Please try again later.',
    login: async () => {
      calls += 1;
    },
    setError: () => undefined,
  });
  expect(ok).toBe(false);
  expect(calls).toBe(0);
});

test('runLoginSubmit: skips invalid form', async () => {
  let calls = 0;
  const errors: string[] = [];
  const ok = await runLoginSubmit({
    loading: false,
    username: '',
    password: '',
    rememberMe: true,
    loginFailedMessage: 'Login failed. Please try again later.',
    login: async () => {
      calls += 1;
    },
    setError: m => errors.push(m),
  });
  expect(ok).toBe(false);
  expect(calls).toBe(0);
  // Stale server error is cleared even when field validation fails.
  expect(errors).toEqual(['']);
});

test('runLoginSubmit: returns true on success and trims username', async () => {
  const errors: string[] = [];
  const seen: string[] = [];
  const ok = await runLoginSubmit({
    loading: false,
    username: '  admin  ',
    password: 'secret',
    rememberMe: false,
    loginFailedMessage: 'Login failed. Please try again later.',
    login: async (username, password, rememberMe) => {
      seen.push(username, password, String(rememberMe));
    },
    setError: m => errors.push(m),
  });
  expect(ok).toBe(true);
  expect(errors).toEqual(['']);
  expect(seen).toEqual(['admin', 'secret', 'false']);
});

test('runLoginSubmit: maps failures to setError', async () => {
  const errors: string[] = [];
  const ok = await runLoginSubmit({
    loading: false,
    username: 'admin',
    password: 'secret',
    rememberMe: true,
    loginFailedMessage: 'Login failed. Please try again later.',
    login: async () => {
      throw new ChoysumError({ domain: 'auth', code: 'INVALID_CREDENTIALS', message: 'nope' });
    },
    setError: m => errors.push(m),
  });
  expect(ok).toBe(false);
  expect(errors).toEqual(['', 'nope']);
});

test('runHandledAuthSubmit: redirects after success and skips on failure', async () => {
  let redirected = 0;
  const errors: string[] = [];
  const ok = await runHandledAuthSubmit({
    submit: async () => true,
    fallbackMessage: 'fallback',
    setError: m => errors.push(m),
    onSuccess: async () => {
      redirected += 1;
    },
  });
  expect(ok).toEqual({ handled: true, skipSuccessMessage: true });
  expect(redirected).toBe(1);
  const failed = await runHandledAuthSubmit({
    submit: async () => false,
    fallbackMessage: 'fallback',
    setError: m => errors.push(m),
    onSuccess: () => {
      redirected += 1;
    },
  });
  expect(failed).toEqual({ handled: true, skipSuccessMessage: true });
  expect(redirected).toBe(1);
  expect(errors).toEqual([]);
});

test('runHandledAuthSubmit: awaits a pending onSuccess before settling', async () => {
  let resolveSuccess!: () => void;
  const pending = new Promise<void>(resolve => {
    resolveSuccess = resolve;
  });
  let enteredSuccess = false;
  let settled = false;
  const run = runHandledAuthSubmit({
    submit: async () => true,
    fallbackMessage: 'fallback',
    setError: () => {},
    onSuccess: () => {
      enteredSuccess = true;
      return pending;
    },
  }).then(result => {
    settled = true;
    return result;
  });
  // Allow queued microtasks; must still be waiting on the unresolved onSuccess promise.
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  expect(enteredSuccess).toBe(true);
  expect(settled).toBe(false);
  resolveSuccess();
  const ok = await run;
  expect(settled).toBe(true);
  expect(ok).toEqual({ handled: true, skipSuccessMessage: true });
});

test('runHandledAuthSubmit: maps thrown Error and unknown values', async () => {
  const errors: string[] = [];
  let redirected = 0;
  const fromError = await runHandledAuthSubmit({
    submit: async () => {
      throw new Error('nope');
    },
    fallbackMessage: 'fallback',
    setError: m => errors.push(m),
    onSuccess: () => {
      redirected += 1;
    },
  });
  const fromUnknown = await runHandledAuthSubmit({
    submit: async () => {
      throw 'boom';
    },
    fallbackMessage: 'fallback',
    setError: m => errors.push(m),
    onSuccess: () => {
      redirected += 1;
    },
  });
  expect(fromError).toEqual({ handled: true, skipSuccessMessage: true });
  expect(fromUnknown).toEqual({ handled: true, skipSuccessMessage: true });
  expect(errors).toEqual(['nope', 'fallback']);
  expect(redirected).toBe(0);
});

test('watchClearPageErrorOnCredentialChange: clears only when an error is present', async () => {
  const username = ref('admin');
  const password = ref('secret');
  const error = ref('Login failed');
  let clearCalls = 0;
  const stop = watchClearPageErrorOnCredentialChange(
    () => [username.value, password.value] as const,
    {
      hasError: () => !!error.value,
      clearError: () => {
        error.value = '';
        clearCalls += 1;
      },
    },
  );
  username.value = 'admin2';
  await nextTick();
  expect(error.value).toBe('');
  expect(clearCalls).toBe(1);
  error.value = 'Login failed';
  password.value = 'other';
  await nextTick();
  expect(error.value).toBe('');
  expect(clearCalls).toBe(2);
  username.value = 'admin3';
  await nextTick();
  expect(error.value).toBe('');
  expect(clearCalls).toBe(2);
  stop();
  error.value = 'Login failed';
  username.value = 'admin4';
  await nextTick();
  expect(error.value).toBe('Login failed');
  expect(clearCalls).toBe(2);
});
