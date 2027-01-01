import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test, before, after } from "node:test";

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

const KEY = "vic_drill_draft_v2";
const initial = { durationSec: 30, question: "Initial question", transcript: "Initial transcript" };
let browser, server, url, barrierSeq = 0;

before(async () => {
  ({ server, url } = await startStaticServer());
  browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu"] });
});
after(async () => {
  if (browser) await browser.close();
  if (server) server.close();
});

async function withTabs(fn, options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await ctx.addInitScript(({ key, data, suppress }) => {
      if (!sessionStorage.getItem("seeded")) {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(data));
        sessionStorage.setItem("seeded", "1");
      }
      if (suppress) {
        window.addEventListener("storage", (e) => {
          if (window.__suppressStorage !== false && e.key !== "__test_barrier") e.stopImmediatePropagation();
        }, true);
      }
      class FakeRecognition {
        start() { window.__recognition = this; }
        stop() {}
      }
      window.SpeechRecognition = FakeRecognition;
    }, { key: KEY, data: initial, suppress: !!options.suppress });
    const a = await ctx.newPage();
    const b = await ctx.newPage();
    const errs = [];
    for (const page of [a, b]) {
      page.on("pageerror", (e) => errs.push(String(e)));
      await page.goto(url, { waitUntil: "networkidle" });
      await page.click("#tab-drill");
      await page.evaluate(() => {
        window.addEventListener("storage", (e) => {
          if (e.key === "__test_barrier") window.__barrier = e.newValue;
        });
      });
    }
    await fn(a, b);
    assert.deepEqual(errs, [], "no page errors");
  } finally {
    await ctx.close();
  }
}

async function flush(from, to) {
  const value = String(++barrierSeq);
  await from.evaluate((v) => localStorage.setItem("__test_barrier", v), value);
  await to.waitForFunction((v) => window.__barrier === v, value, { timeout: 3000 });
}

const snapshot = (page) => page.evaluate((key) => {
  const el = (id) => document.getElementById(id);
  return {
    question: el("drill-question").value,
    transcript: el("drill-transcript").value,
    raw: localStorage.getItem(key),
    analysis: {
      units: el("drill-total-units").textContent,
      seconds: el("drill-est-seconds").textContent,
      fillerRatio: el("drill-filler-ratio").textContent,
      conciseRate: el("drill-concise-rate").textContent,
      highlight: el("drill-highlight").innerHTML,
      tags: el("drill-filler-tags").innerHTML,
      suggestions: el("drill-suggestions").innerHTML
    }
  };
}, KEY);

const pair = (s) => ({ question: s.question, transcript: s.transcript });
const storedPair = (s) => pair(JSON.parse(s.raw));

async function assertDraft(page, expected) {
  const s = await snapshot(page);
  assert.deepEqual(pair(s), pair(expected));
  return s;
}

async function assertAnalysis(page, transcript) {
  const expected = await page.evaluate((text) => {
    const core = window.InterviewCoachCore;
    const a = core.analyzeSpeech(text);
    return { units: String(a.totalUnits), highlight: core.renderFillerHighlightHtml(a) };
  }, transcript);
  const s = await snapshot(page);
  assert.equal(s.analysis.units, expected.units);
  assert.equal(s.analysis.highlight, expected.highlight);
}

async function setLocal(page, field, value) {
  await page.evaluate(({ field, value }) => {
    document.getElementById("drill-" + field).value = value;
  }, { field, value });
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

test("clean tabs sync drill questions, transcripts and analysis in both directions", async () => {
  await withTabs(async (a, b) => {
    const expected = { ...initial };
    await a.fill("#drill-question", "Question from A");
    expected.question = "Question from A";
    await flush(a, b);
    await assertDraft(b, expected);

    await a.fill("#drill-transcript", "Um, this is the new transcript from A.");
    expected.transcript = "Um, this is the new transcript from A.";
    await flush(a, b);
    const synced = await assertDraft(b, expected);
    await assertAnalysis(b, expected.transcript);

    await b.fill("#drill-transcript", expected.transcript + " Edited by B.");
    expected.transcript += " Edited by B.";
    await flush(b, a);
    await assertDraft(a, expected);
    await assertAnalysis(a, expected.transcript);
    assert.deepEqual(storedPair(await snapshot(a)), pair(expected));
    assert.deepEqual(storedPair(synced), { question: "Question from A", transcript: "Um, this is the new transcript from A." });

    await a.click("#btn-load-drill-demo");
    await flush(a, b);
    const demo = await snapshot(a);
    const bDemo = await assertDraft(b, demo);
    await assertAnalysis(b, demo.transcript);
    assert.deepEqual(bDemo.analysis, demo.analysis);

    await b.click("#btn-clear-drill");
    await flush(b, a);
    await assertDraft(a, { question: "", transcript: "" });
    await assertAnalysis(a, "");
  });
});

for (const field of ["question", "transcript"]) {
  test("remote drill updates preserve unsynced local edits to " + field, async () => {
    await withTabs(async (a, b) => {
      const before = await snapshot(b);
      await setLocal(b, field, "Local edit in B");
      const local = await snapshot(b);

      await a.fill("#drill-question", "Question from A");
      await a.fill("#drill-transcript", "Um, transcript from A.");
      await flush(a, b);

      const after = await assertDraft(b, local);
      assert.deepEqual(after.analysis, before.analysis);
      assert.deepEqual(storedPair(after), { question: "Question from A", transcript: "Um, transcript from A." });

      await setLocal(b, field, initial[field]);
      await a.fill("#drill-question", "Another question from A");
      await flush(a, b);
      await assertDraft(b, { question: "Another question from A", transcript: "Um, transcript from A." });
      await assertAnalysis(b, "Um, transcript from A.");
    });
  });
}

test("drill edits that failed to save are not overwritten by another tab", async () => {
  await withTabs(async (a, b) => {
    await setWriteFailure(b, true);
    await b.fill("#drill-transcript", "Unsaved transcript in B");
    await a.fill("#drill-transcript", "Saved transcript from A");
    await flush(a, b);
    await assertDraft(b, { question: initial.question, transcript: "Unsaved transcript in B" });
    assert.equal(storedPair(await snapshot(a)).transcript, "Saved transcript from A");

    await setWriteFailure(b, false);
    await b.click("#btn-analyze-drill");
    await flush(b, a);
    await assertDraft(a, { question: initial.question, transcript: "Unsaved transcript in B" });
  });
});

test("saving before a storage event arrives adopts the newer stored drill draft", async () => {
  await withTabs(async (a, b) => {
    await a.fill("#drill-question", "Question from A");
    await a.fill("#drill-transcript", "Um, transcript from A.");
    await flush(a, b);
    await assertDraft(b, initial);
    const before = await snapshot(a);

    await b.evaluate((key) => {
      window.__draftWrites = 0;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k, v) {
        if (k === key) window.__draftWrites++;
        return original.call(this, k, v);
      };
    }, KEY);
    await b.click("#btn-analyze-drill");

    const after = await assertDraft(b, before);
    assert.equal(after.raw, before.raw);
    assert.equal(await b.evaluate(() => window.__draftWrites), 0);
    await assertAnalysis(b, before.transcript);
    assert.match(await b.locator("#toast").textContent(), /检测到 1 处口癖/);

    await b.click("#btn-analyze-drill");
    assert.deepEqual(storedPair(await snapshot(b)), pair(before));
  }, { suppress: true });
});

for (const field of ["question", "transcript"]) {
  test("editing " + field + " before a storage event arrives preserves the other field", async () => {
    await withTabs(async (a, b) => {
      const other = field === "question" ? "transcript" : "question";
      await a.fill("#drill-" + other, "Updated by A");
      await b.fill("#drill-" + field, "Updated by B");

      const expected = { [field]: "Updated by B", [other]: "Updated by A" };
      const s = await assertDraft(b, expected);
      assert.deepEqual(storedPair(s), pair(expected));
      await assertAnalysis(b, field === "transcript" ? initial.transcript : "Updated by A");
    }, { suppress: true });
  });
}

test("speech recognition appends to the latest stored transcript", async () => {
  await withTabs(async (a, b) => {
    await b.click("#btn-speech-toggle");
    await a.fill("#drill-question", "Question from A");
    await a.fill("#drill-transcript", "Transcript from A");
    await b.evaluate(() => {
      window.__recognition.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: "spoken words" }], { isFinal: true })] });
    });
    const expected = { question: "Question from A", transcript: "Transcript from A spoken words" };
    const s = await assertDraft(b, expected);
    assert.deepEqual(storedPair(s), expected);
  }, { suppress: true });
});

test("changing the timer preset keeps a newer drill draft from another tab", async () => {
  await withTabs(async (a, b) => {
    await a.fill("#drill-question", "Question from A");
    await b.click('.timer-preset[data-seconds="60"]');
    const expected = { question: "Question from A", transcript: initial.transcript };
    const s = await assertDraft(b, expected);
    assert.deepEqual(JSON.parse(s.raw), { durationSec: 60, ...expected });
  }, { suppress: true });
});

test("removed drill drafts and cleared storage sync to empty drafts", async () => {
  await withTabs(async (a, b) => {
    await a.evaluate((key) => localStorage.removeItem(key), KEY);
    await flush(a, b);
    await assertDraft(b, { question: "", transcript: "" });
    await assertAnalysis(b, "");

    await b.fill("#drill-question", "New question");
    await flush(b, a);
    await assertDraft(a, { question: "New question", transcript: "" });

    await a.evaluate(() => localStorage.clear());
    await flush(a, b);
    await assertDraft(b, { question: "", transcript: "" });
  });
});

test("malformed and non-object drill drafts do not break or clear open tabs", async () => {
  await withTabs(async (a, b) => {
    const before = await snapshot(b);
    const invalid = ["{broken", "null", "[]", '["text"]', '"text"', "42", "true", ""];
    for (const raw of invalid) {
      await a.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: KEY, raw });
      await flush(a, b);
      const s = await assertDraft(b, initial);
      assert.deepEqual(s.analysis, before.analysis);
    }

    await b.evaluate((key) => {
      // A sessionStorage event must not replace the drill draft.
      window.dispatchEvent(new StorageEvent("storage", { key, storageArea: sessionStorage }));
    }, KEY);
    await assertDraft(b, initial);

    await a.evaluate((key) => localStorage.setItem(key, JSON.stringify({ durationSec: 30, question: { bad: true }, transcript: 12 })), KEY);
    await flush(a, b);
    await assertDraft(b, { question: "", transcript: "" });

    await a.fill("#drill-question", "Recovered question");
    await flush(a, b);
    await assertDraft(b, { question: "Recovered question", transcript: "" });

    const c = await a.context().newPage();
    const errors = [];
    c.on("pageerror", (e) => errors.push(String(e)));
    await a.evaluate((key) => localStorage.setItem(key, "[1,2]"), KEY);
    await c.goto(url, { waitUntil: "networkidle" });
    await c.click("#tab-drill");
    await assertDraft(c, { question: "", transcript: "" });
    assert.deepEqual(errors, []);
  });
});

test("saving after another tab writes a malformed drill draft keeps the current content", async () => {
  await withTabs(async (a, b) => {
    for (const raw of ["{broken", "null", "[]", '"text"']) {
      await a.evaluate(({ key, raw }) => localStorage.setItem(key, raw), { key: KEY, raw });
      await b.click("#btn-analyze-drill");
      const s = await assertDraft(b, initial);
      assert.deepEqual(storedPair(s), pair(initial));
    }
  }, { suppress: true });
});

test("drill draft sync leaves history and prompt configuration sync working", async () => {
  await withTabs(async (a, b) => {
    await a.click("#btn-save-drill");
    await a.click("#tab-generator");
    await a.fill("#input-role", "Shared role");
    await a.click("#tab-drill");
    await a.fill("#drill-question", "Shared question");
    await flush(a, b);
    await assertDraft(b, { question: "Shared question", transcript: initial.transcript });
    assert.equal(await b.locator("#drill-history-count").textContent(), "(1)");
    assert.equal(await b.locator("#input-role").inputValue(), "Shared role");
  });
});
