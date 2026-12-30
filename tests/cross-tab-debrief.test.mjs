import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { chromium } = require("/usr/local/lib/pnpm/5/.pnpm/playwright-core@1.59.1/node_modules/playwright-core/index.js");
const ROOT = path.resolve(import.meta.dirname, "..");

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      const filePath = path.join(ROOT, reqPath === "/" ? "index.html" : reqPath);
      if (!filePath.startsWith(ROOT) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, url: "http://127.0.0.1:" + server.address().port + "/" }));
  });
}

const KEY = "vic_debrief_entries_v1";
const seed = [
  { id: "a", question: "Question A", flaw: "Flaw A", rewrite: "Rewrite A", createdAt: "2026-12-01", seq: 1 },
  { id: "b", question: "Question B", createdAt: "2026-12-02", seq: 2 }
];

async function withTabs(fn, options = {}) {
  const { server, url } = await startStaticServer();
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu"] });
  try {
    const ctx = await browser.newContext({ viewport: options.mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 } });
    await ctx.addInitScript(({ key, data, suppress }) => {
      if (!sessionStorage.getItem("seeded")) {
        localStorage.setItem(key, JSON.stringify(data));
        sessionStorage.setItem("seeded", "1");
      }
      if (suppress) {
        window.addEventListener("storage", (e) => {
          if (window.__suppressStorage !== false) e.stopImmediatePropagation();
        }, true);
      }
    }, { key: KEY, data: seed, suppress: !!options.suppress });
    const a = await ctx.newPage();
    const b = await ctx.newPage();
    const errs = [];
    for (const page of [a, b]) {
      page.on("pageerror", (e) => errs.push(String(e)));
      await page.goto(url, { waitUntil: "networkidle" });
      await page.click("#tab-debrief");
    }
    await fn(a, b);
    assert.deepEqual(errs, [], "no page errors");
  } finally {
    await browser.close();
    server.close();
  }
}


const stored = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "[]"), KEY);
const ids = async (page) => (await stored(page)).map((e) => e.id);
const action = (page, kind, id) => page.locator('#entry-list .btn-' + kind + '-entry[data-id="' + id + '"]').click();

async function edit(page, id = "a") {
  await action(page, "edit", id);
  await page.fill("#entry-question", "Unsaved edit");
  await page.fill("#entry-flaw", "Unsaved flaw");
  await page.fill("#entry-rewrite", "Unsaved rewrite");
}

async function add(page, question) {
  await page.fill("#entry-question", question);
  await page.click("#btn-save-entry");
}

async function waitCount(page, count) {
  await page.waitForFunction((n) => document.getElementById("kpi-count").textContent === String(n), count);
}

async function setWriteFailure(page, fail) {
  await page.evaluate(({ key, fail }) => {
    window.__failWrite = fail;
    if (!window.__originalSetItem) {
      window.__originalSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (window.__failWrite && k === key) throw new DOMException("quota", "QuotaExceededError");
        return window.__originalSetItem.call(this, k, v);
      };
    }
  }, { key: KEY, fail });
}

for (const mode of ["delete", "clear", "remove", "unsynced", "demo"]) {
  test("saving an edit does not restore a record deleted in another tab (" + mode + ")", async () => {
    await withTabs(async (a, b) => {
      await edit(a);
      if (mode === "delete" || mode === "unsynced") await action(b, "delete", "a");
      if (mode === "clear") await b.click("#btn-clear-entries");
      if (mode === "remove") await b.evaluate((key) => localStorage.removeItem(key), KEY);
      if (mode === "demo") await b.click("#btn-load-debrief-demo");

      if (mode === "delete" || mode === "demo") await waitCount(a, mode === "delete" ? 1 : 2);
      if (mode === "delete") await a.waitForFunction(() => !document.querySelector('.btn-edit-entry[data-id="a"]'));
      if (mode === "demo") await a.waitForFunction(() => !!document.querySelector('.btn-edit-entry[data-id="demo-1"]'));
      if (mode === "clear" || mode === "remove") await waitCount(a, 0);
      if (mode === "unsynced") assert.equal(await a.locator("#kpi-count").textContent(), "2");

      const before = await b.evaluate((key) => localStorage.getItem(key), KEY);
      // Submit twice: a repeated click must not restore the deleted record either.
      for (let i = 0; i < 2; i++) {
        await a.click("#btn-save-entry");
        assert.equal(await b.evaluate((key) => localStorage.getItem(key), KEY), before);
        assert.equal(await a.locator("#entry-question").inputValue(), "Unsaved edit");
        assert.equal(await a.locator("#entry-flaw").inputValue(), "Unsaved flaw");
        assert.equal(await a.locator("#entry-rewrite").inputValue(), "Unsaved rewrite");
      }
      assert.match(await a.locator("#form-heading").textContent(), /已.*删除/);
      assert.equal(await a.locator("#kpi-count").textContent(), String((await stored(b)).length));

      await a.click("#btn-save-deleted-as-new");
      const after = await stored(b);
      assert.equal(after.some((e) => e.id === "a"), false);
      const created = after.find((e) => e.question === "Unsaved edit");
      assert.ok(created);
      assert.equal(created.flaw, "Unsaved flaw");
      assert.equal(after.length, (before ? JSON.parse(before).length : 0) + 1);
      assert.equal(await a.locator("#entry-question").inputValue(), "");
    }, { suppress: mode === "unsynced" });
  });
}

for (const operation of ["add", "edit", "delete"]) {
  test("debrief " + operation + " uses the latest stored records before a storage event arrives", async () => {
    await withTabs(async (a, b) => {
      if (operation === "edit") await edit(a, "b");
      await action(b, "delete", "a");
      await add(b, "Added in B");
      assert.equal(await a.locator("#kpi-count").textContent(), "2");

      if (operation === "add") await add(a, "Added in A");
      if (operation === "edit") await a.click("#btn-save-entry");
      if (operation === "delete") await action(a, "delete", "b");

      const after = await stored(a);
      const questions = after.map((e) => e.question).sort();
      const expected = ["Added in B"];
      if (operation === "add") expected.push("Added in A", "Question B");
      if (operation === "edit") {
        expected.push("Unsaved edit");
        const edited = after.find((e) => e.id === "b");
        assert.equal(edited.createdAt, "2026-12-02");
        assert.equal(edited.seq, 2);
      }
      assert.deepEqual(questions, expected.sort());
      assert.equal(after.map((e) => e.seq).length, new Set(after.map((e) => e.seq)).size);
    }, { suppress: true });
  });
}

test("failed local writes survive later saves and changes from another tab", async () => {
  await withTabs(async (a, b) => {
    await setWriteFailure(a, true);
    await add(a, "Memory only");
    assert.match(await a.locator("#toast").textContent(), /写入失败/);

    await action(b, "delete", "a");
    await a.waitForFunction(() => !document.querySelector('.btn-edit-entry[data-id="a"]'));
    await add(b, "Added in B");
    await a.waitForFunction(() => document.getElementById("entry-list").textContent.includes("Added in B"));
    assert.match(await a.locator("#entry-list").textContent(), /Memory only/);

    await setWriteFailure(a, false);
    await add(a, "Persisted later");
    assert.deepEqual((await stored(a)).map((e) => e.question).sort(),
      ["Added in B", "Memory only", "Persisted later", "Question B"]);
  });
});

test("normal edits keep their identity and memory-only records remain editable", async () => {
  await withTabs(async (a, b) => {
    await edit(a);
    await a.click("#btn-save-entry");
    const updated = (await stored(a)).find((e) => e.id === "a");
    assert.equal(updated.question, "Unsaved edit");
    assert.equal(updated.createdAt, "2026-12-01");
    assert.equal(updated.seq, 1);
    assert.equal((await stored(a)).length, 2);

    await setWriteFailure(a, true);
    await add(a, "Memory only");
    await add(a, "Another unsaved record");
    const localId = await a.locator("#entry-list article").filter({ hasText: "Memory only" }).first().getAttribute("data-id");
    await action(a, "edit", localId);
    await a.fill("#entry-question", "Memory edited");
    await setWriteFailure(a, false);
    await a.click("#btn-save-entry");
    const final = await stored(a);
    assert.equal(final.find((e) => e.id === localId).question, "Memory edited");
    assert.ok(final.some((e) => e.question === "Another unsaved record"));
    assert.equal(final.length, 4);
  });
});

test("canceling an edit of a deleted record clears the conflict on mobile", async () => {
  await withTabs(async (a, b) => {
    await edit(a);
    await b.evaluate(() => localStorage.clear());
    await waitCount(a, 0);
    await a.locator("#btn-save-deleted-as-new").waitFor({ state: "visible", timeout: 3000 });
    assert.equal(await a.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
    await a.click("#btn-cancel-edit");
    assert.equal(await a.locator("#entry-question").inputValue(), "");
    assert.equal(await a.locator("#btn-save-deleted-as-new").isVisible(), false);
    await add(a, "Fresh question");
    assert.deepEqual((await stored(a)).map((e) => e.question), ["Fresh question"]);
  }, { mobile: true });
});
