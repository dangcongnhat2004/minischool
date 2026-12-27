const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const QUESTIONS_FILE = path.join(ROOT, '..', 'cau-hoi-meme-truong-con-tu-nhom.json');
const PORT = Number(process.env.PORT || 3000);
const TIME_LIMIT_SECONDS = 20;
const MAX_WEEKLY_ATTEMPTS = 3;
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;
const questions = JSON.parse(fs.readFileSync(QUESTIONS_FILE, 'utf8')).questions;
const db = new DatabaseSync(path.join(ROOT, 'minischool.sqlite'));

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS contest_attempts (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL,
    nickname TEXT NOT NULL,
    week TEXT NOT NULL,
    score INTEGER NOT NULL DEFAULT 0,
    correct INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 20,
    status TEXT NOT NULL DEFAULT 'in_progress',
    state TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT
  );
  CREATE INDEX IF NOT EXISTS contest_week_idx ON contest_attempts(week, status);
  CREATE TABLE IF NOT EXISTS practice_history (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL,
    nickname TEXT NOT NULL,
    score INTEGER NOT NULL,
    correct INTEGER NOT NULL,
    total INTEGER NOT NULL,
    completed_at TEXT NOT NULL
  );
`);

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function vietnamNow() {
  return new Date(Date.now() + VIETNAM_OFFSET_MS);
}

function isoWeek(date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((day - yearStart) / 86400000) + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function contestCalendar() {
  const local = vietnamNow();
  const weekday = local.getUTCDay();
  const open = weekday === 6 || weekday === 0;
  const localMidnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const start = open
    ? localMidnight - (weekday === 0 ? 86400000 : 0) - VIETNAM_OFFSET_MS
    : localMidnight + ((6 - weekday + 7) % 7) * 86400000 - VIETNAM_OFFSET_MS;
  const end = start + 2 * 86400000;
  const contestSaturday = new Date(start + VIETNAM_OFFSET_MS);
  return { open, week: isoWeek(contestSaturday), start, end, now: Date.now() };
}

function seededShuffle(items, seedText) {
  let seed = 2166136261;
  for (const char of seedText) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  const random = () => {
    seed += 0x6d2b79f5;
    let value = seed;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

function contestQuestions(week) {
  return seededShuffle(questions, `minischool:${week}`).slice(0, 20);
}

function publicQuestion(question) {
  return { id: question.id, prompt: question.prompt, options: question.options };
}

function sendJson(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1024 * 1024) reject(new Error('Yêu cầu quá lớn'));
    });
    request.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); } catch { reject(new Error('JSON không hợp lệ')); }
    });
    request.on('error', reject);
  });
}

function cleanPlayer(body) {
  const playerId = String(body.playerId || '');
  const nickname = String(body.nickname || '').trim().replace(/\s+/g, ' ').slice(0, 24);
  if (!/^[\w-]{8,80}$/.test(playerId) || !nickname) throw new Error('Nhập biệt danh để tiếp tục.');
  return { playerId, nickname };
}

function attemptCount(playerId, week) {
  return db.prepare('SELECT COUNT(*) AS count FROM contest_attempts WHERE player_id = ? AND week = ?').get(playerId, week).count;
}

function leaderboard(week) {
  const rows = db.prepare(`
    SELECT player_id AS playerId, nickname, score, correct, completed_at AS completedAt
    FROM (
      SELECT player_id, nickname, score, correct, completed_at,
        ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY score DESC, correct DESC, completed_at ASC) AS attempt_rank
      FROM contest_attempts WHERE week = ? AND status = 'completed'
    ) WHERE attempt_rank = 1
    ORDER BY score DESC, correct DESC, completedAt ASC LIMIT 100
  `).all(week);
  return rows.map((row, index) => ({ rank: index + 1, ...row }));
}

function contestStatus(playerId) {
  const calendar = contestCalendar();
  const used = playerId ? attemptCount(playerId, calendar.week) : 0;
  return {
    ...calendar,
    startsAt: calendar.start,
    endsAt: calendar.end,
    usedAttempts: used,
    attemptsRemaining: Math.max(0, MAX_WEEKLY_ATTEMPTS - used),
    timeLimit: TIME_LIMIT_SECONDS,
  };
}

function resultFor(question, answer, elapsed) {
  const correct = answer !== null && Number(answer) === question.correctIndex && elapsed <= TIME_LIMIT_SECONDS;
  const points = correct ? 100 + Math.max(0, Math.floor((TIME_LIMIT_SECONDS - elapsed) * 2)) : 0;
  return {
    correct,
    points,
    correctIndex: question.correctIndex,
    correctAnswer: question.correctAnswer,
    explanation: question.explanation,
    sourceLabel: question.sourceLabel,
    elapsed,
  };
}

function activeQuestion(attempt, state) {
  const question = questions.find((item) => item.id === state.questionIds[state.index]);
  const now = Date.now();
  const deadline = state.questionStartedAt + TIME_LIMIT_SECONDS * 1000;
  return {
    attemptId: attempt.id,
    number: state.index + 1,
    total: state.questionIds.length,
    question: publicQuestion(question),
    deadline,
    remainingMs: Math.max(0, deadline - now),
    score: state.score,
    correct: state.correct,
  };
}

async function handleApi(request, response, url) {
  const { pathname, searchParams } = url;
  if (request.method === 'GET' && pathname === '/api/bootstrap') {
    const playerId = searchParams.get('playerId') || '';
    const status = contestStatus(playerId);
    const weeks = db.prepare("SELECT DISTINCT week FROM contest_attempts WHERE status = 'completed' ORDER BY week DESC").all().map((row) => row.week);
    return sendJson(response, 200, {
      ...status,
      questionCount: questions.length,
      topics: [...new Set(questions.map((question) => question.topic))].sort((a, b) => a.localeCompare(b, 'vi')),
      weeks: [...new Set([status.week, ...weeks])],
      leaderboard: leaderboard(status.week),
    });
  }
  if (request.method === 'GET' && pathname === '/api/leaderboard') {
    const week = searchParams.get('week') || contestCalendar().week;
    return sendJson(response, 200, { week, rows: leaderboard(week) });
  }
  if (request.method === 'GET' && pathname === '/api/questions') {
    const query = (searchParams.get('q') || '').toLocaleLowerCase('vi');
    const topic = searchParams.get('topic') || '';
    const difficulty = Number(searchParams.get('difficulty') || 0);
    const limit = Math.min(100, Math.max(1, Number(searchParams.get('limit') || 100)));
    const results = questions.filter((question) =>
      (!topic || question.topic === topic) &&
      (!difficulty || question.difficulty === difficulty) &&
      (!query || `${question.prompt} ${question.options.join(' ')} ${question.topic}`.toLocaleLowerCase('vi').includes(query))
    );
    return sendJson(response, 200, { total: results.length, questions: results.slice(0, limit) });
  }
  if (request.method === 'GET' && pathname === '/api/practice/history') {
    const playerId = searchParams.get('playerId') || '';
    const rows = db.prepare('SELECT score, correct, total, completed_at AS completedAt FROM practice_history WHERE player_id = ? ORDER BY completed_at DESC LIMIT 10').all(playerId);
    return sendJson(response, 200, { rows });
  }
  if (request.method !== 'POST') return sendJson(response, 405, { error: 'Phương thức không được hỗ trợ.' });
  const body = await readBody(request);

  if (pathname === '/api/practice/start') {
    const player = cleanPlayer(body);
    const count = Number(body.count);
    if (![10, 20, 30].includes(count)) return sendJson(response, 400, { error: 'Chọn 10, 20 hoặc 30 câu.' });
    const selected = questions.filter((question) =>
      (!body.topic || question.topic === body.topic) &&
      (!body.difficulty || question.difficulty === Number(body.difficulty))
    );
    if (selected.length < count) return sendJson(response, 400, { error: `Bộ lọc chỉ có ${selected.length} câu, chưa đủ ${count}.` });
    const chosen = seededShuffle(selected, randomUUID()).slice(0, count);
    const id = randomUUID();
    return sendJson(response, 200, {
      id,
      questions: chosen.map((question) => ({
        ...publicQuestion(question),
        correctIndex: question.correctIndex,
        correctAnswer: question.correctAnswer,
        explanation: question.explanation,
      })),
      player,
      startedAt: Date.now(),
    });
  }

  if (pathname === '/api/practice/finish') {
    const player = cleanPlayer(body);
    const { id, correct, score, total } = body;
    if (!id || !Number.isInteger(correct) || !Number.isInteger(score) || !Number.isInteger(total)) return sendJson(response, 400, { error: 'Kết quả luyện tập không hợp lệ.' });
    db.prepare('INSERT INTO practice_history (id, player_id, nickname, score, correct, total, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, player.playerId, player.nickname, score, correct, total, new Date().toISOString());
    return sendJson(response, 200, { saved: true });
  }

  if (pathname === '/api/contest/start') {
    const player = cleanPlayer(body);
    const calendar = contestCalendar();
    if (!calendar.open) return sendJson(response, 403, { error: 'Contest chỉ mở vào thứ Bảy và Chủ nhật theo giờ Việt Nam.' });
    const active = db.prepare("SELECT * FROM contest_attempts WHERE player_id = ? AND week = ? AND status = 'in_progress' LIMIT 1").get(player.playerId, calendar.week);
    if (active) {
      const state = JSON.parse(active.state);
      return sendJson(response, 200, { ...activeQuestion(active, state), resumed: true });
    }
    if (attemptCount(player.playerId, calendar.week) >= MAX_WEEKLY_ATTEMPTS) return sendJson(response, 403, { error: 'Bạn đã dùng hết 3 lượt thi của tuần này.' });
    const chosen = contestQuestions(calendar.week);
    const id = randomUUID();
    const state = { questionIds: chosen.map((question) => question.id), index: 0, score: 0, correct: 0, questionStartedAt: Date.now() };
    db.prepare('INSERT INTO contest_attempts (id, player_id, nickname, week, total, state, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, player.playerId, player.nickname, calendar.week, chosen.length, JSON.stringify(state), new Date().toISOString());
    return sendJson(response, 200, activeQuestion({ id }, state));
  }

  if (pathname === '/api/contest/answer') {
    const player = cleanPlayer(body);
    const attempt = db.prepare("SELECT * FROM contest_attempts WHERE id = ? AND player_id = ? AND status = 'in_progress'").get(body.attemptId, player.playerId);
    if (!attempt) return sendJson(response, 404, { error: 'Không tìm thấy lượt thi đang hoạt động.' });
    const calendar = contestCalendar();
    if (!calendar.open || calendar.week !== attempt.week) return sendJson(response, 403, { error: 'Contest đã khóa; lượt thi này không thể tiếp tục.' });
    const state = JSON.parse(attempt.state);
    if (Number(body.number) !== state.index + 1) return sendJson(response, 409, { error: 'Câu trả lời không đúng thứ tự.' });
    const question = questions.find((item) => item.id === state.questionIds[state.index]);
    const elapsed = Math.max(0, (Date.now() - state.questionStartedAt) / 1000);
    const feedback = resultFor(question, body.answer, elapsed);
    state.score += feedback.points;
    if (feedback.correct) state.correct++;
    state.index++;
    if (state.index === state.questionIds.length) {
      db.prepare("UPDATE contest_attempts SET score = ?, correct = ?, status = 'completed', state = ?, completed_at = ? WHERE id = ?")
        .run(state.score, state.correct, JSON.stringify(state), new Date().toISOString(), attempt.id);
      return sendJson(response, 200, { feedback, finished: true, score: state.score, correct: state.correct, total: state.questionIds.length, week: attempt.week });
    }
    state.questionStartedAt = Date.now();
    db.prepare('UPDATE contest_attempts SET score = ?, correct = ?, state = ? WHERE id = ?').run(state.score, state.correct, JSON.stringify(state), attempt.id);
    return sendJson(response, 200, { feedback, finished: false, next: activeQuestion(attempt, state) });
  }

  return sendJson(response, 404, { error: 'Không tìm thấy API.' });
}

function serveStatic(response, pathname) {
  const requested = pathname === '/' ? '/index.html' : decodeURIComponent(pathname);
  const file = path.resolve(PUBLIC, `.${requested}`);
  if (!file.startsWith(`${PUBLIC}${path.sep}`) && file !== path.join(PUBLIC, 'index.html')) {
    response.writeHead(403);
    return response.end('Forbidden');
  }
  fs.readFile(file, (error, content) => {
    if (error) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return response.end('Không tìm thấy trang.');
    }
    response.writeHead(200, { 'Content-Type': mimeTypes[path.extname(file)] || 'application/octet-stream' });
    response.end(content);
  });
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  try {
    if (url.pathname.startsWith('/api/')) await handleApi(request, response, url);
    else if (request.method === 'GET') serveStatic(response, url.pathname);
    else sendJson(response, 405, { error: 'Phương thức không được hỗ trợ.' });
  } catch (error) {
    sendJson(response, 400, { error: error.message || 'Yêu cầu không hợp lệ.' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Mini School đang chạy tại http://localhost:${PORT}`);
  console.log(`Đã nạp ${questions.length} câu hỏi; SQLite: minischool.sqlite`);
});