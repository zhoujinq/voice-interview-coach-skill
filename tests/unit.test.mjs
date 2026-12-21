import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const htmlContent = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

function loadCoreFromHtml(html) {
  const match = html.match(/<script id="core-logic">([\s\S]*?)<\/script>/);
  assert.ok(match, "index.html must contain <script id=core-logic>");
  const sandbox = { globalThis: {} };
  sandbox.window = sandbox.globalThis;
  vm.createContext(sandbox);
  vm.runInContext(match[1], sandbox);
  assert.ok(sandbox.globalThis.InterviewCoachCore, "InterviewCoachCore must be exported");
  return sandbox.globalThis.InterviewCoachCore;
}

const Core = loadCoreFromHtml(htmlContent);

test("Prompt generator covers all 4 interview modes with distinct focus", () => {
  const modes = ["tech", "sales", "stress", "hrg"];
  const outputs = modes.map((mode) => Core.generateInterviewPrompt({ mode }));
  assert.equal(new Set(outputs).size, 4, "Each mode must produce a distinct prompt");
  assert.match(outputs[0], /技术 \/ 专业深挖面/);
  assert.match(outputs[1], /业务 \/ 解决方案销售面/);
  assert.match(outputs[2], /压力追问面/);
  assert.match(outputs[3], /HRG \/ 价值观与稳定性面/);
});

test("Prompt generator covers all 3 platforms and strictness levels", () => {
  const grok = Core.generateInterviewPrompt({ platform: "grok_voice", strictness: "high" });
  const chatgpt = Core.generateInterviewPrompt({ platform: "chatgpt_voice", strictness: "brutal" });
  const textAgent = Core.generateInterviewPrompt({ platform: "text_agent", strictness: "standard" });

  assert.match(grok, /Grok 实时语音护栏/);
  assert.match(grok, /20–35 秒/);
  assert.match(chatgpt, /ChatGPT 语音防长篇大论护栏/);
  assert.match(chatgpt, /地狱挑刺/);
  assert.match(textAgent, /文本深度模拟护栏/);
  assert.match(textAgent, /标准真实/);

  for (const out of [grok, chatgpt, textAgent]) {
    assert.match(out, /一次只问 1 个问题/);
    assert.match(out, /禁止廉价夸奖/);
    assert.match(out, /暂停复盘/);
    assert.match(out, /结束面试/);
  }
});

test("Prompt generator injects custom role, JD, and combined weaknesses with safe fallback", () => {
  const custom = Core.generateInterviewPrompt({
    role: "某 SaaS 平台后端工程师",
    jd: "高并发订单系统与缓存治理",
    selectedTags: ["回答爱铺垫，前10秒不先给结论"],
    weaknessText: "被追问反例容易卡壳"
  });
  assert.match(custom, /某 SaaS 平台后端工程师/);
  assert.match(custom, /高并发订单系统与缓存治理/);
  assert.match(custom, /回答爱铺垫，前10秒不先给结论；被追问反例容易卡壳/);

  const fallback = Core.generateInterviewPrompt({ role: "   ", mode: "unknown", platform: "unknown" });
  assert.match(fallback, /某 B2B 云服务技术销售/);
  assert.match(fallback, /技术 \/ 专业深挖面/);
  assert.match(fallback, /Grok 实时语音护栏/);
});

test("Score clamping and single-question total calculation", () => {
  assert.equal(Core.clampScore(-10), 1);
  assert.equal(Core.clampScore(0), 1);
  assert.equal(Core.clampScore(5.9), 5);
  assert.equal(Core.clampScore(3.6), 4);
  assert.equal(Core.clampScore("not-a-number"), 3);

  const stat = Core.computeQuestionTotal({
    conclusion: 1,
    evidence: 2,
    logic: 3,
    composure: 4,
    roleFit: 5
  });
  assert.equal(stat.total, 15);
  assert.equal(stat.max, 25);
  assert.equal(stat.avg, 3);
});

test("Debrief summary computes exact averages and ranks weaknesses ascending", () => {
  const empty = Core.summarizeDebrief([]);
  assert.equal(empty.count, 0);
  assert.equal(empty.overallAvg, 0);
  assert.equal(empty.weakest, null);

  const summary = Core.summarizeDebrief([
    { scores: { conclusion: 2, evidence: 1, logic: 4, composure: 4, roleFit: 5 } },
    { scores: { conclusion: 4, evidence: 2, logic: 4, composure: 3, roleFit: 5 } }
  ]);
  assert.equal(summary.count, 2);
  assert.equal(summary.weakest.key, "evidence");
  assert.equal(summary.weakest.avg, 1.5);
  assert.equal(summary.strongest.key, "roleFit");
  assert.equal(summary.strongest.avg, 5);
  assert.equal(summary.overallAvg, 3.4);
  assert.equal(summary.overallTotalAvg, 17);

  for (let i = 1; i < summary.weaknessRanking.length; i++) {
    assert.ok(
      summary.weaknessRanking[i - 1].avg <= summary.weaknessRanking[i].avg,
      "weaknessRanking must be sorted ascending"
    );
  }
});

test("Markdown export includes summary, ranked table, and per-question cards", () => {
  const md = Core.exportDebriefMarkdown(Core.DEMO_ENTRIES, {
    role: "某 B2B 云服务技术销售",
    date: "2026-12-22"
  });
  assert.match(md, /# 语音面试复盘报告｜某 B2B 云服务技术销售/);
  assert.match(md, /复盘题数\*\*：2 题/);
  assert.match(md, /## 一、五维能力与短板优先级排序/);
  assert.match(md, /### Q1\./);
  assert.match(md, /### Q2\./);
  assert.match(md, /30 秒口语重说示范/);

  const emptyMd = Core.exportDebriefMarkdown([], { date: "2026-12-22" });
  assert.match(emptyMd, /尚未录入任何复盘题目/);
});

test("XSS escaping and corrupted storage recovery", () => {
  const escaped = Core.escapeHtml("<script>alert(\"x\x27&\")<\/script>");
  assert.equal(escaped, "&lt;script&gt;alert(&quot;x&#39;&amp;&quot;)&lt;/script&gt;");
  assert.equal(Core.escapeHtml(null), "");
  assert.equal(Core.escapeHtml(undefined), "");

  assert.deepEqual(Core.safeLoadStorage("{bad json", { ok: true }), { ok: true });
  assert.equal(Core.safeLoadStorage('{"a":1}', {}).a, 1);
  assert.equal(Core.safeLoadStorage('{"a":1}', {}).a, 1);
});

test("index.html has zero external CDN dependencies and has inline SVG favicon", () => {
  assert.match(htmlContent, /rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml/);
  assert.doesNotMatch(htmlContent, /<(?:script|link|img)[^>]+(?:src|href)="https?:\/\//i);
  assert.doesNotMatch(htmlContent, /@import\s+url\(["']?https?:\/\//i);
});

test("SKILL.md, README.md, and prompts/ templates are complete", () => {
  const skill = fs.readFileSync(path.join(ROOT, "SKILL.md"), "utf8");
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  const grok = fs.readFileSync(path.join(ROOT, "prompts/grok-voice-interviewer.md"), "utf8");
  const chatgpt = fs.readFileSync(path.join(ROOT, "prompts/chatgpt-voice-interviewer.md"), "utf8");
  const rubric = fs.readFileSync(path.join(ROOT, "prompts/rubric-and-debrief.md"), "utf8");

  assert.match(skill, /^---\nname: voice-interview-coach\n/);
  const required = [
    "技术/专业深挖面", "业务/解决方案销售面", "压力追问面", "HRG/价值观与稳定性面",
    "20–35 秒", "结论先行", "事实与量化证据", "逻辑闭环", "抗压与边界感", "岗位匹配度",
    "你刚才说的漏洞", "面试官真实扣分点", "30 秒口语重说示范"
  ];
  for (const kw of required) {
    assert.ok(skill.includes(kw), "SKILL.md missing required section/keyword: " + kw);
  }
  assert.match(readme, /语音实时对练/);
  assert.match(grok, /Grok/);
  assert.match(grok, /20 到 35 秒/);
  assert.match(chatgpt, /ChatGPT/);
  assert.match(chatgpt, /防长篇大论/);
  assert.match(rubric, /5 维/);
  assert.match(rubric, /30 秒口语重说示范/);
});

test("Privacy red-line check: zero personal names or private company names in repository", () => {
  const files = [
    "README.md",
    "SKILL.md",
    "index.html",
    "prompts/grok-voice-interviewer.md",
    "prompts/chatgpt-voice-interviewer.md",
    "prompts/rubric-and-debrief.md"
  ];
  const forbidden = ["周锦全", "阿里云", "星尘智能", "字节跳动", "TP-Link", "Kimi", "月之暗面", "gavinzhou"];
  for (const rel of files) {
    const content = fs.readFileSync(path.join(ROOT, rel), "utf8");
    for (const word of forbidden) {
      assert.ok(!content.includes(word), "Privacy violation: found " + word + " in " + rel);
    }
  }
});
