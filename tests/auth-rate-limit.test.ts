import assert from "node:assert/strict";
import test from "node:test";
import { clearLoginFailures, loginRetryAfter, recordLoginFailure } from "../lib/login-rate-limit";

function request(ip: string): Request {
  return new Request("https://example.test/api/auth/login", { headers: { "x-real-ip": ip } });
}

test("login failures block both the source and username, and usernames unlock after a successful login", () => {
  const source = request("198.51.100.27"), otherSource = request("198.51.100.28");
  const username = `security-test-${Date.now()}`;
  const now = Date.now();

  for (let attempt = 0; attempt < 9; attempt += 1) {
    assert.equal(recordLoginFailure(source, username, now + attempt), 0);
  }
  assert.ok(recordLoginFailure(source, username, now + 9) > 0);
  assert.ok(loginRetryAfter(source, username, now + 10) > 0);
  assert.ok(loginRetryAfter(otherSource, username, now + 10) > 0);
  assert.equal(loginRetryAfter(otherSource, `${username}-other`, now + 10), 0);

  clearLoginFailures(source, username);
  assert.ok(loginRetryAfter(source, `${username}-other`, now + 11) > 0);
  assert.equal(loginRetryAfter(otherSource, username, now + 11), 0);
});

test("a successful login resets the username window but does not erase source throttling", () => {
  const source = request("198.51.100.29");
  const username = `security-reset-${Date.now()}`;
  const now = Date.now();

  for (let attempt = 0; attempt < 5; attempt += 1) recordLoginFailure(source, username, now + attempt);
  clearLoginFailures(source, username);
  for (let attempt = 5; attempt < 10; attempt += 1) recordLoginFailure(source, username, now + attempt);

  assert.ok(loginRetryAfter(source, username, now + 11) > 0);
});
