const STORAGE_KEY = 'nce1_00015_workbench_state_v1';
const CUSTOM_STAGE_KEY = 'nce1_00015_custom_stage1_v1';
const THEME_KEY = 'nce1_00015_theme_v1';
const LETTERS = ['A', 'B', 'C', 'D'];
const DEFAULT_TIMER_SECONDS = 30 * 60;
const EBBINGHAUS_INTERVALS = [1, 2, 4, 7, 15, 30]; // days after initial learning
const QUIZ_TYPE_META = {
  mcq: { label: '四选一 · 语法/阅读', short: '选择题' },
  tfng: { label: '阅读判断 · T/F/NG', short: '判断题' },
  fill: { label: '完形补文 · 词形填空', short: '填空题' },
  order: { label: '短文写作 · 连词成句', short: '连词成句' }
};

const defaultProgressState = () => ({
  activeTab: 'study',
  studySubTab: 'reading', // 'reading' | 'vocab' | 'grammar'
  readingMode: 'bilingual', // 'en' | 'bilingual' | 'cloze'
  speechRate: 0.9, // 0.78 | 1.0
  currentUnitId: 'L01-02',
  completedUnits: [],
  reviewRecords: {}, // { [unitId]: { firstLearnedDate, stageIndex, nextReviewDate, history: [] } }
  maskVocab: false,
  quizAttempts: {}, // { [quizId]: { selectedIndex, submitted, isCorrect, hintShown } }
  mistakes: [], // [{ id, unitId, unitTitle, stem, options, userIndex, answerIndex, analysis, status: 'pending'|'mastered', updatedAt }]
  studySeconds: 0,
  mistakeFilter: 'all'
});

let manifestData = null;
let stageData = null;
let state = loadState();
let revealedVocabKeys = new Set();
let revealedLineZh = new Set();
let revealedBlanks = new Set();
let preAnswerShown = false;
let activeVocabPopover = null;
let speakingLineIndex = -1;
let isPlayingAll = false;

// Focus timer (session-level)
let timerRemaining = DEFAULT_TIMER_SECONDS;
let timerInterval = null;

// DOM refs
const stageLabelEl = document.getElementById('stageLabel');
const unitSelectEl = document.getElementById('unitSelect');
const studyContainer = document.getElementById('studyContainer');
const quizContainer = document.getElementById('quizContainer');
const mistakesContainer = document.getElementById('mistakesContainer');
const progressContainer = document.getElementById('progressContainer');
const mistakeNavBadge = document.getElementById('mistakeNavBadge');
const timerDisplay = document.getElementById('timerDisplay');
const timerToggleBtn = document.getElementById('timerToggleBtn');
const timerResetBtn = document.getElementById('timerResetBtn');
const themeToggleBtn = document.getElementById('themeToggleBtn');
const toastEl = document.getElementById('toast');

// Modal refs
const importStageModal = document.getElementById('importStageModal');
const stageJsonTextarea = document.getElementById('stageJsonTextarea');
const stageJsonFileInput = document.getElementById('stageJsonFileInput');
const stageImportError = document.getElementById('stageImportError');

/* ==================== Date & Ebbinghaus Helpers ==================== */
function getTodayStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() + days);
  const ny = dt.getFullYear();
  const nm = String(dt.getMonth() + 1).padStart(2, '0');
  const nd = String(dt.getDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

function diffDays(fromDateStr, toDateStr) {
  const [y1, m1, d1] = fromDateStr.split('-').map(Number);
  const [y2, m2, d2] = toDateStr.split('-').map(Number);
  const t1 = new Date(y1, m1 - 1, d1).getTime();
  const t2 = new Date(y2, m2 - 1, d2).getTime();
  return Math.round((t2 - t1) / 86400000);
}

function formatShortDate(dateStr) {
  if (!dateStr) return '—';
  const today = getTodayStr();
  const diff = diffDays(today, dateStr);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff < 0) return `逾期 ${Math.abs(diff)} 天`;
  return dateStr.slice(5);
}

function syncCompletedUnitsToEbbinghaus() {
  if (!state.reviewRecords || typeof state.reviewRecords !== 'object') {
    state.reviewRecords = {};
  }
  const today = getTodayStr();
  let changed = false;
  (state.completedUnits || []).forEach((uid) => {
    if (!state.reviewRecords[uid]) {
      state.reviewRecords[uid] = {
        firstLearnedDate: today,
        stageIndex: 0,
        nextReviewDate: addDays(today, EBBINGHAUS_INTERVALS[0]),
        history: [today]
      };
      changed = true;
    }
  });
  if (changed) saveState();
}

function enrollUnitInEbbinghaus(unitId) {
  const today = getTodayStr();
  if (!state.reviewRecords[unitId]) {
    state.reviewRecords[unitId] = {
      firstLearnedDate: today,
      stageIndex: 0,
      nextReviewDate: addDays(today, EBBINGHAUS_INTERVALS[0]),
      history: [today]
    };
  }
}

function completeEbbinghausReview(unitId) {
  const rec = state.reviewRecords[unitId];
  if (!rec) return null;
  const today = getTodayStr();
  const nextStage = rec.stageIndex + 1;
  rec.history = Array.isArray(rec.history) ? rec.history : [];
  rec.history.push(today);
  rec.stageIndex = nextStage;

  if (nextStage >= EBBINGHAUS_INTERVALS.length) {
    rec.nextReviewDate = null; // All 6 Ebbinghaus rounds mastered
  } else {
    const gap = EBBINGHAUS_INTERVALS[nextStage] - EBBINGHAUS_INTERVALS[nextStage - 1];
    rec.nextReviewDate = addDays(today, Math.max(1, gap));
  }
  saveState();
  return rec;
}

function getDueReviews() {
  if (!stageData?.units) return [];
  const today = getTodayStr();
  const due = [];
  stageData.units.forEach((u) => {
    const rec = state.reviewRecords?.[u.id];
    if (!rec || !rec.nextReviewDate) return;
    const overdueDays = diffDays(rec.nextReviewDate, today);
    if (overdueDays >= 0) {
      due.push({
        unit: u,
        rec,
        overdueDays,
        roundNum: rec.stageIndex + 1,
        intervalDay: EBBINGHAUS_INTERVALS[rec.stageIndex]
      });
    }
  });
  return due.sort((a, b) => b.overdueDays - a.overdueDays);
}

function getNextUnlearnedUnit() {
  if (!stageData?.units) return null;
  return stageData.units.find((u) => !state.completedUnits.includes(u.id)) || null;
}

function buildEbbinghausMarkdown() {
  const today = getTodayStr();
  const lines = [
    `# 艾宾浩斯学习与复习计划（${today}）`,
    '',
    `> 复习曲线：第 1 / 2 / 4 / 7 / 15 / 30 天（共 6 轮巩固）`,
    '',
    '| 单元 | 主题 | 首学日期 | 当前轮次 | 下次复习 | 状态 |',
    '| :--- | :--- | :--- | :--- | :--- | :--- |'
  ];
  (stageData?.units || []).forEach((u) => {
    const rec = state.reviewRecords?.[u.id];
    if (!rec) {
      lines.push(`| ${u.id} | ${u.title} | — | 0/6 | 待首学 | 未开始 |`);
      return;
    }
    const mastered = rec.stageIndex >= EBBINGHAUS_INTERVALS.length || !rec.nextReviewDate;
    const status = mastered
      ? '已长时掌握'
      : diffDays(rec.nextReviewDate, today) >= 0
        ? '今日到期'
        : '计划中';
    lines.push(
      `| ${u.id} | ${u.title} | ${rec.firstLearnedDate} | ${Math.min(rec.stageIndex, 6)}/6 | ${rec.nextReviewDate || '已完成'} | ${status} |`
    );
  });
  return lines.join('\n');
}

/* ==================== Core State & Utils ==================== */
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultProgressState();
    return { ...defaultProgressState(), ...JSON.parse(raw) };
  } catch {
    return defaultProgressState();
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  updateMistakeBadge();
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

let toastTimer = null;
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2600);
}

/* ==================== Speech Synthesis ==================== */
function stopSpeech() {
  isPlayingAll = false;
  speakingLineIndex = -1;
  if ('speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
  studyContainer?.querySelectorAll('.reading-line.speaking').forEach((el) => el.classList.remove('speaking'));
  const playBtn = document.getElementById('playAllReadingBtn');
  if (playBtn) playBtn.textContent = '▶ 整篇连读';
}

function speakText(text, lineIdx = -1, onEnd = null) {
  if (!('speechSynthesis' in window)) {
    showToast('当前浏览器不支持语音朗读');
    return;
  }
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'en-GB';
  utter.rate = state.speechRate || 0.9;
  speakingLineIndex = lineIdx;
  highlightSpeakingLine(lineIdx);

  utter.onend = () => {
    if (onEnd) {
      onEnd();
    } else {
      speakingLineIndex = -1;
      highlightSpeakingLine(-1);
    }
  };
  utter.onerror = () => {
    stopSpeech();
  };
  window.speechSynthesis.speak(utter);
}

function highlightSpeakingLine(idx) {
  studyContainer?.querySelectorAll('.reading-line').forEach((el) => {
    el.classList.toggle('speaking', Number(el.dataset.lineIdx) === idx);
  });
}

function playAllLines(lines, startIdx = 0) {
  if (!lines?.length) return;
  if (!('speechSynthesis' in window)) {
    showToast('当前浏览器不支持语音朗读');
    return;
  }
  isPlayingAll = true;
  const playBtn = document.getElementById('playAllReadingBtn');
  if (playBtn) playBtn.textContent = '⏹ 停止朗读';

  const next = (idx) => {
    if (!isPlayingAll || idx >= lines.length) {
      stopSpeech();
      return;
    }
    speakText(lines[idx].en, idx, () => next(idx + 1));
  };
  next(startIdx);
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const theme = saved || (prefersDark ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  themeToggleBtn.textContent = theme === 'dark' ? '☀' : '☾';
}

themeToggleBtn.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem(THEME_KEY, next);
  themeToggleBtn.textContent = next === 'dark' ? '☀' : '☾';
});

function formatTime(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

function renderTimer() {
  timerDisplay.textContent = formatTime(timerRemaining);
  timerToggleBtn.textContent = timerInterval ? '暂停' : '开始';
}

timerToggleBtn.addEventListener('click', () => {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  } else {
    timerInterval = setInterval(() => {
      if (timerRemaining > 0) {
        timerRemaining -= 1;
        state.studySeconds += 1;
        if (state.studySeconds % 15 === 0) saveState();
        renderTimer();
      } else {
        clearInterval(timerInterval);
        timerInterval = null;
        saveState();
        renderTimer();
        showToast('30 分钟专注完成！休息一下吧');
      }
    }, 1000);
  }
  renderTimer();
});

timerResetBtn.addEventListener('click', () => {
  clearInterval(timerInterval);
  timerInterval = null;
  timerRemaining = DEFAULT_TIMER_SECONDS;
  renderTimer();
});

function getCurrentUnit() {
  if (!stageData?.units?.length) return null;
  return stageData.units.find((u) => u.id === state.currentUnitId) || stageData.units[0];
}

function validateStagePayload(data) {
  if (!data || typeof data !== 'object') return '根节点必须是 JSON 对象';
  if (!data.stageId || !data.title || !Array.isArray(data.units) || data.units.length === 0) {
    return '缺少 stageId、title 或非空 units 数组';
  }
  for (let i = 0; i < data.units.length; i += 1) {
    const u = data.units[i];
    if (!u.id || !u.title || !Array.isArray(u.vocab) || !Array.isArray(u.grammarAnchors) || !Array.isArray(u.quizzes)) {
      return `第 ${i + 1} 个单元缺少必填字段（id/title/vocab/grammarAnchors/quizzes）`;
    }
    if (u.reading && (!Array.isArray(u.reading.lines) || u.reading.lines.length === 0)) {
      return `单元 ${u.id} 的 reading.lines 必须为非空数组`;
    }
    for (const q of u.quizzes) {
      if (!q.id || !q.stem || !q.analysis) {
        return `单元 ${u.id} 中存在缺少 id/stem/analysis 的题目`;
      }
      const qType = q.type || 'mcq';
      if (qType === 'mcq') {
        if (!Array.isArray(q.options) || q.options.length !== 4 || typeof q.answerIndex !== 'number' || q.answerIndex < 0 || q.answerIndex > 3) {
          return `单元 ${u.id} 选择题 ${q.id} 需包含 4 个 options 与合法 answerIndex`;
        }
      } else if (qType === 'tfng') {
        if (!Array.isArray(q.options) || q.options.length !== 3 || typeof q.answerIndex !== 'number' || q.answerIndex < 0 || q.answerIndex > 2) {
          return `单元 ${u.id} 判断题 ${q.id} 需包含 3 个 options 与合法 answerIndex`;
        }
      } else if (qType === 'fill') {
        if (!Array.isArray(q.acceptableAnswers) || q.acceptableAnswers.length === 0) {
          return `单元 ${u.id} 填空题 ${q.id} 需包含非空 acceptableAnswers 数组`;
        }
      } else if (qType === 'order') {
        if (!Array.isArray(q.tokens) || q.tokens.length < 2 || typeof q.answerSentence !== 'string' || !q.answerSentence.trim()) {
          return `单元 ${u.id} 连词成句 ${q.id} 需包含 tokens 与 answerSentence`;
        }
      } else {
        return `单元 ${u.id} 题目 ${q.id} 的题型 ${qType} 不受支持`;
      }
    }
  }
  return null;
}

async function loadInitialData() {
  const manifestRes = await fetch('./data/manifest-data.json', { cache: 'no-cache' });
  manifestData = await manifestRes.json();

  const customRaw = localStorage.getItem(CUSTOM_STAGE_KEY);
  if (customRaw) {
    try {
      const parsed = JSON.parse(customRaw);
      if (!validateStagePayload(parsed)) {
        stageData = parsed;
      }
    } catch {
      localStorage.removeItem(CUSTOM_STAGE_KEY);
    }
  }

  if (!stageData) {
    const activeStage = manifestData.stages.find((s) => s.status === 'active') || manifestData.stages[0];
    const stageRes = await fetch(activeStage.dataUrl, { cache: 'no-cache' });
    stageData = await stageRes.json();
  }

  if (!stageData.units.some((u) => u.id === state.currentUnitId)) {
    state.currentUnitId = stageData.units[0].id;
  }

  syncCompletedUnitsToEbbinghaus();
  populateUnitSelect();
  switchTab(state.activeTab, false);
  renderAll();
}

function populateUnitSelect() {
  const isCustom = Boolean(localStorage.getItem(CUSTOM_STAGE_KEY));
  const verTag = stageData.version ? ` · v${stageData.version}` : '';
  stageLabelEl.textContent = `${stageData.stageId.toUpperCase()} · ${stageData.units.length} 单元${verTag}${isCustom ? ' (自定义库)' : ''}`;
  const today = getTodayStr();
  unitSelectEl.innerHTML = stageData.units
    .map((u) => {
      const rec = state.reviewRecords?.[u.id];
      let prefix = '';
      if (rec?.nextReviewDate && diffDays(rec.nextReviewDate, today) >= 0) prefix = '⏰ ';
      else if (state.completedUnits.includes(u.id)) prefix = '✓ ';
      return `<option value="${escapeHtml(u.id)}" ${u.id === state.currentUnitId ? 'selected' : ''}>${prefix}${escapeHtml(u.id)} · ${escapeHtml(u.title)}</option>`;
    })
    .join('');
}

function resetUnitViewEphemeralState() {
  stopSpeech();
  revealedVocabKeys.clear();
  revealedLineZh.clear();
  revealedBlanks.clear();
  preAnswerShown = false;
  activeVocabPopover = null;
}

unitSelectEl.addEventListener('change', (e) => {
  state.currentUnitId = e.target.value;
  resetUnitViewEphemeralState();
  saveState();
  renderStudy();
  renderQuiz();
});

function switchTab(tab, persist = true) {
  if (tab !== 'study') stopSpeech();
  state.activeTab = tab;
  if (persist) saveState();

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.dataset.panel === tab);
  });

  if (tab === 'study') renderStudy();
  if (tab === 'quiz') renderQuiz();
  if (tab === 'mistakes') renderMistakes();
  if (tab === 'progress') renderProgress();
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

function updateMistakeBadge() {
  const pendingCount = state.mistakes.filter((m) => m.status !== 'mastered').length;
  mistakeNavBadge.textContent = String(pendingCount);
  mistakeNavBadge.classList.toggle('hidden', pendingCount === 0);
}

function renderAll() {
  populateUnitSelect();
  updateMistakeBadge();
  renderTimer();
  renderStudy();
  renderQuiz();
  renderMistakes();
  renderProgress();
}

/* ==================== TAB 1: 今日学习 ==================== */
function renderEbbinghausBanner() {
  const dueList = getDueReviews();
  const nextNew = getNextUnlearnedUnit();

  if (dueList.length === 0) {
    return `
      <div class="card eb-banner all-clear" style="padding:12px 14px;">
        <div class="section-header" style="margin-bottom:0;">
          <div>
            <strong style="font-size:14px;">✅ 今日艾宾浩斯复习已清零</strong>
            <div class="muted-text" style="font-size:12px;">
              ${nextNew ? `建议今日新学：${escapeHtml(nextNew.id)} · ${escapeHtml(nextNew.title)}` : '本阶段 15 单元已全部首学完成！'}
            </div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" id="openEbPlanBtn">复习计划</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="card eb-banner" style="padding:14px;">
      <div class="section-header" style="margin-bottom:4px;">
        <div>
          <strong style="font-size:15px;">📅 今日艾宾浩斯待复习 (${dueList.length})</strong>
          <div class="muted-text" style="font-size:12px;">遵循 1/2/4/7/15/30 天抗遗忘曲线，建议先挖空/遮词复习再打卡。</div>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" id="openEbPlanBtn">全部计划</button>
      </div>
      <div class="eb-due-list">
        ${dueList
          .slice(0, 4)
          .map(
            (item) => `
            <div class="eb-due-item">
              <div class="eb-due-info">
                <div class="eb-due-title">${escapeHtml(item.unit.id)} · ${escapeHtml(item.unit.title)}</div>
                <div class="eb-due-meta">
                  第 ${item.roundNum}/6 轮 (+${item.intervalDay}天)${item.overdueDays > 0 ? ` · <span style="color:var(--danger);font-weight:700;">已逾期 ${item.overdueDays} 天</span>` : ' · 今日到期'}
                </div>
              </div>
              <div class="btn-row" style="gap:6px;">
                <button type="button" class="btn btn-secondary btn-sm" data-eb-go="${escapeHtml(item.unit.id)}">去复习</button>
                <button type="button" class="btn btn-primary btn-sm" data-eb-done="${escapeHtml(item.unit.id)}">✓ 打卡</button>
              </div>
            </div>
          `
          )
          .join('')}
        ${dueList.length > 4 ? `<div class="muted-text" style="font-size:12px;text-align:center;">还有 ${dueList.length - 4} 个待复习单元，点右上角「全部计划」查看</div>` : ''}
      </div>
    </div>
  `;
}

function renderReadingLineHtml(unit, line, lineIdx) {
  const rawEn = line.en || '';

  if (state.readingMode === 'cloze') {
    const targets = (line.blankWords && line.blankWords.length)
      ? line.blankWords
      : unit.vocab.map((v) => v.word);
    const validTargets = [...new Set(targets.filter(Boolean))].sort((a, b) => b.length - a.length);
    if (!validTargets.length) return escapeHtml(rawEn);

    const pattern = new RegExp(`\\b(${validTargets.map(escapeRegex).join('|')})\\b`, 'gi');
    let blankCounter = 0;
    let lastIndex = 0;
    let out = '';
    let match;

    while ((match = pattern.exec(rawEn)) !== null) {
      out += escapeHtml(rawEn.slice(lastIndex, match.index));
      const blankKey = `${unit.id}-${lineIdx}-${blankCounter}`;
      blankCounter += 1;
      const revealed = revealedBlanks.has(blankKey);
      out += `<button type="button" class="cloze-blank ${revealed ? 'revealed' : ''}" data-blank-key="${escapeHtml(blankKey)}">${escapeHtml(match[0])}</button>`;
      lastIndex = pattern.lastIndex;
    }
    out += escapeHtml(rawEn.slice(lastIndex));
    return out;
  }

  const vocabMap = new Map();
  unit.vocab.forEach((v, idx) => {
    const base = v.word.toLowerCase();
    vocabMap.set(base, idx);
    if (!base.endsWith('s')) vocabMap.set(`${base}s`, idx);
    if (base.endsWith('s') || base.endsWith('sh') || base.endsWith('ch')) vocabMap.set(`${base}es`, idx);
  });
  const tokens = [...vocabMap.keys()].sort((a, b) => b.length - a.length);
  if (!tokens.length) return escapeHtml(rawEn);

  const pattern = new RegExp(`\\b(${tokens.map(escapeRegex).join('|')})\\b`, 'gi');
  let lastIndex = 0;
  let out = '';
  let match;

  while ((match = pattern.exec(rawEn)) !== null) {
    out += escapeHtml(rawEn.slice(lastIndex, match.index));
    const vIdx = vocabMap.get(match[0].toLowerCase());
    if (vIdx !== undefined) {
      out += `<span class="vocab-highlight" data-vocab-pop="${vIdx}">${escapeHtml(match[0])}</span>`;
    } else {
      out += escapeHtml(match[0]);
    }
    lastIndex = pattern.lastIndex;
  }
  out += escapeHtml(rawEn.slice(lastIndex));
  return out;
}

function renderReadingSection(unit) {
  const reading = unit.reading;
  if (!reading) {
    return `<div class="card empty-state">当前导入的阶段数据未包含本单元课文，请切换到「核心词汇」或「语法考点」学习。</div>`;
  }

  const speedLabel = state.speechRate <= 0.8 ? '0.8x 慢速' : '1.0x 常速';
  const popVocab = activeVocabPopover !== null ? unit.vocab[activeVocabPopover] : null;

  return `
    <div class="card">
      <div class="section-header" style="margin-bottom:4px;">
        <div>
          <h3 class="section-title">${escapeHtml(reading.lessonTitle || unit.title)}</h3>
          ${reading.scene ? `<p class="reading-scene">场景：${escapeHtml(reading.scene)}</p>` : ''}
        </div>
        <span class="pill pill-neutral">${reading.lines.length} 句</span>
      </div>

      ${
        reading.preQuestion
          ? `
            <div class="pre-question-box" id="preQuestionBox">
              <div><strong>🤔 读前思考：</strong>${escapeHtml(reading.preQuestion)} <span class="muted-text" style="font-size:12px;">(${preAnswerShown ? '点击收起' : '点击核对参考答案'})</span></div>
              ${preAnswerShown && reading.preAnswer ? `<div class="pre-question-answer">参考答案：${escapeHtml(reading.preAnswer)}</div>` : ''}
            </div>
          `
          : ''
      }

      <div class="reading-controls">
        <div class="mode-pills" role="tablist" aria-label="阅读模式">
          <button type="button" class="mode-pill ${state.readingMode === 'en' ? 'active' : ''}" data-rmode="en">纯英文</button>
          <button type="button" class="mode-pill ${state.readingMode === 'bilingual' ? 'active' : ''}" data-rmode="bilingual">双语</button>
          <button type="button" class="mode-pill ${state.readingMode === 'cloze' ? 'active' : ''}" data-rmode="cloze">挖空背诵</button>
        </div>
        <div class="audio-controls">
          <button type="button" class="btn btn-secondary btn-sm" id="toggleSpeechRateBtn">${speedLabel}</button>
          <button type="button" class="btn btn-primary btn-sm" id="playAllReadingBtn">${isPlayingAll ? '⏹ 停止朗读' : '▶ 整篇连读'}</button>
        </div>
      </div>

      ${
        state.readingMode === 'cloze'
          ? `
            <div class="btn-row" style="margin-bottom:10px;">
              <span class="muted-text" style="font-size:12px;flex:1;">点击横线揭晓挖空词（结合 00015 完形/填词思路）</span>
              <button type="button" class="btn btn-ghost btn-sm" id="resetClozeBtn">重置挖空</button>
            </div>
          `
          : `<p class="muted-text" style="font-size:12px;margin:0 0 10px;">虚线标出的核心词可点击查看释义与 00015 词频；点 🔊 单句跟读。</p>`
      }

      ${
        popVocab
          ? `
            <div class="vocab-popover" id="vocabPopover">
              <div class="vocab-popover-top">
                <div class="vocab-word-group">
                  <span class="vocab-word" style="font-size:16px;">${escapeHtml(popVocab.word)}</span>
                  <span class="vocab-phonetic">${escapeHtml(popVocab.phonetic)}</span>
                  <span class="vocab-pos">${escapeHtml(popVocab.pos)}</span>
                </div>
                <button type="button" class="line-icon-btn" id="closeVocabPopoverBtn" aria-label="关闭词卡">✕</button>
              </div>
              <div style="margin-top:6px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span style="font-size:14px;font-weight:600;">${escapeHtml(popVocab.meaning)}</span>
                <span class="pill pill-exam">${escapeHtml(popVocab.examTag)}</span>
              </div>
            </div>
          `
          : ''
      }

      <div class="reading-lines" style="margin-top:10px;">
        ${reading.lines
          .map((line, idx) => {
            const lineKey = `${unit.id}-${idx}`;
            const showZh = state.readingMode === 'bilingual' || revealedLineZh.has(lineKey);
            return `
              <div class="reading-line ${speakingLineIndex === idx ? 'speaking' : ''}" data-line-idx="${idx}">
                <div class="reading-line-top">
                  <div class="reading-line-body">
                    ${line.speaker ? `<span class="reading-speaker">${escapeHtml(line.speaker)}</span>` : ''}
                    <p class="reading-en">${renderReadingLineHtml(unit, line, idx)}</p>
                    ${showZh ? `<p class="reading-zh">${escapeHtml(line.zh)}</p>` : ''}
                    ${line.note ? `<div class="reading-note">💡 ${escapeHtml(line.note)}</div>` : ''}
                  </div>
                  <div class="line-actions">
                    <button type="button" class="line-icon-btn" data-speak-line="${idx}" title="朗读本句" aria-label="朗读本句">🔊</button>
                    ${
                      state.readingMode !== 'bilingual'
                        ? `<button type="button" class="line-icon-btn ${showZh ? 'active' : ''}" data-toggle-zh="${escapeHtml(lineKey)}" title="显示/隐藏中文">译</button>`
                        : ''
                    }
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

function renderVocabSection(unit) {
  return `
    <div class="card">
      <div class="section-header">
        <h3 class="section-title">核心高频词 (${unit.vocab.length})</h3>
        <button type="button" class="btn btn-secondary btn-sm" id="toggleVocabMaskBtn">
          ${state.maskVocab ? '显示全部释义' : '遮盖释义自测'}
        </button>
      </div>
      <div class="vocab-list">
        ${unit.vocab
          .map((v, idx) => {
            const key = `${unit.id}-${idx}`;
            const masked = state.maskVocab && !revealedVocabKeys.has(key);
            return `
              <div class="vocab-item" data-vocab-key="${escapeHtml(key)}">
                <div class="vocab-top">
                  <div class="vocab-word-group">
                    <span class="vocab-word">${escapeHtml(v.word)}</span>
                    <span class="vocab-phonetic">${escapeHtml(v.phonetic)}</span>
                    <span class="vocab-pos">${escapeHtml(v.pos)}</span>
                  </div>
                  <div style="display:flex;align-items:center;gap:6px;">
                    <span class="pill pill-exam">${escapeHtml(v.examTag)}</span>
                    <button type="button" class="line-icon-btn" data-speak-word="${escapeHtml(v.word)}" title="朗读单词" aria-label="朗读单词">🔊</button>
                  </div>
                </div>
                <div class="vocab-meaning ${masked ? 'masked' : ''}">${escapeHtml(v.meaning)}</div>
              </div>
            `;
          })
          .join('')}
      </div>
    </div>
  `;
}

function renderGrammarSection(unit) {
  return `
    <div class="card">
      <div class="section-header">
        <h3 class="section-title">语法锚点 × 00015 考点映射</h3>
      </div>
      ${unit.grammarAnchors
        .map(
          (g) => `
          <div class="grammar-card">
            <h4 class="grammar-point">${escapeHtml(g.point)}</h4>
            <p class="grammar-exp">${escapeHtml(g.explanation)}</p>
            <div class="exam-link-box">🎯 自考 00015 映射：${escapeHtml(g.exam00015Link)}</div>
          </div>
        `
        )
        .join('')}
    </div>
  `;
}

function renderStudy() {
  const unit = getCurrentUnit();
  if (!unit) return;
  const isDone = state.completedUnits.includes(unit.id);
  const rec = state.reviewRecords?.[unit.id];
  const today = getTodayStr();
  const isDueToday = Boolean(rec?.nextReviewDate && diffDays(rec.nextReviewDate, today) >= 0);
  const hasReading = Boolean(unit.reading?.lines?.length);
  const activeSubTab = (!hasReading && state.studySubTab === 'reading') ? 'vocab' : (state.studySubTab || 'reading');

  let subContentHtml = '';
  if (activeSubTab === 'reading') subContentHtml = renderReadingSection(unit);
  else if (activeSubTab === 'vocab') subContentHtml = renderVocabSection(unit);
  else subContentHtml = renderGrammarSection(unit);

  studyContainer.innerHTML = `
    ${renderEbbinghausBanner()}

    <div class="card unit-hero">
      <div class="hero-top">
        <span class="pill pill-light">${escapeHtml(unit.id)}</span>
        <span class="pill pill-light">
          ${rec ? (rec.nextReviewDate ? `艾宾浩斯 ${rec.stageIndex}/6 · 下次 ${escapeHtml(formatShortDate(rec.nextReviewDate))}` : '艾宾浩斯 6/6 已掌握') : `预计 ${escapeHtml(unit.estimatedMinutes)} 分钟`}
        </span>
      </div>
      <h2 style="margin:0;font-size:20px;">${escapeHtml(unit.title)}</h2>
      <p class="muted-text">${escapeHtml(stageData.title)}</p>
      <div class="btn-row" style="margin-top:14px;">
        <button type="button" class="btn btn-sm ${isDone ? 'btn-accent' : 'btn-secondary'}" id="toggleUnitDoneBtn">
          ${isDone ? '✓ 已完成首学' : '标记已学 · 加入复习计划'}
        </button>
        ${
          isDueToday
            ? `<button type="button" class="btn btn-sm btn-primary" id="heroCompleteReviewBtn">✓ 完成第 ${rec.stageIndex + 1} 轮复习</button>`
            : ''
        }
        <button type="button" class="btn btn-sm btn-accent" id="goQuizBtn">随堂小测 (${unit.quizzes.length}题) →</button>
      </div>
    </div>

    <div class="study-subtabs" role="tablist" aria-label="今日学习模块">
      <button type="button" class="subtab-btn ${activeSubTab === 'reading' ? 'active' : ''}" data-subtab="reading">📖 课文精读</button>
      <button type="button" class="subtab-btn ${activeSubTab === 'vocab' ? 'active' : ''}" data-subtab="vocab">🔤 核心词汇 (${unit.vocab.length})</button>
      <button type="button" class="subtab-btn ${activeSubTab === 'grammar' ? 'active' : ''}" data-subtab="grammar">🎯 语法考点 (${unit.grammarAnchors.length})</button>
    </div>

    ${subContentHtml}
  `;

  // Ebbinghaus banner actions
  document.getElementById('openEbPlanBtn')?.addEventListener('click', () => switchTab('progress'));

  studyContainer.querySelectorAll('[data-eb-go]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.currentUnitId = btn.dataset.ebGo;
      state.studySubTab = 'reading';
      state.readingMode = 'cloze';
      resetUnitViewEphemeralState();
      saveState();
      populateUnitSelect();
      renderStudy();
      showToast(`已切到 ${state.currentUnitId} 挖空复习模式`);
    });
  });

  studyContainer.querySelectorAll('[data-eb-done]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const uid = btn.dataset.ebDone;
      const updated = completeEbbinghausReview(uid);
      populateUnitSelect();
      renderStudy();
      if (updated?.nextReviewDate) {
        showToast(`${uid} 第 ${updated.stageIndex} 轮打卡完成！下次复习：${formatShortDate(updated.nextReviewDate)}`);
      } else {
        showToast(`🎉 ${uid} 已完成全部 6 轮艾宾浩斯复习！`);
      }
    });
  });

  document.getElementById('heroCompleteReviewBtn')?.addEventListener('click', () => {
    const updated = completeEbbinghausReview(unit.id);
    populateUnitSelect();
    renderStudy();
    if (updated?.nextReviewDate) {
      showToast(`${unit.id} 第 ${updated.stageIndex} 轮打卡完成！下次复习：${formatShortDate(updated.nextReviewDate)}`);
    } else {
      showToast(`🎉 ${unit.id} 已完成全部 6 轮艾宾浩斯复习！`);
    }
  });

  document.getElementById('toggleUnitDoneBtn').addEventListener('click', () => {
    if (state.completedUnits.includes(unit.id)) {
      state.completedUnits = state.completedUnits.filter((id) => id !== unit.id);
      delete state.reviewRecords[unit.id];
      showToast('已取消首学标记并移出复习计划');
    } else {
      state.completedUnits.push(unit.id);
      enrollUnitInEbbinghaus(unit.id);
      showToast(`已完成 ${unit.id}！已加入艾宾浩斯计划（明天第1轮复习）`);
    }
    saveState();
    populateUnitSelect();
    renderStudy();
  });

  document.getElementById('goQuizBtn').addEventListener('click', () => switchTab('quiz'));

  studyContainer.querySelectorAll('[data-subtab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.subtab !== 'reading') stopSpeech();
      state.studySubTab = btn.dataset.subtab;
      saveState();
      renderStudy();
    });
  });

  // Reading events
  document.getElementById('preQuestionBox')?.addEventListener('click', () => {
    preAnswerShown = !preAnswerShown;
    renderStudy();
  });

  studyContainer.querySelectorAll('[data-rmode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.readingMode = btn.dataset.rmode;
      activeVocabPopover = null;
      saveState();
      renderStudy();
    });
  });

  document.getElementById('toggleSpeechRateBtn')?.addEventListener('click', () => {
    state.speechRate = state.speechRate <= 0.8 ? 1.0 : 0.78;
    saveState();
    renderStudy();
    showToast(`朗读语速已切换为 ${state.speechRate <= 0.8 ? '0.8x 慢速' : '1.0x 常速'}`);
  });

  document.getElementById('playAllReadingBtn')?.addEventListener('click', () => {
    if (isPlayingAll) {
      stopSpeech();
    } else if (unit.reading?.lines) {
      playAllLines(unit.reading.lines, 0);
    }
  });

  document.getElementById('resetClozeBtn')?.addEventListener('click', () => {
    revealedBlanks.clear();
    renderStudy();
    showToast('已重置全部挖空');
  });

  document.getElementById('closeVocabPopoverBtn')?.addEventListener('click', () => {
    activeVocabPopover = null;
    renderStudy();
  });

  studyContainer.querySelectorAll('[data-speak-line]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(btn.dataset.speakLine);
      isPlayingAll = false;
      const playBtn = document.getElementById('playAllReadingBtn');
      if (playBtn) playBtn.textContent = '▶ 整篇连读';
      if (unit.reading?.lines?.[idx]) {
        speakText(unit.reading.lines[idx].en, idx);
      }
    });
  });

  studyContainer.querySelectorAll('[data-toggle-zh]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = btn.dataset.toggleZh;
      if (revealedLineZh.has(key)) revealedLineZh.delete(key);
      else revealedLineZh.add(key);
      renderStudy();
    });
  });

  studyContainer.querySelectorAll('[data-blank-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.blankKey;
      if (revealedBlanks.has(key)) revealedBlanks.delete(key);
      else revealedBlanks.add(key);
      renderStudy();
    });
  });

  studyContainer.querySelectorAll('[data-vocab-pop]').forEach((el) => {
    el.addEventListener('click', () => {
      const idx = Number(el.dataset.vocabPop);
      activeVocabPopover = activeVocabPopover === idx ? null : idx;
      renderStudy();
    });
  });

  // Vocab events
  document.getElementById('toggleVocabMaskBtn')?.addEventListener('click', () => {
    state.maskVocab = !state.maskVocab;
    revealedVocabKeys.clear();
    saveState();
    renderStudy();
  });

  studyContainer.querySelectorAll('[data-speak-word]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      speakText(btn.dataset.speakWord, -1);
    });
  });

  studyContainer.querySelectorAll('.vocab-item').forEach((el) => {
    el.addEventListener('click', () => {
      if (!state.maskVocab) return;
      const key = el.dataset.vocabKey;
      if (revealedVocabKeys.has(key)) revealedVocabKeys.delete(key);
      else revealedVocabKeys.add(key);
      renderStudy();
    });
  });
}

/* ==================== TAB 2: 随堂小测 ==================== */
function getQuizType(quiz) {
  return quiz?.type || 'mcq';
}

function normalizeFillText(str) {
  return String(str ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeOrderText(str) {
  return String(str ?? '')
    .trim()
    .replace(/[.,?!]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function getDefaultAttempt(existing) {
  return {
    selectedIndex: null,
    textInput: '',
    selectedTokenIndices: [],
    submitted: false,
    isCorrect: false,
    hintShown: false,
    ...(existing || {})
  };
}

function canSubmitQuiz(quiz, attempt) {
  const qType = getQuizType(quiz);
  if (qType === 'mcq' || qType === 'tfng') {
    return attempt.selectedIndex !== null && attempt.selectedIndex !== undefined;
  }
  if (qType === 'fill') {
    return Boolean((attempt.textInput || '').trim());
  }
  if (qType === 'order') {
    return Array.isArray(attempt.selectedTokenIndices) && attempt.selectedTokenIndices.length === quiz.tokens.length;
  }
  return false;
}

function evaluateQuizAttempt(quiz, attempt) {
  const qType = getQuizType(quiz);
  if (qType === 'mcq' || qType === 'tfng') {
    return attempt.selectedIndex === quiz.answerIndex;
  }
  if (qType === 'fill') {
    const userVal = normalizeFillText(attempt.textInput);
    return (quiz.acceptableAnswers || []).some((ans) => normalizeFillText(ans) === userVal);
  }
  if (qType === 'order') {
    const assembled = (attempt.selectedTokenIndices || []).map((idx) => quiz.tokens[idx]).join(' ');
    return normalizeOrderText(assembled) === normalizeOrderText(quiz.answerSentence);
  }
  return false;
}

function formatAttemptSummary(quiz, attempt) {
  const qType = getQuizType(quiz);
  if (qType === 'mcq') {
    return {
      userAnswerText: `${LETTERS[attempt.selectedIndex] || '?'}. ${quiz.options?.[attempt.selectedIndex] ?? ''}`,
      correctAnswerText: `${LETTERS[quiz.answerIndex] || '?'}. ${quiz.options?.[quiz.answerIndex] ?? ''}`
    };
  }
  if (qType === 'tfng') {
    return {
      userAnswerText: quiz.options?.[attempt.selectedIndex] ?? '',
      correctAnswerText: quiz.options?.[quiz.answerIndex] ?? ''
    };
  }
  if (qType === 'fill') {
    return {
      userAnswerText: (attempt.textInput || '').trim() || '（未作答）',
      correctAnswerText: (quiz.acceptableAnswers || []).join(' / ')
    };
  }
  const assembled = (attempt.selectedTokenIndices || []).map((idx) => quiz.tokens[idx]).join(' ');
  return {
    userAnswerText: assembled || '（未拼句）',
    correctAnswerText: quiz.answerSentence || ''
  };
}

function logMistakeFromQuiz(unit, quiz, attempt) {
  const qType = getQuizType(quiz);
  const { userAnswerText, correctAnswerText } = formatAttemptSummary(quiz, attempt);
  const existingIdx = state.mistakes.findIndex((m) => m.id === quiz.id);
  const record = {
    id: quiz.id,
    type: qType,
    unitId: unit.id,
    unitTitle: unit.title,
    stem: quiz.stem,
    options: quiz.options || null,
    userIndex: attempt.selectedIndex ?? null,
    answerIndex: quiz.answerIndex ?? null,
    userAnswerText,
    correctAnswerText,
    analysis: quiz.analysis,
    status: 'pending',
    updatedAt: new Date().toISOString()
  };
  if (existingIdx >= 0) {
    state.mistakes[existingIdx] = record;
  } else {
    state.mistakes.unshift(record);
  }
}

function renderQuizBody(quiz, attempt) {
  const qType = getQuizType(quiz);
  const qidEsc = escapeHtml(quiz.id);

  if (qType === 'mcq') {
    return `
      <div class="options-list">
        ${quiz.options
          .map((opt, oIdx) => {
            let cls = 'option-btn';
            if (attempt.submitted) {
              if (oIdx === quiz.answerIndex) cls += ' correct';
              else if (oIdx === attempt.selectedIndex && oIdx !== quiz.answerIndex) cls += ' wrong';
            } else if (oIdx === attempt.selectedIndex) {
              cls += ' selected';
            }
            return `
              <button type="button" class="${cls}" data-action="select" data-quiz-id="${qidEsc}" data-opt-idx="${oIdx}" ${attempt.submitted ? 'disabled' : ''}>
                <span class="option-letter">${LETTERS[oIdx]}</span>
                <span>${escapeHtml(opt)}</span>
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  }

  if (qType === 'tfng') {
    return `
      <div class="tfng-grid">
        ${quiz.options
          .map((opt, oIdx) => {
            let cls = 'tfng-btn';
            if (attempt.submitted) {
              if (oIdx === quiz.answerIndex) cls += ' correct';
              else if (oIdx === attempt.selectedIndex && oIdx !== quiz.answerIndex) cls += ' wrong';
            } else if (oIdx === attempt.selectedIndex) {
              cls += ' selected';
            }
            const parts = String(opt).match(/^(.+?)\s*[（(](.+?)[)）]$/);
            const labelHtml = parts
              ? `<span>${escapeHtml(parts[1])}</span><span style="font-size:11px;font-weight:500;opacity:0.85;">${escapeHtml(parts[2])}</span>`
              : `<span>${escapeHtml(opt)}</span>`;
            return `
              <button type="button" class="${cls}" data-action="select" data-quiz-id="${qidEsc}" data-opt-idx="${oIdx}" ${attempt.submitted ? 'disabled' : ''}>
                ${labelHtml}
              </button>
            `;
          })
          .join('')}
      </div>
    `;
  }

  if (qType === 'fill') {
    let inputCls = 'fill-input';
    if (attempt.submitted) inputCls += attempt.isCorrect ? ' correct' : ' wrong';
    return `
      <div class="fill-wrap">
        <input
          type="text"
          class="${inputCls}"
          data-fill-input="${qidEsc}"
          value="${escapeHtml(attempt.textInput || '')}"
          placeholder="${escapeHtml(quiz.placeholder || '请输入英文单词或词形变化...')}"
          autocomplete="off"
          autocapitalize="none"
          spellcheck="false"
          ${attempt.submitted ? 'disabled' : ''}
        />
        ${
          attempt.submitted && !attempt.isCorrect
            ? `<div class="fill-answer-bar">标准答案：${escapeHtml((quiz.acceptableAnswers || []).join(' / '))}</div>`
            : ''
        }
      </div>
    `;
  }

  // order: tap-to-order word chips
  const chosen = Array.isArray(attempt.selectedTokenIndices) ? attempt.selectedTokenIndices : [];
  let zoneCls = 'order-zone';
  if (attempt.submitted) zoneCls += attempt.isCorrect ? ' correct' : ' wrong';
  return `
    ${quiz.zhPrompt ? `<p class="order-zh">中文提示：${escapeHtml(quiz.zhPrompt)}</p>` : ''}
    <div class="${zoneCls}">
      ${
        chosen.length === 0
          ? `<span class="muted-text" style="font-size:13px;margin:0;">依次点击下方词块拼出完整句子</span>`
          : chosen
              .map(
                (tokIdx, pos) => `
                <button type="button" class="order-chip placed" data-action="remove-token" data-quiz-id="${qidEsc}" data-pos="${pos}" ${attempt.submitted ? 'disabled' : ''}>
                  ${escapeHtml(quiz.tokens[tokIdx])}
                </button>
              `
              )
              .join('')
      }
    </div>
    <div class="order-bank">
      ${quiz.tokens
        .map((tok, tokIdx) => {
          const isUsed = chosen.includes(tokIdx);
          return `
            <button type="button" class="order-chip ${isUsed ? 'used' : ''}" data-action="add-token" data-quiz-id="${qidEsc}" data-token-idx="${tokIdx}" ${isUsed || attempt.submitted ? 'disabled' : ''}>
              ${escapeHtml(tok)}
            </button>
          `;
        })
        .join('')}
    </div>
    ${
      attempt.submitted && !attempt.isCorrect
        ? `<div class="fill-answer-bar" style="margin:-4px 0 12px;">参考句型：${escapeHtml(quiz.answerSentence)}</div>`
        : ''
    }
  `;
}

function submitQuizById(unit, qid) {
  const quiz = unit.quizzes.find((q) => q.id === qid);
  if (!quiz) return;
  const cur = getDefaultAttempt(state.quizAttempts[qid]);
  if (cur.submitted || !canSubmitQuiz(quiz, cur)) return;

  cur.submitted = true;
  cur.isCorrect = evaluateQuizAttempt(quiz, cur);
  if (!cur.isCorrect) {
    logMistakeFromQuiz(unit, quiz, cur);
    showToast('答错了，已自动收入错题本');
  } else {
    showToast('回答正确！继续保持');
  }
  state.quizAttempts[qid] = cur;
  saveState();
  renderQuiz();
}

function renderQuiz() {
  const unit = getCurrentUnit();
  if (!unit) return;

  const submittedCount = unit.quizzes.filter((q) => state.quizAttempts[q.id]?.submitted).length;
  const correctCount = unit.quizzes.filter((q) => state.quizAttempts[q.id]?.isCorrect).length;

  quizContainer.innerHTML = `
    <div class="card">
      <div class="section-header" style="margin-bottom:4px;">
        <div>
          <h2 class="section-title">${escapeHtml(unit.id)} 随堂小测（00015 多题型）</h2>
          <p class="muted-text">覆盖四选一、阅读判断 T/F/NG、完形补文填空与连词成句；先想思路，提交后再看错因。</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="resetUnitQuizBtn">重做本单元</button>
      </div>
      <div class="btn-row" style="margin-top:10px;">
        <span class="pill pill-neutral">已提交 ${submittedCount} / ${unit.quizzes.length}</span>
        <span class="pill pill-success">答对 ${correctCount} 题</span>
      </div>
    </div>

    ${unit.quizzes
      .map((quiz, qIdx) => {
        const qType = getQuizType(quiz);
        const typeLabel = QUIZ_TYPE_META[qType]?.label || '随堂测';
        const attempt = getDefaultAttempt(state.quizAttempts[quiz.id]);
        const ready = canSubmitQuiz(quiz, attempt);

        return `
          <div class="card" data-quiz-id="${escapeHtml(quiz.id)}">
            <div class="section-header" style="margin-bottom:4px;">
              <div class="quiz-meta-left">
                <span class="pill pill-neutral">第 ${qIdx + 1}/${unit.quizzes.length} 题</span>
                <span class="pill pill-type">${escapeHtml(typeLabel)}</span>
              </div>
              ${
                attempt.submitted
                  ? `<span class="pill ${attempt.isCorrect ? 'pill-success' : 'pill-danger'}">${attempt.isCorrect ? '回答正确' : '已记入错题本'}</span>`
                  : ''
              }
            </div>
            <p class="quiz-stem">${escapeHtml(quiz.stem)}</p>
            ${renderQuizBody(quiz, attempt)}

            <div class="btn-row">
              <button type="button" class="btn btn-secondary btn-sm" data-action="hint" data-quiz-id="${escapeHtml(quiz.id)}">
                💡 ${attempt.hintShown ? '收起思路提示' : '思路提示'}
              </button>
              ${
                qType === 'order' && !attempt.submitted && attempt.selectedTokenIndices.length > 0
                  ? `<button type="button" class="btn btn-ghost btn-sm" data-action="clear-order" data-quiz-id="${escapeHtml(quiz.id)}">清空重排</button>`
                  : ''
              }
              ${
                !attempt.submitted
                  ? `<button type="button" class="btn btn-primary btn-sm" data-action="submit" data-quiz-id="${escapeHtml(quiz.id)}" ${ready ? '' : 'disabled'}>核对答案</button>`
                  : ''
              }
            </div>

            ${
              attempt.hintShown
                ? `<div class="hint-box"><strong>引导思路：</strong>${escapeHtml(quiz.hint)}</div>`
                : ''
            }

            ${
              attempt.submitted
                ? `
                  <div class="analysis-box">
                    <div class="analysis-row"><strong>错因分析：</strong>${escapeHtml(quiz.analysis.wrongReason)}</div>
                    <div class="analysis-row"><strong>考点定位：</strong>${escapeHtml(quiz.analysis.examPoint)}</div>
                    <div class="analysis-row"><strong>举一反三：</strong>${escapeHtml(quiz.analysis.extension)}</div>
                  </div>
                `
                : ''
            }
          </div>
        `;
      })
      .join('')}
  `;

  document.getElementById('resetUnitQuizBtn').addEventListener('click', () => {
    unit.quizzes.forEach((q) => delete state.quizAttempts[q.id]);
    saveState();
    renderQuiz();
    showToast('已重置本单元小测');
  });

  quizContainer.querySelectorAll('[data-fill-input]').forEach((input) => {
    const qid = input.dataset.fillInput;
    input.addEventListener('input', () => {
      const cur = getDefaultAttempt(state.quizAttempts[qid]);
      cur.textInput = input.value;
      state.quizAttempts[qid] = cur;
      saveState();
      const submitBtn = quizContainer.querySelector(`[data-action="submit"][data-quiz-id="${CSS.escape(qid)}"]`);
      if (submitBtn) submitBtn.disabled = !input.value.trim();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && input.value.trim()) {
        e.preventDefault();
        submitQuizById(unit, qid);
      }
    });
  });

  quizContainer.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action;
      const qid = btn.dataset.quizId;
      const quiz = unit.quizzes.find((q) => q.id === qid);
      if (!quiz) return;
      const cur = getDefaultAttempt(state.quizAttempts[qid]);

      if (action === 'select' && !cur.submitted) {
        cur.selectedIndex = Number(btn.dataset.optIdx);
      } else if (action === 'add-token' && !cur.submitted) {
        const tokIdx = Number(btn.dataset.tokenIdx);
        if (!cur.selectedTokenIndices.includes(tokIdx)) {
          cur.selectedTokenIndices = [...cur.selectedTokenIndices, tokIdx];
        }
      } else if (action === 'remove-token' && !cur.submitted) {
        const pos = Number(btn.dataset.pos);
        cur.selectedTokenIndices = cur.selectedTokenIndices.filter((_, i) => i !== pos);
      } else if (action === 'clear-order' && !cur.submitted) {
        cur.selectedTokenIndices = [];
      } else if (action === 'hint') {
        cur.hintShown = !cur.hintShown;
      } else if (action === 'submit') {
        submitQuizById(unit, qid);
        return;
      }

      state.quizAttempts[qid] = cur;
      saveState();
      renderQuiz();
    });
  });
}

/* ==================== TAB 3: 错题本 ==================== */
function getMistakeDisplayInfo(m) {
  const qType = m.type || 'mcq';
  const typeShort = QUIZ_TYPE_META[qType]?.short || '选择题';
  const userText = m.userAnswerText
    ?? (m.options && m.userIndex !== null && m.userIndex !== undefined
      ? `${LETTERS[m.userIndex] || '?'}. ${m.options[m.userIndex] ?? ''}`
      : '—');
  const rightText = m.correctAnswerText
    ?? (m.options && m.answerIndex !== null && m.answerIndex !== undefined
      ? `${LETTERS[m.answerIndex] || '?'}. ${m.options[m.answerIndex] ?? ''}`
      : '—');
  return { typeShort, userText, rightText };
}

function buildMistakesMarkdown() {
  const today = getTodayStr();
  const lines = [`# 错题记录（${today}）`, ''];
  if (!state.mistakes.length) {
    lines.push('暂无错题记录。');
    return lines.join('\n');
  }
  state.mistakes.forEach((m, i) => {
    const { typeShort, userText, rightText } = getMistakeDisplayInfo(m);
    lines.push(`## ${i + 1}. [${m.unitId} · ${typeShort}] ${m.stem}`);
    lines.push(`- **状态**：${m.status === 'mastered' ? '已掌握' : '待复习'}`);
    lines.push(`- **我的作答**：${userText}`);
    lines.push(`- **正确答案**：${rightText}`);
    lines.push(`- **错因分析**：${m.analysis?.wrongReason || ''}`);
    lines.push(`- **考点定位**：${m.analysis?.examPoint || ''}`);
    lines.push(`- **举一反三**：${m.analysis?.extension || ''}`);
    lines.push('');
  });
  return lines.join('\n');
}

function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function renderMistakes() {
  const pendingCount = state.mistakes.filter((m) => m.status !== 'mastered').length;
  const masteredCount = state.mistakes.length - pendingCount;
  const filtered = state.mistakes.filter((m) => {
    if (state.mistakeFilter === 'pending') return m.status !== 'mastered';
    if (state.mistakeFilter === 'mastered') return m.status === 'mastered';
    return true;
  });

  mistakesContainer.innerHTML = `
    <div class="card">
      <div class="section-header" style="margin-bottom:8px;">
        <div>
          <h2 class="section-title">错题本 (${state.mistakes.length})</h2>
          <p class="muted-text">一键导出为标准 Markdown，可直接归档到电脑 <code>错题本/</code> 目录。</p>
        </div>
      </div>
      <div class="btn-row">
        <button type="button" class="btn btn-primary btn-sm" id="exportMdBtn" ${state.mistakes.length === 0 ? 'disabled' : ''}>下载 Markdown</button>
        <button type="button" class="btn btn-secondary btn-sm" id="copyMdBtn" ${state.mistakes.length === 0 ? 'disabled' : ''}>复制 Markdown</button>
      </div>
    </div>

    <div class="filter-row">
      <button type="button" class="chip ${state.mistakeFilter === 'all' ? 'active' : ''}" data-filter="all">全部 (${state.mistakes.length})</button>
      <button type="button" class="chip ${state.mistakeFilter === 'pending' ? 'active' : ''}" data-filter="pending">待复习 (${pendingCount})</button>
      <button type="button" class="chip ${state.mistakeFilter === 'mastered' ? 'active' : ''}" data-filter="mastered">已掌握 (${masteredCount})</button>
    </div>

    ${
      filtered.length === 0
        ? `<div class="card empty-state">当前筛选下暂无错题 🎉<br/>去「随堂小测」做题，答错会自动记到这里。</div>`
        : filtered
            .map((m) => {
              const { typeShort, userText, rightText } = getMistakeDisplayInfo(m);
              return `
              <div class="card">
                <div class="section-header" style="margin-bottom:6px;">
                  <div class="quiz-meta-left">
                    <span class="pill pill-exam">${escapeHtml(m.unitId)}</span>
                    <span class="pill pill-type">${escapeHtml(typeShort)}</span>
                  </div>
                  <span class="pill ${m.status === 'mastered' ? 'pill-success' : 'pill-danger'}">${m.status === 'mastered' ? '已掌握' : '待复习'}</span>
                </div>
                <p class="quiz-stem" style="margin-top:4px;">${escapeHtml(m.stem)}</p>
                <div class="analysis-box" style="margin-top:8px;">
                  <div class="analysis-row"><strong>我的作答：</strong>${escapeHtml(userText)}</div>
                  <div class="analysis-row"><strong>正确答案：</strong>${escapeHtml(rightText)}</div>
                  <div class="analysis-row"><strong>错因分析：</strong>${escapeHtml(m.analysis.wrongReason)}</div>
                  <div class="analysis-row"><strong>考点定位：</strong>${escapeHtml(m.analysis.examPoint)}</div>
                  <div class="analysis-row"><strong>举一反三：</strong>${escapeHtml(m.analysis.extension)}</div>
                </div>
                <div class="btn-row" style="margin-top:12px;">
                  <button type="button" class="btn btn-secondary btn-sm" data-m-action="toggle" data-m-id="${escapeHtml(m.id)}">
                    ${m.status === 'mastered' ? '移回待复习' : '标为已掌握'}
                  </button>
                  <button type="button" class="btn btn-ghost btn-sm" data-m-action="delete" data-m-id="${escapeHtml(m.id)}">删除</button>
                </div>
              </div>
            `;
            })
            .join('')
    }
  `;

  document.getElementById('exportMdBtn')?.addEventListener('click', () => {
    const today = getTodayStr();
    downloadTextFile(`${today}-错题记录.md`, buildMistakesMarkdown(), 'text/markdown;charset=utf-8');
    showToast('已下载错题本 Markdown');
  });

  document.getElementById('copyMdBtn')?.addEventListener('click', async () => {
    const md = buildMistakesMarkdown();
    try {
      await navigator.clipboard.writeText(md);
      showToast('已复制 Markdown 到剪贴板');
    } catch {
      downloadTextFile(`${getTodayStr()}-错题记录.md`, md, 'text/markdown;charset=utf-8');
      showToast('剪贴板受限，已转为下载文件');
    }
  });

  mistakesContainer.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.mistakeFilter = btn.dataset.filter;
      saveState();
      renderMistakes();
    });
  });

  mistakesContainer.querySelectorAll('[data-m-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.mId;
      const action = btn.dataset.mAction;
      if (action === 'toggle') {
        const target = state.mistakes.find((m) => m.id === id);
        if (target) target.status = target.status === 'mastered' ? 'pending' : 'mastered';
      } else if (action === 'delete') {
        state.mistakes = state.mistakes.filter((m) => m.id !== id);
      }
      saveState();
      renderMistakes();
    });
  });
}

/* ==================== TAB 4: 我的进度 ==================== */
function renderEbbinghausProgressCard() {
  const today = getTodayStr();
  const weekDays = [];
  for (let i = 0; i < 7; i += 1) {
    const dateStr = addDays(today, i);
    let count = 0;
    (stageData?.units || []).forEach((u) => {
      const rec = state.reviewRecords?.[u.id];
      if (!rec?.nextReviewDate) return;
      if (i === 0) {
        if (diffDays(rec.nextReviewDate, today) >= 0) count += 1;
      } else if (rec.nextReviewDate === dateStr) {
        count += 1;
      }
    });
    const label = i === 0 ? '今天' : i === 1 ? '明天' : dateStr.slice(5);
    weekDays.push({ dateStr, label, count, isToday: i === 0 });
  }

  return `
    <div class="card">
      <div class="section-header" style="margin-bottom:4px;">
        <div>
          <h3 class="section-title">📅 艾宾浩斯复习计划（未来 7 天）</h3>
          <p class="muted-text" style="font-size:12px;">曲线节点：+1天 → +2天 → +4天 → +7天 → +15天 → +30天</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="exportEbMdBtn">导出计划</button>
      </div>

      <div class="eb-week-strip">
        ${weekDays
          .map(
            (d) => `
            <div class="eb-day-cell ${d.isToday ? 'today' : ''} ${d.count > 0 ? 'has-due' : ''}">
              <div class="eb-day-label">${escapeHtml(d.label)}</div>
              <div class="eb-day-count">${d.count}</div>
            </div>
          `
          )
          .join('')}
      </div>

      ${(stageData?.units || [])
        .map((u) => {
          const rec = state.reviewRecords?.[u.id];
          const isMastered = Boolean(rec && (rec.stageIndex >= EBBINGHAUS_INTERVALS.length || !rec.nextReviewDate));
          const isDue = Boolean(rec?.nextReviewDate && diffDays(rec.nextReviewDate, today) >= 0);

          let badgeCls = 'pill-neutral';
          let badgeText = '待首学';
          if (isMastered) {
            badgeCls = 'pill-success';
            badgeText = '长时掌握';
          } else if (isDue) {
            badgeCls = 'pill-danger';
            badgeText = formatShortDate(rec.nextReviewDate);
          } else if (rec) {
            badgeCls = 'pill-exam';
            badgeText = `下次 ${formatShortDate(rec.nextReviewDate)}`;
          }

          return `
            <div class="eb-plan-row">
              <div style="flex:1 1 200px;min-width:0;cursor:pointer;" data-jump-unit="${escapeHtml(u.id)}">
                <div><strong>${escapeHtml(u.id)}</strong> · ${escapeHtml(u.title)}</div>
                <div class="eb-dots">
                  ${EBBINGHAUS_INTERVALS.map((day, idx) => {
                    let dotCls = 'eb-dot';
                    if (rec && idx < rec.stageIndex) dotCls += ' done';
                    else if (rec && idx === rec.stageIndex && !isMastered) dotCls += ' current';
                    return `<span class="${dotCls}">+${day}d</span>`;
                  }).join('')}
                </div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <span class="pill ${badgeCls}">${escapeHtml(badgeText)}</span>
                ${
                  isDue
                    ? `<button type="button" class="btn btn-primary btn-sm" data-eb-prog-done="${escapeHtml(u.id)}">✓ 打卡</button>`
                    : ''
                }
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderProgress() {
  const totalUnits = stageData?.units?.length || 0;
  const doneUnits = state.completedUnits.filter((id) => stageData.units.some((u) => u.id === id)).length;
  const dueCount = getDueReviews().length;
  const attempts = Object.values(state.quizAttempts).filter((a) => a.submitted);
  const accuracy = attempts.length ? Math.round((attempts.filter((a) => a.isCorrect).length / attempts.length) * 100) : 0;
  const studyMins = Math.floor(state.studySeconds / 60);

  progressContainer.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-value">${doneUnits} / ${totalUnits}</div>
        <div class="stat-label">已首学单元</div>
      </div>
      <div class="stat-card">
        <div class="stat-value" style="${dueCount > 0 ? 'color:var(--accent);' : ''}">${dueCount}</div>
        <div class="stat-label">今日待复习单元</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${accuracy}%</div>
        <div class="stat-label">随堂小测正确率 (${attempts.length}题)</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${studyMins} min</div>
        <div class="stat-label">累计专注时长</div>
      </div>
    </div>

    ${renderEbbinghausProgressCard()}

    <div class="card">
      <div class="section-header">
        <h3 class="section-title">阶段路线图</h3>
      </div>
      ${(manifestData?.stages || [])
        .map(
          (s) => `
          <div class="stage-item">
            <div>
              <strong>${escapeHtml(s.title)}</strong>
              <div class="muted-text">${escapeHtml(s.range)}</div>
            </div>
            <span class="pill ${s.status === 'active' ? 'pill-exam' : 'pill-neutral'}">${s.status === 'active' ? '进行中' : '规划中'}</span>
          </div>
        `
        )
        .join('')}
    </div>

    <div class="card">
      <div class="section-header">
        <h3 class="section-title">数据与备份管理</h3>
      </div>
      <p class="muted-text" style="margin-bottom:12px;">网页端高阶 Gemini 生成完整 L1–30 JSON 后，可直接在此导入生效，无需重新部署。</p>
      <div class="btn-row">
        <button type="button" class="btn btn-primary btn-sm" id="openImportStageBtn">导入/替换阶段 JSON</button>
        <button type="button" class="btn btn-secondary btn-sm" id="exportBackupBtn">导出学习进度备份</button>
        <label class="btn btn-secondary btn-sm">
          恢复进度备份
          <input type="file" id="importBackupInput" accept=".json,application/json" hidden />
        </label>
      </div>
    </div>
  `;

  document.getElementById('exportEbMdBtn')?.addEventListener('click', () => {
    downloadTextFile(`${getTodayStr()}-艾宾浩斯复习计划.md`, buildEbbinghausMarkdown(), 'text/markdown;charset=utf-8');
    showToast('已下载艾宾浩斯复习计划 Markdown');
  });

  progressContainer.querySelectorAll('[data-jump-unit]').forEach((el) => {
    el.addEventListener('click', () => {
      state.currentUnitId = el.dataset.jumpUnit;
      resetUnitViewEphemeralState();
      saveState();
      populateUnitSelect();
      switchTab('study');
    });
  });

  progressContainer.querySelectorAll('[data-eb-prog-done]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const uid = btn.dataset.ebProgDone;
      const updated = completeEbbinghausReview(uid);
      populateUnitSelect();
      renderProgress();
      if (updated?.nextReviewDate) {
        showToast(`${uid} 第 ${updated.stageIndex} 轮打卡完成！下次复习：${formatShortDate(updated.nextReviewDate)}`);
      } else {
        showToast(`🎉 ${uid} 已完成全部 6 轮艾宾浩斯复习！`);
      }
    });
  });

  document.getElementById('openImportStageBtn').addEventListener('click', () => {
    stageImportError.classList.add('hidden');
    stageJsonTextarea.value = '';
    importStageModal.classList.remove('hidden');
  });

  document.getElementById('exportBackupBtn').addEventListener('click', () => {
    downloadTextFile(`study-progress-backup-${getTodayStr()}.json`, JSON.stringify(state, null, 2), 'application/json');
    showToast('已导出学习进度备份');
  });

  document.getElementById('importBackupInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      state = { ...defaultProgressState(), ...parsed };
      syncCompletedUnitsToEbbinghaus();
      saveState();
      renderAll();
      showToast('已恢复学习进度备份');
    } catch {
      showToast('备份文件格式无效');
    }
    e.target.value = '';
  });
}

/* ==================== Stage JSON Modal ==================== */
function closeImportModal() {
  importStageModal.classList.add('hidden');
}

document.getElementById('closeImportModalBtn').addEventListener('click', closeImportModal);
document.getElementById('cancelImportModalBtn').addEventListener('click', closeImportModal);

stageJsonFileInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  stageJsonTextarea.value = await file.text();
  e.target.value = '';
});

document.getElementById('confirmImportStageBtn').addEventListener('click', () => {
  stageImportError.classList.add('hidden');
  try {
    const parsed = JSON.parse(stageJsonTextarea.value.trim());
    const err = validateStagePayload(parsed);
    if (err) {
      stageImportError.textContent = err;
      stageImportError.classList.remove('hidden');
      return;
    }
    localStorage.setItem(CUSTOM_STAGE_KEY, JSON.stringify(parsed));
    stageData = parsed;
    state.currentUnitId = stageData.units[0].id;
    resetUnitViewEphemeralState();
    syncCompletedUnitsToEbbinghaus();
    saveState();
    closeImportModal();
    renderAll();
    showToast(`导入成功：共 ${stageData.units.length} 个单元`);
  } catch (err) {
    stageImportError.textContent = `JSON 解析失败：${err.message}`;
    stageImportError.classList.remove('hidden');
  }
});

document.getElementById('resetStageDataBtn').addEventListener('click', async () => {
  localStorage.removeItem(CUSTOM_STAGE_KEY);
  stageData = null;
  resetUnitViewEphemeralState();
  await loadInitialData();
  closeImportModal();
  showToast('已恢复默认数据包');
});

/* ==================== Boot ==================== */
initTheme();
renderTimer();
loadInitialData().catch((err) => {
  studyContainer.innerHTML = `<div class="card">加载数据失败：${escapeHtml(err.message)}</div>`;
});

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  let swRefreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swRefreshing) return;
    swRefreshing = true;
    window.location.reload();
  });
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
    reg.update().catch(() => {});
  }).catch(() => {});
}
