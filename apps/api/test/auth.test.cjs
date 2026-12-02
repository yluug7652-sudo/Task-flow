const { test } = require("node:test");
const assert = require("node:assert/strict");
const { hash, verify } = require("argon2");
const { passwordOptions } = require("../dist/modules/auth/auth.service");
const {
  secret,
  digest,
  equal,
  csrfValue,
  csrfCheck,
  cookieOptions,
  names,
} = require("../dist/modules/auth/auth.security");
test("Argon2id parameters and verification preserve long passwords", async () => {
  const password = "correct horse battery staple — ".repeat(3);
  const encoded = await hash(password, passwordOptions);
  assert.match(encoded, /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/);
  assert.equal(await verify(encoded, password), true);
  assert.equal(await verify(encoded, password + "x"), false);
});
test("opaque 256-bit secrets are unique and stored by SHA256 only", () => {
  const a = secret(),
    b = secret();
  assert.equal(a.length, 43);
  assert.notEqual(a, b);
  assert.equal(digest(a).length, 64);
  assert.notEqual(a, digest(a));
  assert.equal(equal(a, a), true);
  assert.equal(equal(a, b), false);
  assert.equal(equal(a, "short"), false);
});
test("CSRF is bound to session and strict origin", () => {
  const seed = secret(),
    session = secret(),
    origin = "https://app.example.test";
  const req = {
    headers: {
      cookie: `taskflow_csrf=${seed}; taskflow_session=${session}`,
      origin,
      "x-csrf-token": csrfValue(seed, session),
    },
  };
  assert.doesNotThrow(() => csrfCheck(req, false, origin));
  assert.throws(() =>
    csrfCheck(
      { ...req, headers: { ...req.headers, origin: "https://evil.test" } },
      false,
      origin,
    ),
  );
  assert.throws(() =>
    csrfCheck(
      {
        ...req,
        headers: { ...req.headers, "x-csrf-token": csrfValue(seed, secret()) },
      },
      false,
      origin,
    ),
  );
  assert.throws(() => csrfCheck({ headers: {} }, false, origin));
});
test("production host cookies are secure HttpOnly SameSite Lax with no Domain", () => {
  assert.equal(names(true).session, "__Host-taskflow_session");
  assert.deepEqual(cookieOptions(true), {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
  });
  assert.equal("domain" in cookieOptions(true), false);
});

test("auth limiter fails closed when Redis is not connected", async () => {
  const { AuthLimiter } = require("../dist/modules/auth/auth.limiter");
  const limiter = new AuthLimiter({
    getOrThrow: () => "redis://127.0.0.1:6379",
  });
  await assert.rejects(
    limiter.hit("unit", "key", 1, 60),
    (e) => e.getStatus() === 503,
  );
});
