const STORAGE_KEY = 'nce1_00015_workbench_state_v1';
const CUSTOM_STAGE_KEY = 'nce1_00015_custom_stage1_v1';
const THEME_KEY = 'nce1_00015_theme_v1';
const LETTERS = ['A', 'B', 'C', 'D'];
const DEFAULT_TIMER_SECONDS = 30 * 60;

const defaultProgressState = () => ({
  activeTab: 'study',
  studySubTab: 'reading', // 'reading' | 'vocab' | 'grammar'
  readingMode: 'bilingual', // 'en' | 'bilingual' | 'cloze'
  speechRate: 0.9, // 0.75 | 0.9 | 1.0
  currentUnitId: 'L01-02',
  completedUnits: [],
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
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2400);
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
      if (!q.id || !q.stem || !Array.isArray(q.options) || q.options.length !== 4 || typeof q.answerIndex !== 'number' || !q.analysis) {
        return `单元 ${u.id} 中存在不符合契约的题目（需 4 个 options、answerIndex 及 analysis）`;
      }
    }
  }
  return null;
}

async function loadInitialData() {
  const manifestRes = await fetch('./data/manifest-data.json');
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
    const stageRes = await fetch(activeStage.dataUrl);
    stageData = await stageRes.json();
  }

  if (!stageData.units.some((u) => u.id === state.currentUnitId)) {
    state.currentUnitId = stageData.units[0].id;
  }

  populateUnitSelect();
  switchTab(state.activeTab, false);
  renderAll();
}

function populateUnitSelect() {
  const isCustom = Boolean(localStorage.getItem(CUSTOM_STAGE_KEY));
  stageLabelEl.textContent = `${stageData.stageId.toUpperCase()} · ${stageData.units.length} 单元${isCustom ? ' (已导入自定义库)' : ''}`;
  unitSelectEl.innerHTML = stageData.units
    .map((u) => {
      const done = state.completedUnits.includes(u.id) ? '✓ ' : '';
      return `<option value="${escapeHtml(u.id)}" ${u.id === state.currentUnitId ? 'selected' : ''}>${done}${escapeHtml(u.id)} · ${escapeHtml(u.title)}</option>`;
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

  // Highlight core vocab words in 'en' and 'bilingual' modes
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
  const hasReading = Boolean(unit.reading?.lines?.length);
  const activeSubTab = (!hasReading && state.studySubTab === 'reading') ? 'vocab' : (state.studySubTab || 'reading');

  let subContentHtml = '';
  if (activeSubTab === 'reading') subContentHtml = renderReadingSection(unit);
  else if (activeSubTab === 'vocab') subContentHtml = renderVocabSection(unit);
  else subContentHtml = renderGrammarSection(unit);

  studyContainer.innerHTML = `
    <div class="card unit-hero">
      <div class="hero-top">
        <span class="pill pill-light">${escapeHtml(unit.id)}</span>
        <span class="pill pill-light">预计 ${escapeHtml(unit.estimatedMinutes)} 分钟</span>
      </div>
      <h2 style="margin:0;font-size:20px;">${escapeHtml(unit.title)}</h2>
      <p class="muted-text">${escapeHtml(stageData.title)}</p>
      <div class="btn-row" style="margin-top:14px;">
        <button type="button" class="btn btn-sm ${isDone ? 'btn-accent' : 'btn-secondary'}" id="toggleUnitDoneBtn">
          ${isDone ? '✓ 已完成本单元' : '标记本单元已学'}
        </button>
        <button type="button" class="btn btn-sm btn-accent" id="goQuizBtn">去做随堂小测 (${unit.quizzes.length}题) →</button>
      </div>
    </div>

    <div class="study-subtabs" role="tablist" aria-label="今日学习模块">
      <button type="button" class="subtab-btn ${activeSubTab === 'reading' ? 'active' : ''}" data-subtab="reading">📖 课文精读</button>
      <button type="button" class="subtab-btn ${activeSubTab === 'vocab' ? 'active' : ''}" data-subtab="vocab">🔤 核心词汇 (${unit.vocab.length})</button>
      <button type="button" class="subtab-btn ${activeSubTab === 'grammar' ? 'active' : ''}" data-subtab="grammar">🎯 语法考点 (${unit.grammarAnchors.length})</button>
    </div>

    ${subContentHtml}
  `;

  document.getElementById('toggleUnitDoneBtn').addEventListener('click', () => {
    if (state.completedUnits.includes(unit.id)) {
      state.completedUnits = state.completedUnits.filter((id) => id !== unit.id);
      showToast('已取消完成标记');
    } else {
      state.completedUnits.push(unit.id);
      showToast(`已完成 ${unit.id}！`);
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
function logMistakeFromQuiz(unit, quiz, userIndex) {
  const existingIdx = state.mistakes.findIndex((m) => m.id === quiz.id);
  const record = {
    id: quiz.id,
    unitId: unit.id,
    unitTitle: unit.title,
    stem: quiz.stem,
    options: quiz.options,
    userIndex,
    answerIndex: quiz.answerIndex,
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

function renderQuiz() {
  const unit = getCurrentUnit();
  if (!unit) return;

  const submittedCount = unit.quizzes.filter((q) => state.quizAttempts[q.id]?.submitted).length;
  const correctCount = unit.quizzes.filter((q) => state.quizAttempts[q.id]?.isCorrect).length;

  quizContainer.innerHTML = `
    <div class="card">
      <div class="section-header" style="margin-bottom:4px;">
        <div>
          <h2 class="section-title">${escapeHtml(unit.id)} 随堂小测（苏格拉底引导）</h2>
          <p class="muted-text">先想思路或点「思路提示」，提交后再看错因分析与 00015 考点定位。</p>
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
        const attempt = state.quizAttempts[quiz.id] || {
          selectedIndex: null,
          submitted: false,
          isCorrect: false,
          hintShown: false
        };

        return `
          <div class="card" data-quiz-id="${escapeHtml(quiz.id)}">
            <div class="section-header" style="margin-bottom:4px;">
              <span class="pill pill-neutral">第 ${qIdx + 1} 题 / 共 ${unit.quizzes.length} 题</span>
              ${
                attempt.submitted
                  ? `<span class="pill ${attempt.isCorrect ? 'pill-success' : 'pill-danger'}">${attempt.isCorrect ? '回答正确' : '已记入错题本'}</span>`
                  : ''
              }
            </div>
            <p class="quiz-stem">${escapeHtml(quiz.stem)}</p>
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
                    <button type="button" class="${cls}" data-action="select" data-quiz-id="${escapeHtml(quiz.id)}" data-opt-idx="${oIdx}" ${attempt.submitted ? 'disabled' : ''}>
                      <span class="option-letter">${LETTERS[oIdx]}</span>
                      <span>${escapeHtml(opt)}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>

            <div class="btn-row">
              <button type="button" class="btn btn-secondary btn-sm" data-action="hint" data-quiz-id="${escapeHtml(quiz.id)}">
                💡 ${attempt.hintShown ? '收起思路提示' : '思路提示'}
              </button>
              ${
                !attempt.submitted
                  ? `<button type="button" class="btn btn-primary btn-sm" data-action="submit" data-quiz-id="${escapeHtml(quiz.id)}" ${attempt.selectedIndex === null ? 'disabled' : ''}>核对答案</button>`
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

  quizContainer.querySelectorAll('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action;
      const qid = btn.dataset.quizId;
      const quiz = unit.quizzes.find((q) => q.id === qid);
      if (!quiz) return;
      const cur = state.quizAttempts[qid] || {
        selectedIndex: null,
        submitted: false,
        isCorrect: false,
        hintShown: false
      };

      if (action === 'select' && !cur.submitted) {
        cur.selectedIndex = Number(btn.dataset.optIdx);
      } else if (action === 'hint') {
        cur.hintShown = !cur.hintShown;
      } else if (action === 'submit' && cur.selectedIndex !== null && !cur.submitted) {
        cur.submitted = true;
        cur.isCorrect = cur.selectedIndex === quiz.answerIndex;
        if (!cur.isCorrect) {
          logMistakeFromQuiz(unit, quiz, cur.selectedIndex);
          showToast('答错了，已自动收入错题本');
        } else {
          showToast('回答正确！继续保持');
        }
      }

      state.quizAttempts[qid] = cur;
      saveState();
      renderQuiz();
    });
  });
}

/* ==================== TAB 3: 错题本 ==================== */
function buildMistakesMarkdown() {
  const today = new Date().toISOString().slice(0, 10);
  const lines = [`# 错题记录（${today}）`, ''];
  if (!state.mistakes.length) {
    lines.push('暂无错题记录。');
    return lines.join('\n');
  }
  state.mistakes.forEach((m, i) => {
    const userChoice = m.options?.[m.userIndex] ?? '';
    const rightChoice = m.options?.[m.answerIndex] ?? '';
    lines.push(`## ${i + 1}. [${m.unitId}] ${m.stem}`);
    lines.push(`- **状态**：${m.status === 'mastered' ? '已掌握' : '待复习'}`);
    lines.push(`- **我的错选**：${LETTERS[m.userIndex] || '?'}. ${userChoice}`);
    lines.push(`- **正确答案**：${LETTERS[m.answerIndex] || '?'}. ${rightChoice}`);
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
            .map(
              (m) => `
              <div class="card">
                <div class="section-header" style="margin-bottom:6px;">
                  <span class="pill pill-exam">${escapeHtml(m.unitId)}</span>
                  <span class="pill ${m.status === 'mastered' ? 'pill-success' : 'pill-danger'}">${m.status === 'mastered' ? '已掌握' : '待复习'}</span>
                </div>
                <p class="quiz-stem" style="margin-top:4px;">${escapeHtml(m.stem)}</p>
                <div class="analysis-box" style="margin-top:8px;">
                  <div class="analysis-row"><strong>我的错选：</strong>${LETTERS[m.userIndex]}. ${escapeHtml(m.options[m.userIndex])}</div>
                  <div class="analysis-row"><strong>正确答案：</strong>${LETTERS[m.answerIndex]}. ${escapeHtml(m.options[m.answerIndex])}</div>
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
            `
            )
            .join('')
    }
  `;

  document.getElementById('exportMdBtn')?.addEventListener('click', () => {
    const today = new Date().toISOString().slice(0, 10);
    downloadTextFile(`${today}-错题记录.md`, buildMistakesMarkdown(), 'text/markdown;charset=utf-8');
    showToast('已下载错题本 Markdown');
  });

  document.getElementById('copyMdBtn')?.addEventListener('click', async () => {
    const md = buildMistakesMarkdown();
    try {
      await navigator.clipboard.writeText(md);
      showToast('已复制 Markdown 到剪贴板');
    } catch {
      downloadTextFile(`${new Date().toISOString().slice(0, 10)}-错题记录.md`, md, 'text/markdown;charset=utf-8');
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
function renderProgress() {
  const totalUnits = stageData?.units?.length || 0;
  const doneUnits = state.completedUnits.filter((id) => stageData.units.some((u) => u.id === id)).length;
  const attempts = Object.values(state.quizAttempts).filter((a) => a.submitted);
  const accuracy = attempts.length ? Math.round((attempts.filter((a) => a.isCorrect).length / attempts.length) * 100) : 0;
  const pendingMistakes = state.mistakes.filter((m) => m.status !== 'mastered').length;
  const studyMins = Math.floor(state.studySeconds / 60);

  progressContainer.innerHTML = `
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-value">${doneUnits} / ${totalUnits}</div>
        <div class="stat-label">本阶段已完成单元</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${accuracy}%</div>
        <div class="stat-label">随堂小测正确率 (${attempts.length}题)</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${pendingMistakes}</div>
        <div class="stat-label">待复习错题</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${studyMins} min</div>
        <div class="stat-label">累计专注时长</div>
      </div>
    </div>

    <div class="card">
      <div class="section-header">
        <h3 class="section-title">本阶段单元目录（点击直达）</h3>
      </div>
      ${stageData.units
        .map((u) => {
          const done = state.completedUnits.includes(u.id);
          const hasReading = Boolean(u.reading?.lines?.length);
          return `
            <div class="unit-progress-item" data-jump-unit="${escapeHtml(u.id)}">
              <div>
                <strong>${escapeHtml(u.id)}</strong> · ${escapeHtml(u.title)}
                <div class="muted-text">${hasReading ? '1 篇课文 · ' : ''}${u.vocab.length} 词 · ${u.grammarAnchors.length} 考点 · ${u.quizzes.length} 题</div>
              </div>
              <span class="pill ${done ? 'pill-success' : 'pill-neutral'}">${done ? '已学' : '未学'}</span>
            </div>
          `;
        })
        .join('')}
    </div>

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

  progressContainer.querySelectorAll('[data-jump-unit]').forEach((el) => {
    el.addEventListener('click', () => {
      state.currentUnitId = el.dataset.jumpUnit;
      resetUnitViewEphemeralState();
      saveState();
      populateUnitSelect();
      switchTab('study');
    });
  });

  document.getElementById('openImportStageBtn').addEventListener('click', () => {
    stageImportError.classList.add('hidden');
    stageJsonTextarea.value = '';
    importStageModal.classList.remove('hidden');
  });

  document.getElementById('exportBackupBtn').addEventListener('click', () => {
    const today = new Date().toISOString().slice(0, 10);
    downloadTextFile(`study-progress-backup-${today}.json`, JSON.stringify(state, null, 2), 'application/json');
    showToast('已导出学习进度备份');
  });

  document.getElementById('importBackupInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      state = { ...defaultProgressState(), ...parsed };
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
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
