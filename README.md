# Voice Interview Coach Skill

> **别再盯着逐字稿背诵面试答案了。** 真正决定面试生死的，从来不是你背得有多顺，而是面试官打断你、追问数字、质疑边界条件的那 30 秒。

**Voice Interview Coach** 是一套面向 AI Native 求职者的 **语音面试模拟 Skill + 开箱即用提示词模板 + 离线暖纸风复盘工作台**，支持 **Grok 语音**、**ChatGPT 语音** 以及任意支持 `SKILL.md` 的文本/语音 Agent。

---

## 为什么「语音实时对练 + 追问复盘」吊打「看稿背诵」？

| 维度 | 传统看稿背诵 | Voice Interview Coach（语音对练 + 追问复盘） |
| :--- | :--- | :--- |
| **大脑状态** | 默读流利度错觉（看稿觉得都会） | 实时口语提取 + 临场组织，暴露真实卡壳点 |
| **抗打断能力** | 一旦被跳着问或打断，背诵链立刻断裂 | 强制 20–35 秒短回合交互，随时打断追问细节 |
| **逻辑体检** | 很难自己发现“泛泛而谈”和“缺少证据” | 听到模糊词立刻反问数字、个人边界与反例 |
| **复盘方式** | 泛泛写“下次再流畅一点” | 5 维证据化评分 + 原话漏洞 + 30 秒口语重说示范 |

核心机制只有一句话：**用高对抗性的实时语音对话把漏洞逼出来，再用结构化 Rubric 把漏洞改写成 30 秒可脱口而出的口语版本。**

---

## 30 秒快速上手

### 方式 1：用离线交互工作台（推荐）
直接用浏览器双击打开根目录下的 `index.html`（零外部 CDN、完全离线、自动保存到 `localStorage`）：
1. 在 **模块 A（语音面试官指令生成器）** 选择岗位方向、面试模式、严格度与目标平台（Grok 语音 / ChatGPT 语音 / 文本 Agent），粘贴 JD 要点与自己的薄弱项。
2. 点击 **一键复制开场指令**，直接粘贴进 Grok 语音或 ChatGPT 语音对话，开口开练。
3. 面试结束后，在 **模块 B（面后逐题复盘打分板）** 录入每道题的 5 维打分、暴露漏洞与 30 秒重说稿，自动识别短板并 **一键导出 Markdown 复盘报告**。

### 方式 2：直接复制提示词模板开练
- **Grok 语音**：打开 [`prompts/grok-voice-interviewer.md`](./prompts/grok-voice-interviewer.md)，替换占位符后直接发起语音对话。
- **ChatGPT 语音**：打开 [`prompts/chatgpt-voice-interviewer.md`](./prompts/chatgpt-voice-interviewer.md)，强约束其关闭长篇大论与客套夸奖。
- **面后结构化复盘**：打开 [`prompts/rubric-and-debrief.md`](./prompts/rubric-and-debrief.md)，把录音转写或对话记录贴进去即可输出 5 维打分与逐题改写。

### 方式 3：挂载为通用 Agent Skill
将根目录的 [`SKILL.md`](./SKILL.md) 放进你的 Agent Skills 目录，直接对 Agent 说：
> 「按 `voice-interview-coach` 开启一场 15 分钟的【技术/专业深挖面】，目标岗位是某 SaaS 平台后端工程师，严格度选高压追问，结束后按 5 维 Rubric 复盘。」

---

## 内置 4 种面试官模式

1. **技术/专业深挖面**：专挖架构取舍、线上故障排查、性能指标、边界条件与“为什么不选方案 B”。
2. **业务/解决方案销售面**：专挖客户痛点、决策链推进、异议处理、丢单复盘与 ROI 量化证据。
3. **压力追问面**：专挑回答里的模糊词、逻辑跳步和自我包装连环追问 3 层，测试抗压与边界感。
4. **HRG/价值观与稳定性面**：专挖离职动机、向上/跨团队冲突、职业稳定性与真实底层原则，拒绝政治正确套话。

---

## 仓库结构

```text
voice-interview-coach-skill/
├── README.md                          # 使用说明与核心理念
├── SKILL.md                           # 跨 Agent 可复用的标准面试模拟教练 Skill
├── index.html                         # 离线暖纸风单页工作台（指令生成器 + 复盘打分板）
├── prompts/
│   ├── grok-voice-interviewer.md      # Grok 实时语音开场强约束模板
│   ├── chatgpt-voice-interviewer.md   # ChatGPT 语音防长篇大论模板
│   └── rubric-and-debrief.md          # 5 维评分 Rubric 与面后复盘卡模板
├── tests/
│   ├── unit.test.mjs                  # 逻辑单元测试 + 模板完整性 + XSS 防护校验
│   └── headless-e2e.mjs               # 无头 Chrome 端到端交互与零报错巡检
└── package.json
```

---

## 本地测试与验收

```bash
# 运行全部单元测试（Prompt 生成分支、5 维评分与短板排序、XSS 转义、SKILL 与模板完整性）
npm test

# 运行无头 Chrome 端到端巡检（验证 0 console error、0 pageerror、0 外部请求与核心交互）
npm run test:e2e
```
