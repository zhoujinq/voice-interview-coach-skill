import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test, before, after } from "node:test";

const require = createRequire(import.meta.url);
const { chromium } = require("/usr/local/lib/pnpm/5/.pnpm/playwright-core@1.59.1/node_modules/playwright-core/index.js");
const ROOT = path.resolve(import.meta.dirname, "..");

const ENTRIES = "vic_debrief_entries_v1";
const DRAFT = "vic_drill_draft_v2";
const HISTORY = "vic_drill_history_v2";
const CORRUPT = {
  [ENTRIES]: '[{"id":"keep-me","question":"原始复盘不该丢" ',
  [DRAFT]: '{"question":"草稿原文","transcript":"转写原文" ',
  [HISTORY]: '{"oops"'
};
const kinds = [
  { key: ENTRIES, op: "add", valid: JSON.stringify([{ id: "a", question: "Question A" }, null, 3]) },
  { key: DRAFT, op: "draft", valid: JSON.stringify({ durationSec: 30, question: "Question A", transcript: 7 }) },
  { key: HISTORY, op: "history", valid: JSON.stringify([{ id: "d", question: "Question A", transcript: "hello" }, null, "x"]) }
];

let browser, server, url;

before(async () => {
  server = http.createServer((req, res) => {
    const reqPath = (req.url || "/").split("?")[0];
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(reqPath === "/__seed" ? "<!doctype html><title>seed</title>" : fs.readFileSync(path.join(ROOT, "index.html")));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = "http://127.0.0.1:" + server.address().port + "/";
  browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu"] });
});
after(async () => {
  if (browser) await browser.close();
  if (server) server.close();
});

async function withPage(data, fn, options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  try {
    const seed = await ctx.newPage();
    await seed.goto(url + "__seed");
    await seed.evaluate((initial) => {
      for (const [k, v] of Object.entries(initial)) localStorage.setItem(k, v);
    }, data);
    await seed.close();
    await ctx.addInitScript((suppress) => {
      if (suppress) window.addEventListener("storage", (e) => {
        if (e.key !== "__barrier") e.stopImmediatePropagation();
      }, true);
      window.__writes = [];
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        const fault = window.__fault;
        if (this === window.localStorage && fault) {
          const backup = String(k).startsWith(fault.key + ".unreadable.");
          if (backup && fault.mode === "backup-write") throw new DOMException("quota", "QuotaExceededError");
          if (backup && fault.mode === "backup-ignore") return;
        }
        set.call(this, k, v);
        const activeFault = window.__fault;
        window.__fault = null;
        window.__writes.push({ key: String(k), value: String(v), storage: Object.fromEntries(Object.keys(localStorage).map((name) => [name, localStorage.getItem(name)])) });
        window.__fault = activeFault;
        if (fault && fault.mode === "backup-mismatch" && String(k).startsWith(fault.key + ".unreadable.")) {
          set.call(this, k, "different backup");
        }
      };
      const get = Storage.prototype.getItem;
      Storage.prototype.getItem = function (k) {
        const fault = window.__fault;
        if (this === window.localStorage && fault) {
          if (fault.mode === "read" && k === fault.key) throw new DOMException("denied", "SecurityError");
          if (fault.mode === "after-backup" && k === fault.key && window.__writes.some((w) => w.key.startsWith(fault.key + ".unreadable."))) {
            throw new DOMException("denied", "SecurityError");
          }
          if (String(k).startsWith(fault.key + ".unreadable.")) {
            if (fault.mode === "backup-read" && window.__writes.some((w) => w.key.startsWith(fault.key + ".unreadable."))) {
              throw new DOMException("denied", "SecurityError");
            }
            if (fault.mode === "backup-list") throw new DOMException("denied", "SecurityError");
          }
        }
        return get.call(this, k);
      };
    }, !!options.suppress);
    const errs = [];
    const open = async () => {
      const page = await ctx.newPage();
      page.on("pageerror", (e) => errs.push(String(e)));
      await page.goto(url, { waitUntil: "load" });
      return page;
    };
    const page = await open();
    await fn(page, open);
    assert.deepEqual(errs, [], "no page errors");
  } finally {
    await ctx.close();
  }
}

async function act(page, op) {
  await page.evaluate((operation) => {
    const el = (id) => document.getElementById(id);
    el("toast").textContent = "";
    const input = (id, value) => {
      el(id).value = value;
      el(id).dispatchEvent(new Event("input", { bubbles: true }));
    };
    if (operation === "add") {
      el("entry-question").value = "新的复盘";
      el("debrief-form").requestSubmit();
    } else if (operation === "demo") el("btn-load-debrief-demo").click();
    else if (operation === "clear") el("btn-clear-entries").click();
    else if (operation === "delete") {
      const b = document.querySelector("#entry-list .btn-delete-entry");
      if (!b) throw new Error("no delete button");
      b.click();
    } else if (operation === "draft") input("drill-question", "新题目" + Math.random().toString(36).slice(2, 5));
    else if (operation === "draft-demo") el("btn-load-drill-demo").click();
    else if (operation === "draft-clear") el("btn-clear-drill").click();
    else if (operation === "draft-analyze") el("btn-analyze-drill").click();
    else if (operation === "draft-preset") document.querySelector('.timer-preset[data-seconds="60"]').click();
    else if (operation === "history") {
      el("drill-transcript").value = "Um, this is a practice answer.";
      el("btn-save-drill").click();
    } else throw new Error("unknown operation " + operation);
  }, op);
}

// Read through a separate page so injected faults do not affect assertions.
async function dump(page) {
  return page.evaluate(() => {
    const data = {};
    const saved = window.__fault;
    window.__fault = null;
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      data[k] = localStorage.getItem(k);
    }
    window.__fault = saved;
    return data;
  });
}

const backups = (data, key) => Object.entries(data).filter(([k]) => k.startsWith(key + ".unreadable."));
const allBackups = (data) => Object.entries(data).filter(([k]) => k.includes(".unreadable."));
const setFault = (page, fault) => page.evaluate((f) => { window.__fault = f; }, fault);
const toast = (page) => page.locator("#toast").textContent();

async function assertBlocked(page, key, original) {
  const data = await dump(page);
  assert.equal(data[key], original, "original storage must remain unchanged");
  const message = await page.evaluate(() => {
    const panel = document.getElementById("unreadable-storage");
    return document.getElementById("toast").textContent + "\n" + (panel && !panel.hidden ? panel.textContent : "");
  });
  const t = await toast(page);
  assert.match(message, /未覆盖|没有覆盖/);
  assert.match(message, /原文仍在|原文.*保留/);
  assert.doesNotMatch(t, /^已(保存|更新|删除|载入|清空)|口癖分析完成/);
}

for (const op of ["add", "demo", "clear", "delete", "draft", "history"]) {
  test("corrupt data is backed up verbatim before " + op, async () => {
    const key = op === "draft" ? DRAFT : op === "history" ? HISTORY : ENTRIES;
    const original = op === "delete" ? CORRUPT[ENTRIES] : " \r\n" + CORRUPT[key] + "\t🙂 ";
    const initial = op === "delete" ? { [ENTRIES]: JSON.stringify([{ id: "a", question: "Question A" }]) } : { [key]: original };
    await withPage(initial, async (page, open) => {
      if (op === "delete") {
        const other = await open();
        await other.evaluate(({ key, original }) => localStorage.setItem(key, original), { key, original });
        assert.equal(await page.locator("#entry-list .btn-delete-entry").count(), 1);
      } else {
        assert.equal((await dump(page))[key], original, "loading keeps the original");
        assert.deepEqual(allBackups(await dump(page)), []);
        if (key === ENTRIES) assert.equal(await page.locator("#kpi-count").textContent(), "0");
      }
      await page.evaluate(() => { window.__writes = []; });
      await act(page, op);
      const data = await dump(page);
      assert.deepEqual(backups(data, key).map(([, v]) => v), [original]);
      assert.notEqual(data[key], original);
      JSON.parse(data[key]);
      const writes = await page.evaluate(() => window.__writes);
      const overwrite = writes.findIndex((w) => w.key === key);
      const backup = writes.findIndex((w) => w.key.startsWith(key + ".unreadable."));
      assert.ok(backup >= 0 && overwrite > backup, "backup is written before overwrite");
      assert.ok(Object.values(writes[overwrite].storage).includes(original));
      await act(page, op === "delete" ? "clear" : op);
      assert.deepEqual(backups(await dump(page), key).map(([, v]) => v), [original], "later saves keep the backup");
    }, { suppress: op === "delete" });
  });
}

for (const kind of kinds) {
  test(kind.key + ": valid JSON with the wrong structure is backed up", async () => {
    const wrong = kind.key === DRAFT
      ? ["null", "[]", "42", '"text"', "false", "   "]
      : ["null", "{}", '{"oops":1}', "42", '"text"', "false", "   "];
    await withPage({}, async (page, open) => {
      for (const raw of wrong) {
        await page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: kind.key, raw });
        const p = await open();
        await act(p, kind.op);
        const data = await dump(p);
        assert.ok(backups(data, kind.key).some(([, v]) => v === raw), "missing backup for " + JSON.stringify(raw));
        await p.close();
      }
      assert.equal(backups(await dump(page), kind.key).length, wrong.length);
    });
  });

  test(kind.key + ": missing, empty and readable data do not create backups", async () => {
    for (const mode of ["missing", "empty", "valid"]) {
      const initial = mode === "missing" ? {} : { [kind.key]: mode === "empty" ? "" : kind.valid };
      await withPage(initial, async (page) => {
        await act(page, kind.op);
        const data = await dump(page);
        assert.deepEqual(allBackups(data), []);
        const parsed = JSON.parse(data[kind.key]);
        if (mode === "valid" && kind.key === ENTRIES) {
          assert.deepEqual(parsed.map((e) => e.question).sort(), ["Question A", "新的复盘"].sort());
        }
        if (mode === "valid" && kind.key === HISTORY) {
          assert.equal(parsed.length, 2);
          assert.equal(parsed[1].question, "Question A");
        }
        if (mode === "valid" && kind.key === DRAFT) assert.equal(parsed.transcript, "");
        assert.doesNotMatch(await toast(page), /未覆盖|没有覆盖/);
      });
    }
  });

  for (const mode of ["backup-write", "backup-ignore", "backup-mismatch", "backup-read", "backup-list", "read"]) {
    test(kind.key + ": " + mode + " stops overwriting and can be retried", async () => {
      const original = CORRUPT[kind.key];
      await withPage({ [kind.key]: original }, async (page) => {
        await setFault(page, { key: kind.key, mode });
        await act(page, kind.op);
        await assertBlocked(page, kind.key, original);
        await setFault(page, null);
        await act(page, kind.op);
        const data = await dump(page);
        assert.ok(backups(data, kind.key).some(([, v]) => v === original));
        assert.notEqual(data[kind.key], original);
      });
    });
  }
}

for (const [key, op] of [
  [ENTRIES, "demo"], [ENTRIES, "clear"], [ENTRIES, "delete"],
  [DRAFT, "draft-demo"], [DRAFT, "draft-clear"], [DRAFT, "draft-analyze"], [DRAFT, "draft-preset"]
]) {
  test(op + " reports a blocked save without claiming success", async () => {
    await withPage({ [ENTRIES]: JSON.stringify([{ id: "a", question: "Question A" }]) }, async (page, open) => {
      const other = await open();
      await other.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key, raw: CORRUPT[key] });
      await page.waitForTimeout(100);
      await setFault(page, { key, mode: "backup-write" });
      await act(page, op);
      await assertBlocked(page, key, CORRUPT[key]);
    }, { suppress: true });
  });
}

for (const kind of kinds) {
  for (const suppress of [false, true]) {
    test(kind.key + ": corruption from another tab is backed up (suppressed events: " + suppress + ")", async () => {
      await withPage({ [kind.key]: kind.valid }, async (page, open) => {
        const other = await open();
        await other.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: kind.key, raw: CORRUPT[kind.key] });
        await other.evaluate(() => localStorage.setItem("__barrier", "1"));
        await page.waitForTimeout(150);
        await setFault(page, { key: kind.key, mode: "backup-write" });
        await act(page, kind.op);
        await assertBlocked(page, kind.key, CORRUPT[kind.key]);
        await setFault(page, null);
        await act(page, kind.op);
        const data = await dump(page);
        assert.deepEqual(backups(data, kind.key).map(([, v]) => v), [CORRUPT[kind.key]]);
        assert.notEqual(data[kind.key], CORRUPT[kind.key]);
      }, { suppress });
    });
  }
}

for (const kind of kinds) {
  test(kind.key + ": readable data is not overwritten when reading fails before saving", async () => {
    await withPage({ [kind.key]: kind.valid }, async (page) => {
      await setFault(page, { key: kind.key, mode: "read" });
      await act(page, kind.op);
      await assertBlocked(page, kind.key, kind.valid);
      assert.deepEqual(allBackups(await dump(page)), []);
    });
  });

  test(kind.key + ": failing to reread after backup stops overwriting", async () => {
    await withPage({ [kind.key]: CORRUPT[kind.key] }, async (page) => {
      await setFault(page, { key: kind.key, mode: "after-backup" });
      await act(page, kind.op);
      await assertBlocked(page, kind.key, CORRUPT[kind.key]);
    });
  });
}

async function downloadAll(page) {
  const buttons = page.locator("#unreadable-storage .btn-download-unreadable");
  const result = {};
  const count = await buttons.count();
  for (let i = 0; i < count; i++) {
    const button = buttons.nth(i);
    assert.equal(await button.isVisible(), true);
    const key = await button.getAttribute("data-storage-key");
    const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
    const file = await download.path();
    result[key] = fs.readFileSync(file, "utf8");
  }
  return result;
}

test("corrupted originals and separate backups remain downloadable after reload", async () => {
  const originals = { ...CORRUPT };
  originals[ENTRIES] = "\uFEFF \r\n<img src=x onerror=alert(1)> 原始内容 🙂\t";
  await withPage(originals, async (page, open) => {
    assert.deepEqual(Object.values(await downloadAll(page)).sort(), Object.values(originals).sort());
    assert.equal(await page.locator("#unreadable-storage img").count(), 0);

    for (const kind of kinds) await act(page, kind.op);
    const first = await dump(page);
    assert.equal(allBackups(first).length, 3);

    const second = "{second corrupt value";
    await page.evaluate(({ key, second }) => localStorage.setItem(key, second), { key: HISTORY, second });
    await act(page, "history");

    await page.reload({ waitUntil: "load" });
    const downloads = await downloadAll(page);
    assert.deepEqual(downloads, Object.fromEntries(allBackups(await dump(page))));
    assert.deepEqual(Object.values(downloads).sort(), [...Object.values(originals), second].sort());

    const other = await open();
    const third = "{third corrupt value";
    await page.evaluate(({ key, third }) => localStorage.setItem(key, third), { key: DRAFT, third });
    await act(page, "draft");
    await other.waitForFunction(() => document.querySelectorAll("#unreadable-storage .btn-download-unreadable").length === 5);

    await act(page, "clear");
    await act(page, "demo");
    await page.reload({ waitUntil: "load" });
    assert.equal(allBackups(await dump(page)).length, 5, "backups are never removed automatically");
  });
});

test("a failed overwrite reuses the existing backup without replacing other backups", async () => {
  await withPage({
    [ENTRIES]: CORRUPT[ENTRIES],
    [ENTRIES + ".unreadable.1"]: "",
    [ENTRIES + ".unreadable.2"]: "earlier backup"
  }, async (page) => {
    await page.evaluate((key) => {
      const original = Storage.prototype.setItem;
      window.__restoreSet = () => { Storage.prototype.setItem = original; };
      Storage.prototype.setItem = function (k, v) {
        if (k === key) throw new DOMException("quota", "QuotaExceededError");
        return original.call(this, k, v);
      };
    }, ENTRIES);
    await act(page, "clear");
    assert.equal((await dump(page))[ENTRIES], CORRUPT[ENTRIES]);
    assert.doesNotMatch(await toast(page), /^已清空/);
    await page.evaluate(() => window.__restoreSet());
    await act(page, "clear");
    assert.deepEqual(Object.fromEntries(backups(await dump(page), ENTRIES)), {
      [ENTRIES + ".unreadable.1"]: "",
      [ENTRIES + ".unreadable.2"]: "earlier backup",
      [ENTRIES + ".unreadable.3"]: CORRUPT[ENTRIES]
    });
  });
});
