const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const { randomBytes } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const path = require('node:path');
const read = (name) => fs.readFileSync(path.join(__dirname, name), 'utf8');
const localSetting = (file) => (fs.existsSync(path.join(__dirname, file)) ? read(file).trim() : '');
const invite = process.env.GPA_INVITE || localSetting('invite.txt') || randomBytes(20).toString('hex');
if (!/^[a-f0-9]{40}$/.test(invite)) throw Error('Invalid invitation');
const test = process.argv.includes('--test');
if (!test) process.title = 'GPA Web - Giu cua so nay mo de su dung QR';
const port = test ? 18444 : 18443;
const target = test ? 18889 : 8888;
const localOrigin = 'http://127.0.0.1:' + port;
const origin = test ? localOrigin : process.env.GPA_ORIGIN || localSetting('origin.txt') || localOrigin;
const secure = origin !== localOrigin;
if (secure && (!origin.startsWith('https://') || new URL(origin).origin !== origin))
  throw Error('GPA_ORIGIN must be an HTTPS origin without a path.');
const pages = new Map();
for (const [url, name, type] of [
  ['/', 'index.html', 'text/html'],
  ['/catalog.json', 'catalog.json', 'application/json'],
  ['/catalog.js', 'catalog.js', 'text/javascript'],
  ['/app.js', 'app.js', 'text/javascript'],
  ['/app.css', 'app.css', 'text/css'],
]) {
  const data = read(name);
  pages.set(url, { data, compressed: gzipSync(data), type: type + '; charset=utf-8' });
}
for (const asset of [
  'regular.woff2',
  'fill.woff2',
  'inter-vietnamese-wght-normal.woff2',
  'inter-latin-wght-normal.woff2',
  'licenses.txt',
]) {
  const data = fs.readFileSync(path.join(__dirname, asset));
  pages.set('/' + asset, {
    data,
    type: asset.endsWith('.woff2') ? 'font/woff2' : 'text/plain; charset=utf-8',
  });
}
const sessions = new Map(),
  counts = new Map();
const random = () => randomBytes(32).toString('hex');
const name = secure ? '__Host-gpa' : 'gpa_dev';
const rememberSeconds = 7 * 24 * 60 * 60;
function draftValid(rows) {
  return (
    Array.isArray(rows) &&
    rows.length <= 80 &&
    rows.every(
      (row) =>
        Array.isArray(row) &&
        (row.length === 4 ||
          (row.length === 5 &&
            typeof row[4] === 'string' &&
            /^(?:[A-Z]{2,8}[0-9]{2,5}[A-Z]?)?$/.test(row[4]))) &&
        typeof row[0] === 'string' &&
        row[0].length <= 150 &&
        [row[1], row[2]].every((n) => typeof n === 'string' && n.length <= 30) &&
        typeof row[3] === 'boolean',
    )
  );
}
const expire = () => Date.now() + 3600000;
setInterval(() => {
  for (const [k, s] of sessions) if (s.until < Date.now()) sessions.delete(k);
  counts.clear();
}, 60000).unref();
function count(k, max) {
  const n = (counts.get(k) || 0) + 1;
  counts.set(k, n);
  return n <= max;
}
const actions = new Set([
  'REGISTER',
  'LOGIN',
  'GET_TRANSCRIPT',
  'CALC_GPA',
  'SAVE_RECORD',
  'SIMULATE_TARGET',
  'EXPORT_CSV',
]);
function request(action, token, payload) {
  return new Promise((resolve, reject) => {
    const s = net.createConnection({ host: '127.0.0.1', port: target });
    let reply = '';
    const fail = () => {
      s.destroy();
      reject(Error('GPA unavailable'));
    };
    s.setTimeout(12000, fail);
    s.setEncoding('utf8');
    s.on('error', fail);
    s.on('close', () => reject(Error('Connection closed')));
    s.once('connect', () => s.write(JSON.stringify({ action, token, payload }) + '\n'));
    s.on('data', (chunk) => {
      reply += chunk;
      if (reply.length > 4 * 1024 * 1024) return fail();
      if (reply.includes('\n')) {
        try {
          resolve(JSON.parse(reply.split('\n')[0]));
        } catch {
          fail();
        }
        s.destroy();
      }
    });
  });
}
function valid(p, a) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return false;
  const text = (x, n) => typeof x === 'string' && x.trim() && x.length <= n && !/[\x00-\x1f]/.test(x);
  if (a === 'LOGIN' || a === 'REGISTER')
    return (
      text(p.studentId, 60) &&
      text(p.password, 200) &&
      (a === 'LOGIN' || (text(p.fullName, 120) && p.password.trim().length >= 4))
    );
  if (a === 'CALC_GPA' || a === 'SAVE_RECORD')
    return (
      (a !== 'SAVE_RECORD' || text(p.semesterName, 100)) &&
      Array.isArray(p.courses) &&
      p.courses.length > 0 &&
      p.courses.length <= 80 &&
      p.courses.every(
        (c) =>
          c &&
          text(c.courseName, 150) &&
          Number.isInteger(c.credits) &&
          (c.credits > 0 || (c.excluded === true && c.credits === 0)) &&
          (!c.courseCode ||
            (typeof c.courseCode === 'string' && /^[A-Z]{2,8}[0-9]{2,5}[A-Z]?$/.test(c.courseCode))) &&
          c.credits <= 20 &&
          Number.isFinite(c.score10) &&
          c.score10 >= 0 &&
          c.score10 <= 10 &&
          typeof c.excluded === 'boolean',
      )
    );
  if (a === 'SIMULATE_TARGET')
    return (
      [p.currentCpa, p.targetCpa].every((n) => Number.isFinite(n) && n >= 0 && n <= 4) &&
      [p.earnedCredits, p.remainingCredits].every((n) => Number.isInteger(n) && n >= 0 && n <= 100000) &&
      p.remainingCredits > 0
    );
  return Object.keys(p).length === 0;
}
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
let calculator;
function evaluateGuest(action, payload) {
  if (!calculator) {
    const compiled = fs.existsSync(path.join(__dirname, 'GuestCalculator.class'));
    const classpath = (
      compiled
        ? [__dirname, path.resolve(__dirname, '../lib/*')]
        : [path.resolve(__dirname, '../target/classes'), path.resolve(__dirname, '../target/dependency/*')]
    ).join(path.delimiter);
    const entry = compiled ? 'GuestCalculator' : path.join(__dirname, 'GuestCalculator.java');
    const proc = spawn('java', ['-Xmx80m', '-cp', classpath, entry], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const waiting = [];
    const worker = { proc, waiting };
    calculator = worker;
    function stop() {
      if (calculator === worker) calculator = null;
      if (!proc.killed) proc.kill();
      for (const job of waiting.splice(0)) {
        clearTimeout(job.timer);
        job.reject(Error('Guest calculation unavailable'));
      }
    }
    proc.on('error', stop);
    proc.on('close', stop);
    proc.stdin.on('error', stop);
    createInterface({ input: proc.stdout }).on('line', (line) => {
      const job = waiting.shift();
      if (!job) return stop();
      clearTimeout(job.timer);
      try {
        job.resolve(JSON.parse(line));
      } catch (err) {
        job.reject(err);
      }
    });
    worker.stop = stop;
  }
  const worker = calculator;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(worker.stop, 12000);
    worker.waiting.push({ resolve, reject, timer });
    worker.proc.stdin.write(JSON.stringify({ action, payload }) + '\n');
  });
}
function validationMessage(message) {
  return typeof message === 'string' && /^(Trùng môn ở dòng |Mỗi dòng chỉ nhập một mã môn)/.test(message)
    ? message
    : 'Vui lòng kiểm tra dữ liệu.';
}
function validGuest(action, payload) {
  if (action === 'CALC_GPA' || action === 'SIMULATE_TARGET') return valid(payload, action);
  return (
    (action === 'GET_TRANSCRIPT' || action === 'EXPORT_CSV') &&
    Array.isArray(payload?.terms) &&
    payload.terms.length <= 50 &&
    payload.terms.every((t) => valid(t, 'SAVE_RECORD'))
  );
}

let inFlight = 0;
const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data:",
  );
  const send = (code, message, data = {}) => {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ message, data }));
  };
  const page = pages.get(req.url);
  if (page && req.method === 'GET') {
    const zip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (zip && page.compressed) res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Type', page.type);
    return res.end(zip && page.compressed ? page.compressed : page.data);
  }
  if (req.url !== '/api' || req.method !== 'POST') return send(404, 'Không tìm thấy.');
  if (req.headers.origin !== origin || req.headers['content-type'] !== 'application/json')
    return send(403, 'Yêu cầu không hợp lệ.');
  let msg;
  try {
    let bytes = 0,
      parts = [];
    for await (const part of req) {
      bytes += part.length;
      if (bytes > 65536) return send(413, 'Danh sách quá dài.');
      parts.push(part);
    }
    msg = JSON.parse(Buffer.concat(parts).toString());
  } catch {
    return send(400, 'Dữ liệu không hợp lệ.');
  }
  const { action: a, payload: p = {} } = msg || {};
  const sid = (req.headers.cookie || '')
    .split('; ')
    .find((c) => c.startsWith(name + '='))
    ?.slice(name.length + 1);
  let s = sessions.get(sid);
  if (s && s.until < Date.now()) {
    sessions.delete(sid);
    s = null;
  }
  function issue(token, user, remember = false) {
    if (sid) sessions.delete(sid);
    // A remembered cookie holds the opaque Java token. SQLite stores its digest only.
    const id = remember ? 'r.' + token : random();
    sessions.set(id, {
      token,
      user,
      remember,
      until: remember ? Date.now() + rememberSeconds * 1000 : expire(),
    });
    res.setHeader(
      'Set-Cookie',
      name +
        '=' +
        id +
        '; Path=/; HttpOnly; SameSite=Strict' +
        (secure ? '; Secure' : '') +
        (remember ? '; Max-Age=' + rememberSeconds : ''),
    );
  }
  let restored = null;
  if ((s?.token && a === 'OPEN') || (!s && /^r\.[a-f0-9-]{36}$/.test(sid || ''))) {
    if (inFlight >= 12 || !count('resume', 600)) return send(429, 'Hãy thử lại sau ít phút.');
    inFlight++;
    try {
      const token = s?.token || sid.slice(2);
      const resume = await request('RESUME', token, {});
      if (resume.status === 'SUCCESS') {
        const { studentId, fullName, draft } = resume.data;
        if (!s) {
          s = {
            token,
            user: { studentId, fullName },
            remember: true,
            until: Date.now() + rememberSeconds * 1000,
          };
          sessions.set(sid, s);
        }
        restored = { studentId, fullName, draft };
      } else if (resume.code === 401) {
        sessions.delete(sid);
        s = null;
      } else return send(503, 'Chưa khôi phục được phiên. Hãy thử lại.');
    } catch {
      return send(503, 'Máy chủ đang khởi động. Hãy thử lại.');
    } finally {
      inFlight--;
    }
  }
  if (a === 'OPEN') {
    if (!s && msg.invite !== invite) return send(403, 'Hãy quét lại mã QR hoặc mở liên kết được chia sẻ.');
    if (!s) {
      if (sessions.size >= 2000 || !count('opens', 300)) return send(429, 'Vui lòng thử lại sau một phút.');
      issue(null, null);
    }
    return send(200, 'OK', { user: restored });
  }
  if (!s) return send(403, 'Phiên đã hết hạn. Hãy tải lại trang.');
  if (!s.remember) s.until = expire();
  if (msg.guest === true) {
    if (!validGuest(a, p)) return send(400, 'Kiểm tra lại thông tin đã nhập.');
    if (!count('guest:' + sid, 100) || inFlight >= 12) return send(429, 'Vui lòng thử lại sau một phút.');
    inFlight++;
    try {
      const data = await evaluateGuest(a, p);
      if (data?.validation) return send(400, validationMessage(data.validation));
      if (data == null) return send(400, 'Kiểm tra lại điểm và tín chỉ.');
      return send(200, 'OK', data);
    } catch {
      return send(503, 'Chưa thể tính điểm. Hãy thử lại.');
    } finally {
      inFlight--;
    }
  }
  if (s.user && msg.studentId !== s.user.studentId && !['LOGIN', 'REGISTER'].includes(a))
    return send(403, 'Tài khoản đã thay đổi. Vui lòng tải lại.');
  if (a === 'DRAFT') {
    if (!s.user || !draftValid(p?.rows)) return send(400, 'Bản nháp không hợp lệ.');
    if (!count('draft:' + sid, 150)) return send(429, 'Hãy thử lại.');
    try {
      const result = await request('DRAFT', s.token, { rows: p.rows });
      if (result.code !== 200) return send(result.code === 401 ? 401 : 400, 'Chưa lưu được bản nháp.');
      return send(200, 'OK');
    } catch {
      return send(503, 'Chưa đồng bộ được bản nháp.');
    }
  }
  if (a === 'LOGOUT') {
    try {
      if (s.token && (await request('LOGOUT', s.token, {})).code !== 200) throw Error();
    } catch {
      return send(503, 'Chưa đăng xuất được. Vui lòng thử lại.');
    }
    issue(null, null);
    return send(200, 'Đã đăng xuất.');
  }
  if (!actions.has(a) || !valid(p, a)) return send(400, 'Kiểm tra lại các trường đã nhập.');
  if (!s.token && !['REGISTER', 'LOGIN'].includes(a)) return send(401, 'Vui lòng đăng nhập.');
  if (
    !count('session:' + sid, 120) ||
    inFlight >= 12 ||
    ((a === 'REGISTER' || a === 'LOGIN') &&
      (!count('auth:' + sid, 15) || !count('id:' + p.studentId.trim(), 25) || !count('auth', 200)))
  )
    return send(429, 'Có nhiều yêu cầu. Vui lòng thử lại sau một phút.');
  inFlight++;
  try {
    const r = await request(
      a,
      s.token,
      a === 'LOGIN' ? { studentId: p.studentId, password: p.password, remember: msg.remember === true } : p,
    );
    if (r.status !== 'SUCCESS') {
      if (r.code === 401 && a !== 'LOGIN') {
        issue(null, null);
        return send(401, 'Phiên đã kết thúc. Vui lòng đăng nhập lại.');
      }
      if (r.code === 409) return send(409, 'Mã sinh viên đã được đăng ký.');
      if (r.code === 401) return send(401, 'Mã sinh viên hoặc mật khẩu chưa đúng.');
      return send(
        r.code === 400 ? 400 : 502,
        r.code === 400 ? validationMessage(r.message) : 'Máy chủ chưa xử lý được yêu cầu.',
      );
    }
    if (a === 'LOGIN') {
      const { studentId, fullName, sessionToken } = r.data;
      issue(sessionToken, { studentId, fullName }, msg.remember === true);
      return send(200, 'OK', { studentId, fullName, draft: r.data.draft });
    }

    return send(200, 'OK', r.data);
  } catch {
    send(
      503,
      a === 'SAVE_RECORD'
        ? 'Chưa xác nhận được. Kiểm tra bảng điểm trước khi lưu lại.'
        : 'Chưa kết nối được máy chủ GPA. Hãy thử lại.',
    );
  } finally {
    inFlight--;
  }
});
server.requestTimeout = 15000;
server.headersTimeout = 10000;
server.maxConnections = 100;
server.listen(port, '127.0.0.1', () => {
  console.log('Remote GPA Web listening on 127.0.0.1:' + port);
  if (!secure && !test) console.log('Local invitation: ' + origin + '/#' + invite);
});
