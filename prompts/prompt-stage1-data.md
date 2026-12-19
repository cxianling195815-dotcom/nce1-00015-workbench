# 网页端高阶 Gemini 数据生成提示词（Stage 1：新概念一 L1–30 × 自考英语二 00015）

> **使用说明**：
> 1. 复制下方 `--- 开始复制 ---` 到 `--- 结束复制 ---` 之间的全部内容，粘贴到网页端高阶 Gemini 对话框中。
> 2. **可选附件**（强烈推荐，可让考点与词频更贴合你的本地资料）：把当前目录下的 `2自考英语二单词词频.pdf` 和 `自考《00015英语二》通关宝典.pdf` 一并上传给网页端 Gemini。
> 3. 待网页端输出完整的 JSON 代码块后，完整复制并粘贴回当前 Antigravity 对话，或直接覆盖保存到 `study-workbench/data/stage1-l1-30.json`（也可在工作台「我的进度 → 导入阶段 JSON」里直接一键导入）。

--- 开始复制 ---

你现在是一名资深英语教研专家，同时精通《新概念英语第一册》（NCE1）与全国高等教育自学考试《英语（二）》（课程代码 00015）。

请为我的移动端英语学习工作台生成 **Stage 1（Lesson 1–30，共 15 个配对单元）** 的完整结构化学习数据。

### 一、必须严格覆盖的 15 个单元目录（严禁漏单元或改写单元 ID）
1. `L01-02`: Excuse me! / Is this your ...?
2. `L03-04`: Sorry, sir. / Is this your ...?
3. `L05-06`: Nice to meet you. / What make is it?
4. `L07-08`: Are you a teacher? / What's your job?
5. `L09-10`: How are you today? / Look at ...
6. `L11-12`: Is this your shirt? / Whose is this/that ...?
7. `L13-14`: A new dress / What colour is your ...?
8. `L15-16`: Your passports, please. / Are you ...?
9. `L17-18`: How do you do? / What are their jobs?
10. `L19-20`: Tired and thirsty / Look at them!
11. `L21-22`: Which book? / Give me/him/her/us/them a ... Which one?
12. `L23-24`: Which glasses? / Give me/him/her/us/them some ... Which ones?
13. `L25-26`: Mrs. Smith's kitchen / Where is it?
14. `L27-28`: Mrs. Smith's living room / Where are they?
15. `L29-30`: Come in, Amy. / What must I do?

### 二、教学与命题要求
1. **学习者画像**：基础薄弱但有日常英语 + 自考英语（二）00015 备考双目标，每天碎片化学习 20–30 分钟。
2. **核心词汇（`vocab`）**：每单元 5–8 个核心词，给出标准音标、词性、简明中文释义，并在 `examTag` 中标注该词在自考 00015 中的价值（如 `"00015高频词"`、`"00015构词基础"`、`"00015核心介词"`、`"基础必备"`）。如果我上传了词频表 PDF，请优先标注词频表里出现的高频词或同根衍生词。
3. **语法锚点 × 00015 考点映射（`grammarAnchors`）**：每单元 2–3 条，用通俗精炼的中文讲清 NCE1 核心句型，并在 `exam00015Link` 字段明确指出它对应自考英语二哪类题型（如「填词补文」「完形补文」「阅读判断」「短文写作基础句型」等）以及常见挖坑点。
4. **苏格拉底式随堂小测（`quizzes`）**：每单元 3–4 道四选一选择题（`type` 固定为 `"mcq"`），其中至少 1 道结合 00015 常见易错点（如物主代词辨析、主谓一致、名词单复数、介词搭配、冠词 `a/an`、情态动词 `must` 后接动词原形等）。
   - `hint`：给思路提示或语法拆解，**绝对不要在 hint 中直接泄露答案选项字母或答案词**。
   - `analysis` 必须包含三段：`wrongReason`（典型错因分析）、`examPoint`（考点定位，关联 NCE1 与 00015）、`extension`（举一反三例句或变形）。

### 三、严格 JSON 输出契约
- **只输出一个合法的 JSON 代码块（` ```json ... ``` `）**，不要输出任何额外解释文字、Markdown 注释或尾随逗号。
- `options` 必须是长度为 4 的字符串数组；`answerIndex` 必须是 `0`、`1`、`2` 或 `3` 的整数。
- 每道题的 `id` 全局唯一，格式为 `q-l01-1`、`q-l01-2` 等。

```json
{
  "stageId": "stage1-l1-30",
  "title": "第一阶段：零基础破冰与核心句型（L1–30）",
  "version": "1.0.0",
  "units": [
    {
      "id": "L01-02",
      "title": "Excuse me! / Is this your ...?",
      "estimatedMinutes": 20,
      "vocab": [
        {
          "word": "excuse",
          "phonetic": "/ɪkˈskjuːz/",
          "pos": "v./n.",
          "meaning": "原谅；借口",
          "examTag": "00015高频词"
        }
      ],
      "grammarAnchors": [
        {
          "point": "be 动词一般疑问句（Is this your ...?）",
          "explanation": "把 be 动词 is 提前到主语 this 之前构成一般疑问句，肯定回答用 Yes, it is.，否定用 No, it isn't.",
          "exam00015Link": "对应 00015 阅读理解与基础写作中的主谓一致判断（指示代词 this/that 作主语时谓语用单数 is）。"
        }
      ],
      "quizzes": [
        {
          "id": "q-l01-1",
          "type": "mcq",
          "stem": "— Is this your handbag? — Yes, ___.",
          "options": ["this is", "it is", "it's", "is it"],
          "answerIndex": 1,
          "hint": "思考两个要点：1）回答 this/that 提问时主语要换成什么代词？2）肯定简略回答末尾能不能缩写？",
          "analysis": {
            "wrongReason": "容易误选 this is（未将指示代词替换为 it）或 it's（肯定简略回答中 it is 不可缩写）。",
            "examPoint": "NCE1 L1-2 指示代词问答规则；00015 基础语法代词指代一致性。",
            "extension": "Is that your watch? — Yes, it is. / No, it isn't.（否定回答可以缩写为 isn't）"
          }
        }
      ]
    }
  ]
}
```

现在请直接输出包含全部 15 个单元（`L01-02` 至 `L29-30`）的完整 JSON：

--- 结束复制 ---
