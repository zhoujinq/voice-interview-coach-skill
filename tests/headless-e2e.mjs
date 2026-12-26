import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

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
      const ext = path.extname(filePath);
      const mime = ext === ".html" ? "text/html; charset=utf-8" : "text/plain; charset=utf-8";
      res.writeHead(200, { "Content-Type": mime });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: "http://127.0.0.1:" + addr.port + "/" });
    });
  });
}

async function run() {
  await runViewport({ width: 1280, height: 900 }, "desktop");
  await runViewport({ width: 390, height: 844 }, "mobile");
  console.log("Headless Chrome E2E PASSED on desktop + mobile: 0 console errors, 0 pageerrors, 0 404s, 0 external requests, XSS blocked, localStorage verified, module C drill + trend verified.");
}

async function runViewport(viewport, label) {
  const { server, url } = await startStaticServer();
  const browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome",
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"]
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const externalRequests = [];

  try {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(String(err)));
    page.on("requestfailed", (req) => failedRequests.push(req.url() + " (" + (req.failure()?.errorText || "failed") + ")"));
    page.on("response", (res) => {
      if (res.status() >= 400) failedRequests.push(res.status() + " " + res.url());
    });
    page.on("request", (req) => {
      const reqUrl = req.url();
      if (!reqUrl.startsWith(url) && !reqUrl.startsWith("data:") && !reqUrl.startsWith("blob:")) {
        externalRequests.push(reqUrl);
      }
    });

    await page.goto(url, { waitUntil: "networkidle" });

    // Module A checks
    const initialPrompt = await page.locator("#prompt-output").inputValue();
    assert.match(initialPrompt, /Grok 实时语音护栏/);

    await page.click("#btn-load-prompt-demo");
    const demoPrompt = await page.locator("#prompt-output").inputValue();
    assert.match(demoPrompt, /某 B2B 云服务技术销售/);
    assert.match(demoPrompt, /业务 \/ 解决方案销售面/);

    await page.selectOption("#select-platform", "chatgpt_voice");
    const chatgptPrompt = await page.locator("#prompt-output").inputValue();
    assert.match(chatgptPrompt, /ChatGPT 语音防长篇大论护栏/);

    await page.click("#btn-copy-prompt");
    await page.waitForSelector("#toast.show");

    // Module B checks
    await page.click("#tab-debrief");
    await page.waitForSelector("#panel-debrief.active");

    const xssPayload = "<img src=x onerror=\"window.__xssTriggered=true\"> 你为什么选这个架构？";
    await page.fill("#entry-question", xssPayload);
    await page.selectOption("#entry-mode", "stress");
    await page.fill("#score-evidence", "1");
    await page.locator("#score-evidence").dispatchEvent("input");
    await page.fill("#entry-flaw", "<script>window.__xssTriggered=true<\/script>缺数字");
    await page.fill("#entry-rewrite", "结论先行：压测 P99 降了 85%。");
    await page.click("#btn-save-entry");

    const xssTriggered = await page.evaluate(() => Boolean(window.__xssTriggered));
    assert.equal(xssTriggered, false, "XSS payload must never execute");

    assert.equal(await page.locator("#kpi-count").textContent(), "1");
    const weakestText = await page.locator("#kpi-weakest").textContent();
    assert.match(weakestText, /事实与量化证据/);

    // Verify localStorage persistence across reload
    await page.reload({ waitUntil: "networkidle" });
    await page.click("#tab-debrief");
    assert.equal(await page.locator("#kpi-count").textContent(), "1", "Debrief entry must persist in localStorage");

    // Demo load, radar SVG check, delete, copy MD
    await page.click("#btn-load-debrief-demo");
    assert.equal(await page.locator("#kpi-count").textContent(), "2");
    assert.equal(await page.locator("#radar-container svg polygon").count(), 6);

    await page.locator(".btn-delete-entry").first().click();
    assert.equal(await page.locator("#kpi-count").textContent(), "1");

    await page.click("#btn-copy-md");
    await page.waitForSelector("#toast.show");


    // v0.2.0 trend chart in module B (demo has 2 entries)
    await page.click("#btn-load-debrief-demo");
    assert.equal(await page.locator("#trend-container svg.trend-svg polyline").count(), 2, "trend chart must draw 2 lines");
    assert.equal(await page.locator("#trend-container .trend-avg-dot").count(), 2);
    assert.equal(await page.locator("#trend-verdict").getAttribute("data-convergence"), "converging");
    assert.match(await page.locator("#trend-avg-delta").textContent(), /^\+0\.60$/);
    const mdText = await page.evaluate(() => window.InterviewCoachCore.exportDebriefMarkdown(
      window.InterviewCoachCore.DEMO_ENTRIES, { drills: [window.InterviewCoachCore.DEMO_DRILL] }));
    assert.match(mdText, /历次复盘趋势对比/);
    assert.match(mdText, /口语演练口癖统计/);

    // v0.2.0 module C
    await page.click("#tab-drill");
    await page.waitForSelector("#panel-drill.active");
    assert.equal(await page.locator("#timer-remaining").textContent(), "00:30");
    await page.click('.timer-preset[data-seconds="60"]');
    assert.equal(await page.locator("#timer-remaining").textContent(), "01:00");

    await page.click("#btn-timer-start");
    await page.waitForFunction(() => window.__vicTimer.getState().elapsedMs > 300);
    assert.equal(await page.evaluate(() => window.__vicTimer.getState().running), true);
    await page.click("#btn-timer-pause");
    const pausedAt = await page.evaluate(() => window.__vicTimer.getState().elapsedMs);
    await page.waitForTimeout(400);
    const stillPaused = await page.evaluate(() => window.__vicTimer.getState().elapsedMs);
    assert.equal(await page.evaluate(() => window.__vicTimer.getState().running), false);
    assert.ok(Math.abs(stillPaused - pausedAt) < 50, "paused timer must not advance");
    assert.equal(await page.locator("#timer-status").textContent(), "已暂停");

    await page.evaluate(() => window.__vicTimer.setElapsedMs(31500));
    assert.equal(await page.locator("#timer-face").getAttribute("data-pace-warning"), "true");
    assert.match(await page.locator("#timer-pace").textContent(), /节奏预警/);
    assert.equal(await page.locator("#timer-remaining").textContent(), "00:29");

    await page.click("#btn-timer-reset");
    assert.equal(await page.locator("#timer-remaining").textContent(), "01:00");
    assert.equal(await page.locator("#timer-status").textContent(), "未开始");
    assert.equal(await page.locator("#timer-face").getAttribute("data-pace-warning"), "false");

    // Sample load + filler analysis
    await page.click("#btn-load-drill-demo");
    assert.equal(await page.locator("#drill-total-units").textContent(), "136");
    assert.equal(await page.locator("#drill-filler-ratio").textContent(), "43.4%");
    assert.equal(await page.locator("#drill-concise-rate").textContent(), "56.6%");
    assert.ok(await page.locator("#drill-highlight mark.filler-mark").count() >= 25, "fillers must be highlighted");
    const suggestionCount = await page.locator("#drill-suggestions li").count();
    assert.ok(suggestionCount >= 2 && suggestionCount <= 3, "2-3 suggestions");

    // Manual input + XSS in transcript
    await page.fill("#drill-transcript", "<img src=x onerror=\"window.__xssTriggered=true\"> 然后 嗯 like likely");
    await page.click("#btn-analyze-drill");
    assert.equal(await page.evaluate(() => Boolean(window.__xssTriggered)), false, "drill XSS payload must never execute");
    assert.equal(await page.locator("#drill-highlight img").count(), 0);
    assert.equal(await page.locator("#drill-highlight mark.filler-mark").count(), 3);

    // Save drill, reload persistence
    await page.click("#btn-load-drill-demo");
    await page.click("#btn-save-drill");
    assert.equal(await page.locator("#drill-history-count").textContent(), "(1)");

    // Transfer to module B
    await page.click("#btn-drill-to-debrief");
    await page.waitForSelector("#panel-debrief.active");
    assert.match(await page.locator("#entry-question").inputValue(), /最难项目/);
    assert.match(await page.locator("#entry-flaw").inputValue(), /来自模块 C 口语演练/);
    assert.match(await page.locator("#entry-flaw").inputValue(), /废话占比 43\.4%/);
    assert.equal(await page.locator("#from-drill-note").isVisible(), true);
    await page.click("#btn-save-entry");
    assert.equal(await page.locator("#kpi-count").textContent(), "3");
    assert.equal(await page.locator("#trend-container .trend-avg-dot").count(), 3);
    assert.equal(await page.locator("#from-drill-note").isVisible(), false, "from-drill-note must hide after save");

    // Edit then delete the same entry must reset edit form cleanly
    await page.locator(".btn-edit-entry").first().click();
    assert.equal(await page.locator("#form-heading").textContent(), "编辑复盘记录");
    await page.locator(".btn-delete-entry").first().click();
    assert.equal(await page.locator("#form-heading").textContent(), "录入逐题复盘与 5 维打分");
    assert.equal(await page.locator("#edit-entry-id").inputValue(), "");

    // Keyboard navigation across tabs
    await page.locator("#tab-generator").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#tab-debrief").getAttribute("aria-selected"), "true");
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.locator("#tab-drill").getAttribute("aria-selected"), "true");

    // Timer finishing while running must reset start button text from "计时中…" back to "开始"
    await page.evaluate(() => {
      window.__vicTimer.setDuration(30);
      window.__vicTimer.start();
      window.__vicTimer.setElapsedMs(31000);
    });
    assert.equal(await page.locator("#timer-status").textContent(), "已结束");
    assert.equal(await page.locator("#btn-timer-start").textContent(), "开始");

    await page.reload({ waitUntil: "networkidle" });
    await page.click("#tab-drill");
    assert.equal(await page.locator("#drill-history-count").textContent(), "(1)", "drill history must persist");
    assert.match(await page.locator("#drill-transcript").inputValue(), /嗯，这个问题的话/, "drill draft must persist");

    // Corrupted storage fallback must not crash the page
    await page.evaluate(() => {
      localStorage.setItem("vic_debrief_entries_v1", "{broken");
      localStorage.setItem("vic_drill_history_v2", "{\"oops");
      localStorage.setItem("vic_drill_draft_v2", "[1,2]");
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.click("#tab-debrief");
    assert.equal(await page.locator("#kpi-count").textContent(), "0");
    assert.equal(await page.locator("#trend-container svg.trend-svg").count(), 1);

    // Corrupted numeric id & prototype-key mode must still be healed and deletable
    await page.evaluate(() => {
      localStorage.setItem("vic_prompt_config_v1", JSON.stringify({ role: 123, mode: "constructor", strictness: "toString", platform: "__proto__" }));
      localStorage.setItem("vic_debrief_entries_v1", JSON.stringify([null, { id: 999, question: "Numeric ID Q", mode: "constructor", scores: { conclusion: 4 } }]));
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.click("#tab-debrief");
    assert.equal(await page.locator("#kpi-count").textContent(), "1");
    await page.locator(".btn-delete-entry").first().click();
    assert.equal(await page.locator("#kpi-count").textContent(), "0");

    // Speech button: supported -> enabled; unsupported -> disabled with fallback hint. Do not open the mic.
    const speechSupported = await page.locator("#speech-hint").getAttribute("data-supported");
    assert.ok(speechSupported === "true" || speechSupported === "false");
    assert.equal(await page.locator("#btn-speech-toggle").isDisabled(), speechSupported === "false");

    await page.click("#tab-drill");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.ok(overflow <= 0, label + " horizontal overflow: " + overflow);

    assert.deepEqual(consoleErrors, [], "Console errors: " + consoleErrors.join("; "));
    assert.deepEqual(pageErrors, [], "Page errors: " + pageErrors.join("; "));
    assert.deepEqual(failedRequests, [], "Failed/404 requests: " + failedRequests.join("; "));
    assert.deepEqual(externalRequests, [], "External requests: " + externalRequests.join("; "));

    console.log("[" + label + " " + viewport.width + "x" + viewport.height + "] passed");
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
