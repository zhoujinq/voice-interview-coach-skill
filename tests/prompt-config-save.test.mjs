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

async function withPage(fn, init) {
  const { server, url } = await startStaticServer();
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox", "--disable-gpu"] });
  try {
    const ctx = await browser.newContext();
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage();
    const errs = [];
    page.on("pageerror", (e) => errs.push(String(e)));
    await page.goto(url, { waitUntil: "networkidle" });
    await fn(page);
    assert.deepEqual(errs, [], "no page errors");
  } finally {
    await browser.close();
    server.close();
  }
}

function blockConfigWrites() {
  const orig = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (k === "vic_prompt_config_v1") throw new DOMException("quota", "QuotaExceededError");
    return orig.call(this, k, v);
  };
}

const toast = (page) => page.locator("#toast").textContent();

test("typing in the prompt form surfaces a failed config write", async () => {
  await withPage(async (page) => {
    await page.evaluate(blockConfigWrites);
    await page.fill("#input-role", "quota role");
    await page.waitForTimeout(150);
    assert.match(await toast(page), /写入失败/);
    assert.equal(await page.evaluate(() => localStorage.getItem("vic_prompt_config_v1")), null);
  });
});

test("role preset and weakness tag clicks surface a failed config write", async () => {
  await withPage(async (page) => {
    await page.evaluate(blockConfigWrites);
    await page.locator("#role-presets .chip").first().click();
    await page.waitForTimeout(150);
    assert.match(await toast(page), /写入失败/, "preset click");
    await page.evaluate(() => { document.getElementById("toast").textContent = ""; });
    await page.locator("#weakness-tags .chip").first().click();
    await page.waitForTimeout(150);
    assert.match(await toast(page), /写入失败/, "tag click");
  });
});

test("loading the demo or resetting does not claim success when the config write fails", async () => {
  await withPage(async (page) => {
    await page.evaluate(blockConfigWrites);
    await page.click("#btn-load-prompt-demo");
    await page.waitForTimeout(150);
    assert.match(await toast(page), /写入失败/, "demo");
    assert.doesNotMatch(await toast(page), /已填入/);
    await page.click("#btn-reset-prompt");
    await page.waitForTimeout(150);
    assert.match(await toast(page), /写入失败/, "reset");
    assert.doesNotMatch(await toast(page), /已重置/);
  });
});

test("blocked localStorage surfaces a failed config write without throwing", async () => {
  await withPage(async (page) => {
    await page.fill("#input-role", "blocked role");
    await page.waitForTimeout(150);
    assert.match(await toast(page), /写入失败/);
    assert.ok((await page.locator("#prompt-output").inputValue()).includes("blocked role"));
  }, () => {
    Object.defineProperty(window, "localStorage", { get() { throw new DOMException("denied", "SecurityError"); } });
  });
});

test("successful config writes keep the existing messages and persist", async () => {
  await withPage(async (page) => {
    await page.fill("#input-role", "saved role");
    await page.waitForTimeout(150);
    assert.doesNotMatch(await toast(page), /写入失败/);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("vic_prompt_config_v1")).role), "saved role");
    await page.click("#btn-load-prompt-demo");
    await page.waitForTimeout(150);
    assert.equal(await toast(page), "已填入虚构 B2B 技术销售示例");
    await page.click("#btn-reset-prompt");
    await page.waitForTimeout(150);
    assert.equal(await toast(page), "已重置生成器配置");
  });
});
