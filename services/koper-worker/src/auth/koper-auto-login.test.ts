import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "playwright-core";

process.env.WORKER_API_KEY = "test-key-not-a-secret".repeat(2);
process.env.BOSSA_COMPANY_ID = "11111111-1111-4111-8111-111111111111";
process.env.KOPER_LOGIN_URL = "https://example.invalid/login";
process.env.KOPER_USERNAME = "test-user";
process.env.KOPER_PASSWORD = "test-password";
const { performKoperLogin } = await import("./koper-auto-login.js");

function loginPage(rejectLogin = false) {
  let visible = true;
  let submitted = false;
  let release!: () => void;
  const response = new Promise<void>((resolve) => { release = resolve; });
  const unavailable = {
    first() { return this; },
    async waitFor() { throw new Error("not visible"); },
  };
  const identifier = {
    first() { return this; },
    async waitFor() {},
    async fill() {},
  };
  const password = {
    first() { return this; },
    async fill() {},
    async waitFor(options: { state: string }) {
      if (options.state === "hidden") {
        await response;
        if (rejectLogin) throw new Error("timeout");
        visible = false;
      } else if (!visible) throw new Error("not visible");
    },
  };
  const submit = {
    first() { return this; },
    async waitFor() {},
    async click() { submitted = true; },
  };
  const page = {
    async goto() {},
    getByLabel(label: RegExp) { return label.test("senha") ? password : identifier; },
    getByPlaceholder(label: RegExp) { return label.test("senha") ? password : identifier; },
    locator(selector: string) {
      if (selector.includes("password") || selector.includes("senha")) return password;
      if (selector.includes("input")) return identifier;
      return unavailable;
    },
    getByRole(role: string) { return role === "button" ? submit : unavailable; },
    async waitForLoadState() {}, // Already loaded before async login responds.
    async waitForTimeout() {},
    url() { return "https://example.invalid/login"; },
    async title() { return "Test application"; },
  } as unknown as Page;
  return { page, release, submitted: () => submitted };
}

test("waits for asynchronous login despite an already loaded document", async () => {
  const fake = loginPage();
  let finished = false;
  const result = performKoperLogin(fake.page).then((value) => { finished = true; return value; });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(fake.submitted(), true);
  assert.equal(finished, false);
  fake.release();
  assert.equal((await result).authenticated, true);
});

test("keeps failed login unauthenticated after the password wait times out", async () => {
  const fake = loginPage(true);
  const result = performKoperLogin(fake.page);
  fake.release();
  assert.equal((await result).authenticated, false);
});
