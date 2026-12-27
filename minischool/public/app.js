const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const playerIdKey = 'minischool-player-id';
const nicknameKey = 'minischool-nickname';
const playerId = localStorage.getItem(playerIdKey) || crypto.randomUUID();
localStorage.setItem(playerIdKey, playerId);
let nickname = localStorage.getItem(nicknameKey) || '';
let bootstrap = null;
let practiceRun = null;
let practiceTimer = null;
let bankPage = 1;
const bankPageSize = 12;
let toastTimer;

async function api(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Có lỗi xảy ra.');
  return data;
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

function ensureNickname() {
  if (nickname) return true;
  $('#nickname-dialog').showModal();
  $('#nickname-input').focus();
  return false;
}

$('#nickname-form').addEventListener('submit', (event) => {
  event.preventDefault();
  nickname = $('#nickname-input').value.trim().replace(/\s+/g, ' ').slice(0, 24);
  if (!nickname) return;
  localStorage.setItem(nicknameKey, nickname);
  $('#nickname-dialog').close();
  updateName();
  loadBootstrap();
  loadPracticeHistory();
});

function updateName() {
  $('#player-name').textContent = nickname || 'Khách chơi';
}

$('#name-button').addEventListener('click', () => {
  $('#nickname-input').value = nickname;
  $('#nickname-dialog').showModal();
});

function navigate(view) {
  const valid = ['home', 'practice', 'rankings', 'library', 'bank'].includes(view) ? view : 'home';
  $$('.view').forEach((section) => section.classList.toggle('active', section.id === `view-${valid}`));
  $$('.nav-link').forEach((link) => link.classList.toggle('active', link.dataset.view === valid));
  if (location.hash !== `#${valid}`) history.replaceState(null, '', `#${valid}`);
  if (valid === 'rankings') loadLeaderboard($('#week-select').value || bootstrap?.week);
  if (valid === 'bank') loadBank();
  if (valid === 'practice') loadPracticeHistory();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

$$('[data-view]').forEach((link) => link.addEventListener('click', (event) => {
  event.preventDefault();
  navigate(link.dataset.view);
}));
$$('[data-go]').forEach((button) => button.addEventListener('click', () => navigate(button.dataset.go)));
window.addEventListener('hashchange', () => navigate(location.hash.slice(1)));

function setTopics(topics) {
  for (const id of ['practice-topic', 'bank-topic']) {
    const select = $(`#${id}`);
    const first = select.options[0];
    select.replaceChildren(first);
    topics.forEach((topic) => {
      const option = document.createElement('option');
      option.value = topic;
      option.textContent = topic;
      select.append(option);
    });
  }
}

function formatWeek(week) { return week ? week.replace('-W', ' · TUẦN ') : '—'; }

function drawLeaderboard(rows, target, compact = false) {
  const container = $(target);
  if (!rows.length) {
    container.innerHTML = '<div class="empty-state">Chưa có lượt thi được ghi nhận cho tuần này.</div>';
    return;
  }
  container.innerHTML = rows.slice(0, compact ? 5 : 100).map((row) => compact
    ? `<div class="rank-row"><span class="rank-number ${row.rank <= 3 ? 'top' : ''}">${String(row.rank).padStart(2, '0')}</span><span class="rank-player">${escapeHtml(row.nickname)}</span><span class="rank-meta">${row.correct}/20 đúng</span><span class="rank-score">${row.score}</span></div>`
    : `<div class="full-rank-row"><span class="medal">${String(row.rank).padStart(2, '0')}</span><strong>${escapeHtml(row.nickname)}</strong><span>${row.correct} / 20 câu đúng</span><strong>${row.score} điểm</strong></div>`).join('');
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

async function loadBootstrap() {
  try {
    bootstrap = await api(`/api/bootstrap?playerId=${encodeURIComponent(playerId)}`);
    setTopics(bootstrap.topics);
    $('#current-week').textContent = formatWeek(bootstrap.week);
    $('#ranking-week').textContent = formatWeek(bootstrap.week);
    $('#home-leaderboard').innerHTML = '';
    drawLeaderboard(bootstrap.leaderboard, '#home-leaderboard', true);
    drawContestStatus();
    const select = $('#week-select');
    const selected = select.value;
    select.replaceChildren(...bootstrap.weeks.map((week) => {
      const option = document.createElement('option');
      option.value = week;
      option.textContent = formatWeek(week);
      return option;
    }));
    if (bootstrap.weeks.includes(selected)) select.value = selected;
  } catch (error) { showToast(error.message); }
}

function drawContestStatus() {
  if (!bootstrap) return;
  const open = bootstrap.open;
  $('#contest-dot').classList.toggle('closed', !open);
  $('#contest-phase').textContent = open ? 'CONTEST ĐANG MỞ' : 'ĐANG TRONG TUẦN LUYỆN TẬP';
  $('#contest-title').textContent = open ? '20 câu. Tối đa 3 lượt.' : 'Cuộc đua cuối tuần';
  $('#countdown-label').textContent = open ? 'KHÓA CONTEST SAU' : 'MỞ CONTEST SAU';
  const action = $('#contest-action');
  if (open && bootstrap.attemptsRemaining > 0) {
    action.textContent = `Vào thi · còn ${bootstrap.attemptsRemaining} lượt`;
    action.disabled = false;
    action.dataset.state = 'start';
  } else if (open) {
    action.textContent = 'Đã hết lượt tuần này';
    action.disabled = true;
    action.dataset.state = 'locked';
  } else {
    action.textContent = 'Contest đang khóa';
    action.disabled = true;
    action.dataset.state = 'locked';
  }
  action.classList.toggle('button-dark', !open);
  action.classList.toggle('button-coral', open);
}

setInterval(() => {
  if (!bootstrap) return;
  const target = bootstrap.open ? bootstrap.endsAt : bootstrap.startsAt;
  const remaining = Math.max(0, target - Date.now());
  const seconds = Math.floor(remaining / 1000);
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  $('#countdown').textContent = `${String(days).padStart(2, '0')}:${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  if (!remaining) loadBootstrap();
}, 1000);

$('#contest-action').addEventListener('click', async () => {
  if (!ensureNickname() || !bootstrap?.open) return;
  try {
    const state = await api('/api/contest/start', { method: 'POST', body: JSON.stringify({ playerId, nickname }) });
    openContest(state);
  } catch (error) { showToast(error.message); }
});

function openContest(state) {
  navigate('practice');
  $('#practice-stage').dataset.mode = 'contest';
  $('#practice-stage').innerHTML = '';
  renderContestQuestion(state);
}

function renderContestQuestion(state) {
  $('#practice-stage').dataset.mode = 'contest';
  const seconds = Math.ceil(state.remainingMs / 1000);
  $('#practice-stage').innerHTML = `<div class="quiz-topline"><span>CONTEST · ${formatWeek(bootstrap.week)}</span><span class="timer-label">${seconds} SEC</span></div><div class="quiz-progress"><span style="width:${(state.number - 1) / state.total * 100}%"></span></div><div class="quiz-topline"><span>CÂU ${state.number} / ${state.total}</span><span>${state.score} ĐIỂM</span></div><h2 class="quiz-question">${escapeHtml(state.question.prompt)}</h2><div class="answer-list">${state.question.options.map((option, index) => `<button class="answer-option" data-answer="${index}"><span class="answer-letter">${String.fromCharCode(65 + index)}</span>${escapeHtml(option)}</button>`).join('')}</div>`;
  const timer = $('.timer-label');
  let secondsLeft = seconds;
  clearInterval(practiceTimer);
  practiceTimer = setInterval(() => {
    secondsLeft--;
    timer.textContent = `${Math.max(0, secondsLeft)} SEC`;
    if (secondsLeft <= 0) {
      clearInterval(practiceTimer);
      submitContestAnswer(state, null);
    }
  }, 1000);
  $$('.answer-option', $('#practice-stage')).forEach((button) => button.addEventListener('click', () => submitContestAnswer(state, Number(button.dataset.answer))));
}

async function submitContestAnswer(state, answer) {
  $$('.answer-option', $('#practice-stage')).forEach((button) => { button.disabled = true; });
  clearInterval(practiceTimer);
  try {
    const response = await api('/api/contest/answer', { method: 'POST', body: JSON.stringify({ playerId, nickname, attemptId: state.attemptId, number: state.number, answer }) });
    const feedback = response.feedback;
    if (response.finished) {
      $('#practice-stage').innerHTML = `<div class="quiz-end"><div><div class="section-kicker">HOÀN THÀNH CONTEST</div><div class="quiz-end-score">${response.score}</div><h2>${response.correct} / ${response.total} câu đúng</h2><p class="fine-print">Điểm cao nhất trong tuần sẽ được tính lên bảng đấu.</p><button class="button button-dark" id="contest-done">Xem bảng đấu <span>↗</span></button></div></div>`;
      $('#contest-done').addEventListener('click', () => navigate('rankings'));
      await loadBootstrap();
      return;
    }
    const next = response.next;
    const box = document.createElement('div');
    box.className = `feedback-box ${feedback.correct ? '' : 'wrong'}`;
    box.innerHTML = `<strong>${feedback.correct ? `Đúng! +${feedback.points} điểm` : `Đáp án: ${escapeHtml(feedback.correctAnswer)}`}</strong>${escapeHtml(feedback.explanation)}`;
    $('#practice-stage').append(box);
    setTimeout(() => renderContestQuestion(next), 1300);
  } catch (error) { showToast(error.message); }
}

$('#practice-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!ensureNickname()) return;
  const count = Number($('input[name="count"]:checked').value);
  try {
    const data = await api('/api/practice/start', { method: 'POST', body: JSON.stringify({
      playerId, nickname, count, topic: $('#practice-topic').value, difficulty: $('#practice-difficulty').value,
    }) });
    practiceRun = { ...data, index: 0, correct: 0, score: 0, startedAt: Date.now() };
    $('#practice-stage').dataset.mode = 'practice';
    renderPracticeQuestion();
  } catch (error) { showToast(error.message); }
});

function renderPracticeQuestion() {
  const run = practiceRun;
  if (run.index >= run.questions.length) return finishPractice();
  const question = run.questions[run.index];
  $('#practice-stage').dataset.mode = 'practice';
  $('#practice-stage').innerHTML = `<div class="quiz-topline"><span>TỰ LUYỆN · ${escapeHtml(nickname)}</span><span>${run.score} ĐIỂM</span></div><div class="quiz-progress"><span style="width:${run.index / run.questions.length * 100}%"></span></div><div class="quiz-topline"><span>CÂU ${run.index + 1} / ${run.questions.length}</span><span>KHÔNG TÍNH BẢNG ĐẤU</span></div><h2 class="quiz-question">${escapeHtml(question.prompt)}</h2><div class="answer-list">${question.options.map((option, index) => `<button class="answer-option" data-answer="${index}"><span class="answer-letter">${String.fromCharCode(65 + index)}</span>${escapeHtml(option)}</button>`).join('')}</div>`;
  $$('.answer-option', $('#practice-stage')).forEach((button) => button.addEventListener('click', () => answerPractice(Number(button.dataset.answer))));
}

async function answerPractice(answer) {
  const run = practiceRun;
  const question = run.questions[run.index];
  const feedback = { correct: answer === question.correctIndex, correctIndex: question.correctIndex, correctAnswer: question.correctAnswer, explanation: question.explanation };
  if (feedback.correct) { run.correct++; run.score += 100; }
  $$('.answer-option', $('#practice-stage')).forEach((button, index) => {
    button.disabled = true;
    if (index === feedback.correctIndex) button.classList.add('correct');
    if (index === answer && !feedback.correct) button.classList.add('incorrect');
  });
  const box = document.createElement('div');
  box.className = `feedback-box ${feedback.correct ? '' : 'wrong'}`;
  box.innerHTML = `<strong>${feedback.correct ? 'Chuẩn lore! +100 điểm' : `Đáp án: ${escapeHtml(feedback.correctAnswer)}`}</strong>${escapeHtml(feedback.explanation)}`;
  const next = document.createElement('button');
  next.className = 'button button-dark quiz-next';
  next.innerHTML = run.index + 1 === run.questions.length ? 'Xem kết quả <span>↗</span>' : 'Câu tiếp theo <span>→</span>';
  next.addEventListener('click', () => { run.index++; renderPracticeQuestion(); });
  $('#practice-stage').append(box, next);
}

async function finishPractice() {
  const run = practiceRun;
  try {
    await api('/api/practice/finish', { method: 'POST', body: JSON.stringify({ playerId, nickname, id: run.id, score: run.score, correct: run.correct, total: run.questions.length }) });
  } catch (error) { showToast(error.message); }
  $('#practice-stage').innerHTML = `<div class="quiz-end"><div><div class="section-kicker">VÒNG LUYỆN HOÀN TẤT</div><div class="quiz-end-score">${run.score}</div><h2>${run.correct} / ${run.questions.length} câu đúng</h2><p class="fine-print">Thành tích này chỉ lưu trong lịch sử luyện tập.</p><button class="button button-dark" id="practice-again">Luyện thêm vòng nữa <span>↗</span></button></div></div>`;
  $('#practice-again').addEventListener('click', () => $('#practice-form').requestSubmit());
  loadPracticeHistory();
}

async function loadPracticeHistory() {
  if (!nickname) return;
  try {
    const { rows } = await api(`/api/practice/history?playerId=${encodeURIComponent(playerId)}`);
    $('#practice-history').innerHTML = rows.length ? rows.map((row) => `<div class="history-row"><span>${new Date(row.completedAt).toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' })} · ${row.correct}/${row.total} đúng</span><span>${row.score} điểm</span></div>`).join('') : '<div class="empty-state">Các lượt luyện của bạn sẽ hiện ở đây.</div>';
  } catch { /* Lịch sử không ảnh hưởng phiên luyện. */ }
}

async function loadLeaderboard(week) {
  if (!week) return;
  try {
    const { rows } = await api(`/api/leaderboard?week=${encodeURIComponent(week)}`);
    $('#ranking-week').textContent = formatWeek(week);
    $('#full-leaderboard').innerHTML = '<div class="full-rank-row header"><span>HẠNG</span><span>NGƯỜI CHƠI</span><span>CÂU ĐÚNG</span><span>ĐIỂM</span></div>';
    drawLeaderboard(rows, '#full-leaderboard');
  } catch (error) { showToast(error.message); }
}

$('#week-select').addEventListener('change', () => loadLeaderboard($('#week-select').value));

let bankDebounce;
$('#bank-search').addEventListener('input', () => { bankPage = 1; clearTimeout(bankDebounce); bankDebounce = setTimeout(loadBank, 180); });
$('#bank-topic').addEventListener('change', () => { bankPage = 1; loadBank(); });
$('#bank-difficulty').addEventListener('change', () => { bankPage = 1; loadBank(); });

async function loadBank() {
  const params = new URLSearchParams({ q: $('#bank-search').value, topic: $('#bank-topic').value, difficulty: $('#bank-difficulty').value });
  try {
    const data = await api(`/api/questions?${params}`);
    $('#bank-count').textContent = `${data.total} câu`;
    const pages = Math.ceil(data.total / bankPageSize);
    const pageData = await api(`/api/questions?${new URLSearchParams({ q: $('#bank-search').value, topic: $('#bank-topic').value, difficulty: $('#bank-difficulty').value, limit: bankPage * bankPageSize })}`);
    const shown = pageData.questions.slice((bankPage - 1) * bankPageSize, bankPage * bankPageSize);
    $('#question-list').innerHTML = shown.length ? shown.map((question) => `<article class="question-card"><div class="question-card-head"><span class="question-kind">${escapeHtml(question.kindLabel || question.kind)} · ${escapeHtml(question.topic)}</span><span class="question-difficulty">${escapeHtml(question.difficultyLabel || `Độ khó ${question.difficulty}`)}</span></div><h3>${escapeHtml(question.prompt)}</h3><div class="question-options">${question.options.map((option, index) => `<span class="${index === question.correctIndex ? 'is-answer' : ''}">${String.fromCharCode(65 + index)}. ${escapeHtml(option)}${index === question.correctIndex ? ' ✓' : ''}</span>`).join('')}</div><p class="question-explanation"><b>Giải thích:</b> ${escapeHtml(question.explanation)}</p><div class="question-card-foot"><span>${escapeHtml(question.sourceLabel || 'Mini School')}</span><span>${escapeHtml(question.kindLabel || question.kind)}</span></div></article>`).join('') : '<div class="empty-state">Không tìm thấy câu hỏi phù hợp.</div>';
    $('#bank-pagination').innerHTML = Array.from({ length: Math.min(pages, 7) }, (_, index) => `<button class="page-button ${bankPage === index + 1 ? 'active' : ''}" data-page="${index + 1}">${index + 1}</button>`).join('');
    $$('.page-button', $('#bank-pagination')).forEach((button) => button.addEventListener('click', () => { bankPage = Number(button.dataset.page); loadBank(); window.scrollTo({ top: 0, behavior: 'smooth' }); }));
  } catch (error) { showToast(error.message); }
}

$('#hero-action').addEventListener('click', () => navigate('practice'));

updateName();
loadBootstrap();
if (!nickname) setTimeout(() => { if (!nickname && !$('#nickname-dialog').open) $('#nickname-dialog').showModal(); }, 600);
loadPracticeHistory();
const initialView = location.hash.slice(1);
if (initialView && initialView !== 'home') navigate(initialView);