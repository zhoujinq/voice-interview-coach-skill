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
    const context = await browser.newContext();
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

    assert.deepEqual(consoleErrors, [], "Console errors: " + consoleErrors.join("; "));
    assert.deepEqual(pageErrors, [], "Page errors: " + pageErrors.join("; "));
    assert.deepEqual(failedRequests, [], "Failed/404 requests: " + failedRequests.join("; "));
    assert.deepEqual(externalRequests, [], "External requests: " + externalRequests.join("; "));

    console.log("Headless Chrome E2E PASSED: 0 console errors, 0 pageerrors, 0 404s, 0 external requests, XSS blocked, localStorage verified.");
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
