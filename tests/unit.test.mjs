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
const plain = (v) => JSON.parse(JSON.stringify(v));

// ===== v0.2.0 =====

test("v0.2.0 filler detection finds Chinese and English fillers without matching substrings of English words", () => {
  const a = Core.analyzeSpeech("嗯，那个，就是我其实然后大概可能吧。Basically, um, uh, like, you know.");
  const words = Object.fromEntries(a.fillerCounts.map((f) => [f.word, f.count]));
  for (const w of ["嗯", "那个", "就是", "其实", "然后", "大概", "可能吧", "basically", "um", "uh", "like", "you know"]) {
    assert.equal(words[w], 1, "should detect filler: " + w);
  }
  assert.equal(words["可能"], undefined, "「可能吧」 must not be double counted as 「可能」");
  assert.equal(a.fillerCount, 12);

  const en = Core.analyzeSpeech("I like likely umbrella. Unlike summer, likewise.");
  const enWords = en.fillerCounts.map((f) => f.word);
  assert.deepEqual(plain(enWords), ["like"], "English fillers must match whole words only");
  assert.equal(en.fillerCount, 1);

  const clean = Core.analyzeSpeech("结论先行：压测 P99 从 420ms 降到 38ms。");
  assert.equal(clean.fillerCount, 0);
  assert.equal(clean.fillerRatio, 0);
  assert.equal(clean.concisenessRate, 1);
});

test("v0.2.0 word count, estimated duration, filler ratio and conciseness rate", () => {
  const units = Core.countSpeechUnits("缓存 P99 降到 38 ms and 2 words");
  assert.equal(units.cjkChars, 4);
  assert.equal(units.latinWords, 4);
  assert.equal(units.numbers, 3);
  assert.equal(units.total, 11);

  const a = Core.analyzeSpeech("然后然后结论");
  assert.equal(a.totalUnits, 6);
  assert.equal(a.fillerUnits, 4);
  assert.equal(a.fillerCount, 2);
  assert.ok(Math.abs(a.fillerRatio - 4 / 6) < 1e-3);
  assert.ok(Math.abs(a.fillerRatio + a.concisenessRate - 1) < 1e-3, "conciseness = 1 - filler ratio");

  const empty = Core.analyzeSpeech("");
  assert.equal(empty.totalUnits, 0);
  assert.equal(empty.fillerRatio, 0);
  assert.equal(empty.estimatedSeconds, 0);

  const demo = Core.analyzeSpeech(Core.DEMO_DRILL.transcript);
  assert.ok(demo.estimatedSeconds > 30, "demo sample should exceed the 30s pace line");
  assert.ok(demo.cleanSeconds < demo.estimatedSeconds);
  assert.equal(demo.overPace, true);
  assert.ok(demo.suggestions.length >= 2 && demo.suggestions.length <= 3);
  assert.match(demo.suggestions[0], /最高频口癖/);
  assert.ok(demo.topFillers.length === 3);
  for (let i = 1; i < demo.fillerCounts.length; i++) {
    assert.ok(demo.fillerCounts[i - 1].count >= demo.fillerCounts[i].count);
  }
});

test("v0.2.0 filler highlight escapes HTML (XSS protection)", () => {
  const html = Core.renderFillerHighlightHtml(Core.analyzeSpeech("<img src=x onerror=alert(1)> 然后 <script>alert(2)<\/script> um"));
  assert.doesNotMatch(html, /<img|<script/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /<mark class="filler-mark[^"]*" data-filler="然后">然后<\/mark>/);
  assert.match(html, /data-filler="um">um<\/mark>/);

  const svg = Core.buildTrendSvg(Core.computeTrend([
    { question: "<script>alert(1)<\/script>", scores: { conclusion: 1 }, seq: 1 },
    { question: "b", scores: { conclusion: 3 }, seq: 2 }
  ]));
  assert.doesNotMatch(svg, /<script>alert/);
  assert.match(svg, /&lt;script&gt;/);
});

test("v0.2.0 timer presets, remaining time, 30s pace warning and controllable clock", () => {
  assert.deepEqual(plain(Core.TIMER_PRESETS.map((p) => p.seconds)), [30, 60, 90]);
  assert.equal(Core.normalizeTimerPreset(45), 30);
  assert.equal(Core.normalizeTimerPreset("90"), 90);

  const s0 = Core.computeTimerState(60, 0);
  assert.equal(s0.remainingText, "01:00");
  assert.equal(s0.paceWarning, false);

  const s1 = Core.computeTimerState(60, 30000);
  assert.equal(s1.paceWarning, false, "exactly 30s is not yet over the pace line");
  const s2 = Core.computeTimerState(60, 31200);
  assert.equal(s2.paceWarning, true);
  assert.equal(s2.level, "warn");
  assert.equal(s2.remainingText, "00:29");
  assert.match(s2.message, /节奏预警/);

  const s3 = Core.computeTimerState(30, 34500);
  assert.equal(s3.finished, true);
  assert.equal(s3.level, "over");
  assert.equal(s3.remainingMs, 0);
  assert.equal(s3.overtimeMs, 4500);

  let now = 1000;
  const clock = Core.createClock(() => now);
  clock.start();
  now += 5000;
  assert.equal(clock.elapsed(), 5000);
  clock.pause();
  now += 9000;
  assert.equal(clock.elapsed(), 5000, "paused clock must not advance");
  clock.start();
  now += 1000;
  assert.equal(clock.elapsed(), 6000);
  clock.setElapsed(31000);
  assert.equal(clock.elapsed(), 31000);
  clock.reset();
  assert.equal(clock.elapsed(), 0);
  assert.equal(clock.isRunning(), false);
});

test("v0.2.0 trend compares latest vs historical mean in chronological order", () => {
  const empty = Core.computeTrend([]);
  assert.equal(empty.count, 0);
  assert.equal(empty.convergence, "insufficient");

  const one = Core.computeTrend([{ question: "a", scores: { conclusion: 3 }, seq: 1 }]);
  assert.equal(one.count, 1);
  assert.equal(one.avgDelta, null);

  // 存储顺序为最新在前（unshift），seq 标识先后
  const entries = [
    { question: "third", scores: { conclusion: 4, evidence: 4, logic: 4, composure: 4, roleFit: 4 }, seq: 3 },
    { question: "second", scores: { conclusion: 3, evidence: 2, logic: 3, composure: 3, roleFit: 3 }, seq: 2 },
    { question: "first", scores: { conclusion: 2, evidence: 1, logic: 3, composure: 3, roleFit: 3 }, seq: 1 }
  ];
  const trend = Core.computeTrend(entries);
  assert.deepEqual(plain(trend.points.map((p) => p.question)), ["first", "second", "third"]);
  assert.equal(trend.trackedKey, "evidence");
  assert.equal(trend.latestAvg, 4);
  assert.equal(trend.historyAvg, 2.6);
  assert.equal(trend.avgDelta, 1.4);
  assert.equal(trend.latestTracked, 4);
  assert.equal(trend.historyTracked, 1.5);
  assert.equal(trend.trackedDelta, 2.5);
  assert.equal(trend.convergence, "converging");
  assert.equal(Core.formatDelta(trend.avgDelta), "+1.40");
  assert.equal(Core.formatDelta(-0.3), "−0.30");

  const worse = Core.computeTrend([
    { question: "b", scores: { conclusion: 1, evidence: 1, logic: 1, composure: 1, roleFit: 1 }, seq: 2 },
    { question: "a", scores: { conclusion: 4, evidence: 4, logic: 4, composure: 4, roleFit: 4 }, seq: 1 }
  ]);
  assert.equal(worse.convergence, "diverging");
  assert.ok(worse.avgDelta < 0);

  // 旧数据无 seq：数组靠后 = 更早
  const legacy = Core.sortEntriesChronologically([{ question: "new" }, { question: "old" }]);
  assert.deepEqual(plain(legacy.map((e) => e.question)), ["old", "new"]);
  assert.equal(Core.nextEntrySeq(entries), 4);

  const svg = Core.buildTrendSvg(trend);
  assert.match(svg, /<svg[^>]*class="trend-svg"/);
  assert.equal((svg.match(/<polyline/g) || []).length, 2);
  assert.equal((svg.match(/trend-avg-dot/g) || []).length, 3);
  assert.match(Core.buildTrendSvg(Core.computeTrend([])), /暂无复盘记录/);
});

test("v0.2.0 markdown export includes trend comparison and drill filler stats, corrupted drills fall back", () => {
  const md = Core.exportDebriefMarkdown(Core.DEMO_ENTRIES, {
    date: "2026-12-22",
    drills: [{ ...Core.DEMO_DRILL, id: "d1", elapsedSec: 52.3 }]
  });
  assert.match(md, /## 三、历次复盘趋势对比/);
  assert.match(md, /最近一场 vs 历史均值（综合均分）/);
  assert.match(md, /## 四、口语演练口癖统计/);
  assert.match(md, /43\.4%/);
  assert.match(md, /口语压缩建议/);

  const mdNoDrills = Core.exportDebriefMarkdown([], {});
  assert.match(mdNoDrills, /尚未保存口语演练记录/);

  assert.deepEqual(plain(Core.sanitizeDrillList("bad")), []);
  assert.deepEqual(plain(Core.sanitizeDrillList([null, 3])), []);
  const rec = Core.sanitizeDrillRecord({ transcript: "然后 嗯", durationSec: 999, elapsedSec: -4 });
  assert.equal(rec.durationSec, 30);
  assert.equal(rec.elapsedSec, 0);
  assert.equal(rec.fillerCount, 2);
  assert.deepEqual(plain(Core.safeLoadStorage("{broken", [])), []);
});

test("v0.2.0 index.html contains module C drill bench, trend block and optional Web Speech fallback", () => {
  for (const id of ["tab-drill", "panel-drill", "timer-remaining", "timer-pace", "btn-timer-start", "btn-timer-pause", "btn-timer-reset",
    "btn-speech-toggle", "speech-hint", "drill-transcript", "btn-load-drill-demo", "btn-analyze-drill", "drill-highlight",
    "drill-suggestions", "btn-drill-to-debrief", "trend-container", "trend-summary", "trend-avg-delta"]) {
    assert.ok(htmlContent.includes('id="' + id + '"'), "missing #" + id);
  }
  assert.match(htmlContent, /data-seconds="30"/);
  assert.match(htmlContent, /data-seconds="60"/);
  assert.match(htmlContent, /data-seconds="90"/);
  assert.match(htmlContent, /window\.SpeechRecognition \|\| window\.webkitSpeechRecognition/);
  assert.match(htmlContent, /模块 C：口语实战演练台/);
});

test("README and SKILL declare the current version and document drill bench and trend review", () => {
  const skill = fs.readFileSync(path.join(ROOT, "SKILL.md"), "utf8");
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(pkg.version, "0.2.1");
  for (const doc of [skill, readme]) {
    assert.ok(doc.includes("**v" + pkg.version + "**"));
    assert.match(doc, /口语实战演练台/);
    assert.match(doc, /趋势/);
  }
});

test("v0.2.1 prototype-key safety and non-string coercion in prompt generator and markdown export", () => {
  const p = Core.generateInterviewPrompt({
    role: 42,
    mode: "constructor",
    strictness: "toString",
    platform: "__proto__",
    jd: 99,
    weaknessText: 7,
    selectedTags: ["  结构乱  ", null, 123]
  });
  assert.match(p, /目标岗位：42/);
  assert.match(p, /技术 \/ 专业深挖面/);
  assert.match(p, /高压追问/);
  assert.match(p, /Grok 语音/);
  assert.match(p, /结构乱；123/);

  const md = Core.exportDebriefMarkdown(
    [null, ["bad"], { id: 101, question: "Line1\r\nLine2 | pipe", mode: "toString", scores: { conclusion: 4 }, flaw: 123, rewrite: null }],
    { role: 88, date: "2026-12-26", drills: [{ id: "d", question: "Q\r\n2|x", transcript: "然后", elapsedSec: Infinity }] }
  );
  assert.match(md, /语音面试复盘报告｜88/);
  assert.match(md, /Line1 Line2 \\| pipe/);
  assert.match(md, /Q 2\\|x/);
  assert.doesNotMatch(md, /Infinity/);
});

test("v0.2.1 sanitizeEntryList heals missing/numeric ids and rejects non-objects", () => {
  const list = Core.sanitizeEntryList([null, "str", [1], { id: 77, question: "Q1", mode: "sales", seq: "" }, { question: "Q2", seq: null }]);
  assert.equal(list.length, 2);
  assert.equal(list[0].id, "77");
  assert.equal(list[0].mode, "sales");
  assert.equal("seq" in list[0], false);
  assert.match(list[1].id, /^q-restored-/);
  assert.equal("seq" in list[1], false);

  const collided = Core.sanitizeEntryList([
    { id: "q-restored-2", question: "Keep me" },
    { question: "Missing id" },
    { id: 77, question: "Numeric 77" },
    { id: "77", question: "String 77" }
  ]);
  assert.equal(new Set(collided.map((e) => e.id)).size, 4, "Sanitized entry ids must all be unique");
});

test("v0.2.1 sortEntriesChronologically and nextEntrySeq ignore null/empty/boolean seq", () => {
  const entries = [
    { id: "newest", question: "Q3", seq: null, scores: {} },
    { id: "middle", question: "Q2", seq: "", scores: {} },
    { id: "oldest", question: "Q1", seq: false, scores: {} }
  ];
  const chrono = Core.sortEntriesChronologically(entries);
  assert.deepEqual(chrono.map((e) => e.id), ["oldest", "middle", "newest"]);
  assert.equal(Core.nextEntrySeq(entries), 4);
});

test("v0.2.1 timer, clock, speech estimation and drill sanitization guard Infinity/NaN", () => {
  assert.equal(Core.formatClock(Infinity), "00:00");
  assert.equal(Core.formatClock(-5000), "00:00");
  const st = Core.computeTimerState(30, Infinity);
  assert.equal(st.elapsedMs, 0);
  assert.equal(st.remainingText, "00:30");

  const clk = Core.createClock(() => 1000);
  clk.setElapsed(Infinity);
  assert.equal(clk.elapsed(), 0);

  assert.equal(Core.estimateSpeechSeconds({ cjkChars: Infinity, latinWords: NaN, numbers: -3 }, Infinity), 0);
  assert.equal(Core.sanitizeDrillRecord([1, 2]), null);
  const rec = Core.sanitizeDrillRecord({ id: "", transcript: "嗯", elapsedSec: Infinity });
  assert.equal(rec.id, "drill");
  assert.equal(rec.elapsedSec, 0);
});

test("v0.2.1 English filler detection does not match inside identifiers, digits or contractions", () => {
  const res = Core.analyzeSpeech("v2er foo_like user1um like's bar_actually");
  assert.equal(res.fillerCount, 0);
  const real = Core.analyzeSpeech("Well, um, like, you know, I mean it worked.");
  assert.equal(real.fillerCount, 4);
});

test("v0.2.2 markdown export keeps multiline or raw-HTML user text inside its own line", () => {
  const md = Core.exportDebriefMarkdown([
    { id: "a", question: "正常题\n# 伪标题", flaw: "漏洞\n## 伪章节", rewrite: "重说\n<script>alert(1)<\/script>", scores: {} },
    { id: "b", question: "第二题 <img src=x onerror=alert(1)>", flaw: "f", rewrite: "r", scores: {} }
  ], { role: "岗位\n# 假标题", drills: [{ id: "d", question: "演练 <b>题</b>", transcript: "嗯" }] });
  const lines = md.split("\n");
  assert.equal(lines.filter((l) => /^#{1,6} (伪标题|假标题|伪章节)/.test(l)).length, 0, "user text must not create new markdown headings");
  assert.ok(lines.some((l) => l.startsWith("### Q1. 正常题 # 伪标题")), "question newline must be flattened into the heading line");
  assert.ok(lines.some((l) => l.startsWith("- **暴露漏洞与扣分点**：漏洞 ## 伪章节")));
  assert.doesNotMatch(md, /<script>|<img|<b>/, "raw HTML must be escaped in exported markdown");
  assert.match(md, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test("v0.2.2 formatLocalDate uses the local calendar day instead of UTC", () => {
  const prev = process.env.TZ;
  try {
    process.env.TZ = "Asia/Shanghai";
    assert.equal(Core.formatLocalDate(new Date("2026-12-27T17:30:00Z")), "2026-12-28");
    process.env.TZ = "America/Los_Angeles";
    assert.equal(Core.formatLocalDate(new Date("2026-12-28T03:30:00Z")), "2026-12-27");
    assert.equal(Core.formatLocalDate(new Date("invalid")), Core.formatLocalDate(new Date()));
  } finally {
    if (prev === undefined) delete process.env.TZ; else process.env.TZ = prev;
  }
});
