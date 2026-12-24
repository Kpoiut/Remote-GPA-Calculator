'use strict';
const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
function icon(key) {
  const node = el('i', null, 'i i-' + key);
  node.setAttribute('aria-hidden', 'true');
  return node;
}
const fmt = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
  useGrouping: false,
  roundingMode: 'halfExpand',
}).format;
const nav = document.querySelector('nav'),
  modal = $('modal');
let user = null,
  registering = false,
  toast,
  working = false,
  previousFocus,
  historyReady = false;
const mobile = () => matchMedia('(max-width:780px)').matches;

// A static, low-contrast contour pattern is only painted on the sign-in screen.
function drawWaves() {
  const canvas = $('waves');
  if (!canvas.clientWidth || !canvas.clientHeight) return;
  const ctx = canvas.getContext('2d'),
    w = canvas.clientWidth,
    h = canvas.clientHeight,
    dpr = Math.min(devicePixelRatio, 2);
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  ctx.scale(dpr, dpr);
  const fade = ctx.createLinearGradient(0, 0, 0, h);
  fade.addColorStop(0, '#d6eee56b');
  fade.addColorStop(1, '#93cbbb60');
  for (let layer = 0; layer < 2; layer++) {
    const draw = (t) => {
      ctx.beginPath();
      for (let i = 0; i <= 450; i++) {
        const x = i / 450;
        let y =
          layer === 0
            ? 0.76 - 0.57 * Math.pow(1 - x, 3) + 0.13 * Math.sin(7.6 * x - 1.35 + t * 1.7)
            : 0.61 - 0.49 * Math.pow(x, 3) + 0.16 * Math.sin(6.5 * x + 0.05 - t * 1.7);
        y += t * (0.53 + 0.17 * Math.cos(8 * x));
        ctx.lineTo(x * w, y * h);
      }
    };
    draw(0);
    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.fillStyle = fade;
    ctx.fill();
    ctx.lineWidth = 0.65;
    for (let n = 0; n < 45; n++) {
      draw(n / 44);
      ctx.strokeStyle = layer ? 'rgba(41,133,110,.15)' : 'rgba(52,136,112,.14)';
      ctx.stroke();
    }
  }
}
new ResizeObserver(drawWaves).observe($('waves'));
function tell(message = '', error = false) {
  clearTimeout(toast);
  $('msg').textContent = message;
  $('msg').className = error ? 'error' : '';
  if (message) toast = setTimeout(() => tell(), error ? 7000 : 4000);
}
function errorText(id, text = '') {
  const field = $(id);
  field.hidden = !text;
  field.textContent = text;
}
function report(e) {
  if (modal.open && !$('saveForm').hidden) errorText('saveError', e.message);
  else if (!$('auth').hidden) errorText('authError', e.message);
  else tell(e.message, true);
}
async function run(fn, trigger) {
  if (working) return;
  working = true;
  tell();
  errorText('authError');
  errorText('saveError');
  const controls = [...document.querySelectorAll('button:not(#dismiss):not(#ok)')];
  controls.forEach((b) => b.setAttribute('aria-disabled', 'true'));
  const wait = setTimeout(() => trigger?.classList.add('pending'), 180);
  try {
    await fn();
  } catch (e) {
    report(e);
  } finally {
    working = false;
    clearTimeout(wait);
    trigger?.classList.remove('pending');
    controls.forEach((b) => b.removeAttribute('aria-disabled'));
  }
}
document.addEventListener(
  'click',
  (e) => {
    if (working && e.target.closest('button[aria-disabled=true]')) {
      e.preventDefault();
      e.stopPropagation();
    }
  },
  true,
);
const invite = location.hash.slice(1);
const temporaryTerms = [];
let draftTimer,
  dirty = false,
  pendingDraft;
function changed() {
  if (!user || guestMode()) return;
  dirty = true;
  $('sync').textContent = 'Đang lưu…';
  clearTimeout(draftTimer);
  draftTimer = setTimeout(flushDraft, 420);
}
function flushDraft() {
  clearTimeout(draftTimer);
  if (!user || guestMode() || !dirty) return pendingDraft;
  const owner = user;
  const rows = [...$('rows').children].map((row) => {
    const [name, credits, score, included] = row.querySelectorAll('input');
    return [name.value, credits.value, score.value, included.checked, row.dataset.code || ''];
  });
  if (!rows.some((r) => r[0] || r[2])) rows.length = 0;
  dirty = false;
  const send = async () => {
    if (user !== owner) return;
    try {
      const r = await fetch('/api', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({ action: 'DRAFT', studentId: owner.studentId, payload: { rows } }),
      });
      if (!r.ok) throw Error();
      if (owner === user && !dirty) $('sync').textContent = 'Đã lưu nháp';
    } catch {
      if (user === owner) {
        dirty = true;
        $('sync').textContent = 'Chưa lưu nháp';
        tell('Chưa đồng bộ được bản nháp.', true);
      }
    }
  };
  pendingDraft = pendingDraft ? pendingDraft.then(send) : send();
  return pendingDraft;
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flushDraft();
});
window.addEventListener('pagehide', flushDraft);
window.addEventListener('online', flushDraft);
const guestMode = () => user?.guest === true;
function saveLabel() {
  return guestMode() ? 'Giữ tạm' : 'Lưu học kỳ';
}
async function api(action, payload = {}) {
  let r, b;
  const guest = guestMode();
  if (guest && (action === 'GET_TRANSCRIPT' || action === 'EXPORT_CSV')) payload = { terms: temporaryTerms };
  if (guest && action === 'SAVE_RECORD') {
    const updated = { terms: [...temporaryTerms, payload] };
    if (updated.terms.length > 50 || new Blob([JSON.stringify(updated)]).size > 63000)
      throw Error('Bảng tạm đã đầy. Hãy tải CSV trước khi thoát.');
    await api('GET_TRANSCRIPT_PREVIEW', updated);
    temporaryTerms.push(payload);
    return;
  }
  if (action === 'GET_TRANSCRIPT_PREVIEW') action = 'GET_TRANSCRIPT';
  try {
    r = await fetch('/api', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        payload,
        guest,
        studentId: user?.studentId,
        remember: action === 'LOGIN' && $('remember').checked,
        invite: action === 'OPEN' ? invite : undefined,
      }),
      signal: AbortSignal.timeout(22000),
    });
    b = await r.json();
  } catch {
    throw Error(
      action === 'SAVE_RECORD'
        ? 'Mất kết nối. Kiểm tra bảng điểm trước khi lưu lại.'
        : 'Chưa kết nối được. Kiểm tra Internet và thử lại.',
    );
  }
  if (!r.ok) {
    if (r.status === 401 && user) auth();
    if (r.status === 403 && action !== 'OPEN') {
      auth();
      throw Error('Phiên đã hết hạn. Hãy tải lại trang.');
    }
    throw Error(b.message);
  }
  return b.data;
}

function mask(hide) {
  $('pass').type = hide ? 'password' : 'text';
  $('reveal').setAttribute('aria-label', hide ? 'Hiện mật khẩu' : 'Ẩn mật khẩu');
  $('reveal').replaceChildren(icon(hide ? 'eye' : 'eye-slash'));
}
function swap(reg) {
  registering = reg;
  $('quick').hidden = reg;
  $('rememberLabel').hidden = reg;
  errorText('authError');
  $('authTitle').textContent = reg ? 'Tạo tài khoản' : 'Đăng nhập';
  $('fullLabel').hidden = !reg;
  const f = $('access').elements;
  f.fullName.required = reg;
  f.password.autocomplete = reg ? 'new-password' : 'current-password';
  f.password.minLength = reg ? 4 : 1;
  f.password.placeholder = reg ? 'Tối thiểu 4 ký tự' : 'Nhập mật khẩu';
  mask(true);
  $('submitAuth').querySelector('span').textContent = reg ? 'Tạo tài khoản' : 'Đăng nhập';
  $('prompt').textContent = reg ? 'Đã có tài khoản?' : 'Chưa có tài khoản?';
  $('toggle').textContent = reg ? 'Đăng nhập' : 'Đăng ký';
}
function auth() {
  if (modal.open) modal.close();
  clearTimeout(draftTimer);
  dirty = false;
  pendingDraft = null;
  temporaryTerms.length = 0;
  previousFocus = null;
  user = null;
  historyReady = false;
  document.body.className = 'logged-out';
  nav.hidden = true;
  $('profile').hidden = true;
  $('account').setAttribute('aria-expanded', 'false');
  $('workspace').hidden = true;
  $('identity').hidden = true;
  $('auth').hidden = false;
  $('access').reset();
  swap(false);
  $('simulate').reset();
  for (const f of $('simulate').elements) f.setCustomValidity('');
  for (const f of $('simulate').elements) {
    delete f.dataset.saved;
    delete f.dataset.precise;
  }
  $('stats').textContent = '';
  $('sync').textContent = '';
  window.coursePicker?.reset();
  $('saveError').textContent = '';
  $('semester').value = '';
  for (const id of ['who', 'name', 'sid', 'avatar', 'rows', 'gpa', 'cpa', 'terms', 'prediction'])
    $(id).replaceChildren();
  document.title = 'Đăng nhập · Remote GPA';
  window.scrollTo(0, 0);
}
$('guest').onclick = () => {
  $('access').reset();
  dashboard({ guest: true, fullName: 'Khách' });
};
$('toggle').onclick = () => {
  swap(!registering);
  tell();
};
$('reveal').onclick = () => mask($('pass').type === 'text');
$('access').onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    const f = $('access').elements;
    const data = { studentId: f.studentId.value.trim(), password: f.password.value };
    if (registering) {
      await api('REGISTER', { ...data, fullName: f.fullName.value.trim() });
      swap(false);
      tell('Tạo tài khoản thành công. Hãy đăng nhập.');
      return;
    }
    const info = await api('LOGIN', data);
    $('access').reset();
    await dashboard(info);
  }, $('submitAuth'));
};
function profile(open) {
  $('profile').hidden = !open;
  $('account').setAttribute('aria-expanded', String(open));
}
$('account').onclick = () => profile($('profile').hidden);
document.addEventListener('click', (e) => {
  if (!e.target.closest('#identity')) profile(false);
});
document.addEventListener('focusin', (e) => {
  if (!e.target.closest('#identity')) profile(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('profile').hidden) {
    profile(false);
    $('account').focus();
  }
});
$('logout').onclick = () =>
  run(async () => {
    if (!guestMode()) {
      await flushDraft();
      await api('LOGOUT');
    }
    auth();
  }, $('logout'));
function display(tab) {
  for (const b of nav.querySelectorAll('button')) {
    const selected = b.dataset.tab === tab;
    b.setAttribute('aria-pressed', String(selected));
    $(b.dataset.tab).hidden = !selected;
    if (selected) document.title = b.textContent.trim() + ' · Remote GPA';
  }
  profile(false);
  window.scrollTo(0, 0);
}
for (const b of nav.querySelectorAll('button'))
  b.onclick = () => {
    tell();
    display(b.dataset.tab);
    if (b.dataset.tab === 'history' || (b.dataset.tab === 'plan' && !historyReady)) {
      const ctl = b.dataset.tab === 'history' ? $('reload') : b;
      const fields = [...$('simulate').querySelectorAll('input')];
      fields.forEach((input) => (input.readOnly = true));
      run(async () => {
        try {
          await transcript();
        } finally {
          fields.forEach((input) => (input.readOnly = false));
        }
      }, ctl);
    }
  };
function openDialog(id, title, from) {
  if (!modal.open) previousFocus = from || document.activeElement;
  $('dialogTitle').textContent = title;
  for (const block of ['gpa', 'guide', 'saveForm']) $(block).hidden = block !== id;
  $('saveResult').hidden = id !== 'gpa';
  modal.querySelector('.dialog-actions').hidden = id === 'saveForm';
  errorText('saveError');
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
  if (id === 'saveForm') $('semester').focus();
  else $('dismiss').focus({ preventScroll: true });
}
$('dismiss').onclick = $('ok').onclick = () => modal.close();
let outside = false;
modal.addEventListener('pointerdown', (e) => {
  outside = e.target === modal;
});
modal.addEventListener('click', (e) => {
  if (outside && e.target === modal) modal.close();
  outside = false;
});
modal.addEventListener('close', () => {
  if (!modal.open) {
    $('gpa').replaceChildren();
    previousFocus?.focus({ preventScroll: true });
  }
});
$('scale').onclick = () => openDialog('guide', 'Thang điểm', $('scale'));
function checkDecimal(input, max) {
  if (!input.required && !input.value) return input.setCustomValidity('');
  const value = input.value;
  const ok = /^[0-9]{1,2}(?:[.,][0-9]{1,2})?$/.test(value) && Number(value.replace(',', '.')) <= max;
  input.setCustomValidity(ok ? '' : 'Nhập điểm từ 0 đến ' + max + ', tối đa 2 chữ số thập phân.');
}
function gradedEntries() {
  const rows = [...$('rows').children];
  return entries().filter((c, i) => !c.excluded || rows[i].querySelector('[name=score10]').value.trim());
}
function entries() {
  return [...document.querySelectorAll('.row')].map((row) => {
    const [name, credits, score, included] = row.querySelectorAll('input');
    return {
      courseName: name.value.trim(),
      courseCode: row.dataset.code || undefined,
      credits: Number(credits.value),
      score10: Number(score.value.trim().replace(',', '.')),
      excluded: !included.checked,
    };
  });
}
function countCourses() {
  let count = 0,
    credits = 0;
  for (const row of $('rows').children) {
    const [name, c, score, included] = row.querySelectorAll('input');
    if (!name.value.trim() && !score.value) continue;
    count++;
    if (included.checked && c.validity.valid) credits += Number(c.value);
  }
  $('stats').textContent = count + ' môn · ' + credits + ' tín chỉ tính GPA';
}
function renumber() {
  [...$('rows').children].forEach((row, i) => {
    const n = i + 1;
    row.querySelector('.order').textContent = String(n).padStart(2, '0');
    row.querySelector('.title-field span').textContent = 'Môn học ' + n;
    row.querySelector('.delete').setAttribute('aria-label', 'Xóa môn ' + n);
    row
      .querySelectorAll('input')
      .forEach((field, j) =>
        field.setAttribute(
          'aria-label',
          ['Tên môn học ', 'Số tín chỉ môn ', 'Điểm hệ 10 môn ', 'Tính GPA môn '][j] + n,
        ),
      );
  });
  countCourses();
}
function add(focus = false) {
  if ($('rows').children.length >= 80) return tell('Tối đa 80 môn mỗi học kỳ.', true);
  const row = el('div', null, 'row');
  const order = el('span', null, 'order');
  order.setAttribute('aria-hidden', 'true');
  row.append(order);
  for (const [label, key, properties] of [
    [
      'Môn học',
      'courseName',
      { type: 'text', placeholder: 'Mã hoặc tên môn học', required: true, maxLength: 150 },
    ],
    [
      'Tín chỉ',
      'credits',
      { type: 'number', min: '1', max: '20', value: '3', required: true, inputMode: 'numeric' },
    ],
    [
      'Điểm hệ 10',
      'score10',
      {
        type: 'text',
        pattern: '(?:[0-9](?:[.,][0-9]{1,2})?|10(?:[.,]0{1,2})?)',
        title: 'Điểm từ 0 đến 10, tối đa 2 chữ số thập phân.',
        maxLength: 12,
        placeholder: '0 – 10',
        required: true,
        inputMode: 'decimal',
      },
    ],
  ]) {
    const l = el('label'),
      input = Object.assign(el('input'), { name: key, autocomplete: 'off' }, properties);
    if (key === 'courseName') l.className = 'title-field';
    if (key === 'score10') {
      input.addEventListener('input', () => checkDecimal(input, 10));
      input.addEventListener('invalid', () => checkDecimal(input, 10));
    }
    l.append(el('span', label), input);
    row.append(l);
  }
  const toggle = el('label', null, 'skip'),
    box = Object.assign(el('input'), { name: 'included', type: 'checkbox', checked: true });
  box.setAttribute('role', 'switch');
  toggle.append(box, el('span', null, 'switcher'), el('span', 'Tính GPA', 'mobile-label'));
  row.append(toggle);
  const del = el('button', null, 'icon delete');
  del.type = 'button';
  del.title = 'Xóa môn';
  del.append(icon('trash'));
  del.onclick = () => {
    const neighbor = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    window.coursePicker?.hide();
    changed();
    if (!neighbor) add();
    else renumber();
    (neighbor || $('rows').firstElementChild).querySelector('input').focus({ preventScroll: true });
  };
  row.append(del);
  window.coursePicker?.bind(row);
  $('rows').append(row);
  renumber();
  if (focus) {
    row.querySelector('input').focus();
    row.scrollIntoView({ block: 'nearest' });
  }
}
$('add').onclick = () => add(true);
$('rows').oninput = () => {
  countCourses();
  changed();
};
$('rows').onkeydown = (e) => {
  if (e.defaultPrevented) return;
  if (e.key !== 'Enter' || !e.target.matches('input:not([type=checkbox])') || e.isComposing) return;
  const fields = [...$('rows').querySelectorAll('input:not([type=checkbox])')];
  const next = fields[fields.indexOf(e.target) + 1];
  if (next) {
    e.preventDefault();
    next.focus();
    next.select();
  }
};
function metric(items, cls = 'metrics') {
  const box = el('dl', null, cls);
  for (const [label, value] of items) {
    const d = el('div');
    d.append(el('dt', label), el('dd', value));
    box.append(d);
  }
  return box;
}
function line(c) {
  const item = el('div', null, 'item'),
    title = el('span', c.courseName),
    score = el('span');
  title.append(
    el(
      'small',
      [c.courseCode, c.credits ? c.credits + ' tín chỉ' : 'Không tích lũy', c.score10.toFixed(1) + ' / 10']
        .filter(Boolean)
        .join(' · '),
    ),
  );
  score.append(el('span', c.excluded ? 'Không tính GPA' : c.score4.toFixed(1) + ' / 4'));
  if (!c.excluded) score.append(el('b', c.letterGrade));
  item.append(title, score);
  return item;
}
function hero(value, label) {
  const box = el('div', null, 'hero');
  box.append(el('strong', value), el('small', ' / 4'), el('b', label));
  return box;
}
function result(r) {
  $('gpa').replaceChildren(
    hero(fmt(r.gpa4), r.countedCredits ? r.classification : 'Không có môn tính GPA'),
    metric(
      [
        ['GPA hệ 10', fmt(r.gpa10)],
        ['Tín chỉ tính GPA', r.countedCredits],
        ['Tín chỉ đạt', r.earnedCredits],
      ],
      'result-facts',
    ),
    ...r.courses.map((c) => line(c)),
  );
  if (r.countedCredits) {
    const proof = el('details', null, 'proof');
    const toggle = el('summary', 'Cách tính GPA');
    toggle.append(icon('caret-down'));
    const factor = r.courses.filter((c) => !c.excluded).map((c) => c.score4.toFixed(1) + ' × ' + c.credits);
    proof.append(
      toggle,
      el(
        'p',
        'Điểm hệ 4 từng môn nhân với số tín chỉ, cộng lại rồi chia cho tổng tín chỉ. Kết quả hiển thị làm tròn đến 1 chữ số thập phân.',
      ),
      el('div', '(' + factor.join(' + ') + ') ÷ ' + r.countedCredits + ' ≈ ' + fmt(r.gpa4)),
    );
    $('gpa').append(proof);
  }
  openDialog('gpa', 'GPA học kỳ', $('calculate'));
}
function validCourses() {
  window.coursePicker?.hide();
  if (!$('courses').reportValidity()) return false;
  if (!gradedEntries().length) {
    tell('Hãy nhập điểm ít nhất một môn.', true);
    return false;
  }
  const codes = entries()
    .map((c) => c.courseCode)
    .filter(Boolean);
  if (new Set(codes).size !== codes.length) {
    tell('Có mã môn trùng trong cùng học kỳ.', true);
    return false;
  }
  const empty = [...document.querySelectorAll('#rows input[name=courseName]')].find((f) => !f.value.trim());
  if (empty) {
    empty.focus();
    tell('Hãy nhập tên môn học.', true);
    return false;
  }
  return true;
}
$('courses').onsubmit = (e) => {
  e.preventDefault();
  if (!validCourses()) return;
  const courses = gradedEntries();
  run(async () => {
    const r = await api('CALC_GPA', { courses });
    if (JSON.stringify(courses) === JSON.stringify(gradedEntries())) result(r);
    else tell('Điểm đã thay đổi. Hãy tính lại.');
  }, $('calculate'));
};
$('save').onclick = () => {
  if (validCourses()) openDialog('saveForm', saveLabel(), $('save'));
};
$('saveResult').onclick = () => openDialog('saveForm', saveLabel());
$('saveForm').onsubmit = (e) => {
  e.preventDefault();
  const semesterName = $('semester').value.trim();
  if (!semesterName) {
    errorText('saveError', 'Nhập tên học kỳ.');
    $('semester').focus();
    return;
  }
  const courses = gradedEntries();
  run(async () => {
    if (!guestMode()) await flushDraft();
    await api('SAVE_RECORD', { semesterName, courses });
    $('sync').textContent = '';
    if (modal.open) modal.close();
    $('semester').value = '';
    historyReady = false;
    tell((guestMode() ? 'Đã thêm tạm ' : 'Đã lưu ') + semesterName + '.');
    display('history');
    try {
      await transcript();
    } catch (e) {
      if (user) tell('Đã lưu. Tải lại để xem bảng điểm.', true);
      else report(e);
    }
  }, $('saveForm').querySelector('button'));
};
function resetPrediction() {
  const wrap = el('span', null, 'plan-icon');
  wrap.append(icon('target'));
  $('prediction').className = '';
  $('prediction').replaceChildren(
    wrap,
    el('h2', 'GPA cần đạt'),
    el('p', 'Chạy mô phỏng để xem điểm cần đạt cho các tín chỉ còn lại.'),
  );
}
async function transcript() {
  const r = await api('GET_TRANSCRIPT');
  const f = $('simulate').elements;
  if (
    !historyReady ||
    f.currentCpa.dataset.saved !== String(r.cpa4) ||
    f.earnedCredits.dataset.saved !== String(r.totalCountedCredits)
  ) {
    f.currentCpa.value = fmt(r.cpa4);
    f.currentCpa.dataset.precise = String(r.cpa4);
    f.currentCpa.setCustomValidity('');
    f.earnedCredits.value = r.totalCountedCredits;
    f.currentCpa.dataset.saved = String(r.cpa4);
    f.earnedCredits.dataset.saved = String(r.totalCountedCredits);
    resetPrediction();
  }
  historyReady = true;
  $('terms').replaceChildren();
  $('cpa').replaceChildren();
  $('csv').hidden = !r.semesters.length;
  if (!r.semesters.length) {
    const empty = el('div', null, 'empty'),
      go = el('button', 'Tính GPA', 'secondary');
    go.onclick = () => display('calc');
    empty.append(icon('books'), el('h2', 'Chưa có học kỳ nào'), go);
    $('terms').append(empty);
    return;
  }
  $('cpa').append(
    metric([
      ['CPA hệ 4', fmt(r.cpa4)],
      ['CPA hệ 10', fmt(r.cpa10)],
      ['Tín chỉ đạt', r.totalEarnedCredits],
      ['Xếp loại', r.totalEarnedCredits ? r.classification : '—'],
    ]),
  );
  $('terms').append(el('h2', 'Học kỳ (' + r.semesters.length + ')'));
  for (const s of r.semesters.reverse()) {
    const d = el('details', null, 'term-item'),
      summary = el('summary'),
      label = el('span', s.semesterName, 'sem-name'),
      score = el('span', fmt(s.gpa4), 'sem-score'),
      symbol = el('span', null, 'sem-icon');
    label.append(el('small', s.courses.length + ' môn · ' + s.earnedCredits + ' tín chỉ đạt'));
    score.append(el('small', ' / 4'));
    symbol.append(icon('book-open'));
    summary.append(symbol, label, score, icon('caret-down'));
    const facts = el('div', null, 'item');
    facts.append(el('span', 'GPA hệ 10 · ' + fmt(s.gpa10)), el('span', s.classification));
    summary.addEventListener('click', () => tell());
    d.append(summary, facts, ...s.courses.map((c) => line(c)));
    $('terms').append(d);
  }
}
$('reload').onclick = () => run(transcript, $('reload'));
$('csv').onclick = () =>
  run(async () => {
    const { csvContent } = await api('EXPORT_CSV');
    const url = URL.createObjectURL(new Blob(['\ufeff', csvContent], { type: 'text/csv;charset=utf-8' }));
    const a = el('a');
    a.href = url;
    a.download = 'Bang-diem-GPA.csv';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }, $('csv'));
for (const key of ['currentCpa', 'targetCpa']) {
  const input = $('simulate').elements[key];
  input.type = 'text';
  input.removeAttribute('min');
  input.removeAttribute('max');
  input.removeAttribute('step');
  input.pattern = '[0-4](?:[.,][0-9]{1,2})?';
  input.addEventListener('input', () => checkDecimal(input, 4));
  input.addEventListener('invalid', () => checkDecimal(input, 4));
}
$('simulate').oninput = (event) => {
  delete event.target.dataset.precise;
  resetPrediction();
};
$('simulate').onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    const fields = () =>
      Object.fromEntries(
        [...new FormData($('simulate'))].map(([k, v]) => [
          k,
          Number($('simulate').elements[k].dataset.precise ?? v.replace(',', '.')),
        ]),
      );
    const submitted = fields(),
      r = await api('SIMULATE_TARGET', submitted);
    if (JSON.stringify(submitted) !== JSON.stringify(fields())) return;
    const area = $('prediction'),
      symbol = el('span', null, 'plan-icon');
    symbol.append(icon(r.achievable ? 'target' : 'warning-circle'));
    area.className = r.achievable ? '' : 'warn';
    area.replaceChildren(
      symbol,
      el('h2', r.achievable ? 'GPA cần đạt' : 'Vượt mức có thể đạt'),
      hero(
        fmt(r.achievable ? r.requiredGpa4 : r.maxPossibleCpa),
        r.achievable ? 'Cho ' + r.remainingCredits + ' tín chỉ còn lại' : 'CPA tối đa',
      ),
      el(
        'p',
        r.achievable
          ? 'CPA tối đa ' + fmt(r.maxPossibleCpa) + ' / 4'
          : 'Cần GPA ' + fmt(r.requiredGpa4) + ' / 4. Hãy giảm CPA mục tiêu.',
      ),
    );
    if (r.achievable) area.append(el('p', r.suggestedGrade));
    if (mobile()) area.scrollIntoView({ block: 'nearest' });
  }, $('simulate').querySelector('button'));
};
async function dashboard(info) {
  user = info;
  document.body.className = '';
  nav.hidden = false;
  const parts = info.fullName.trim().split(/\s+/);
  $('avatar').textContent = parts
    .slice(-2)
    .map((part) => part.charAt(0))
    .join('')
    .toUpperCase();
  $('who').textContent = info.fullName;
  $('name').textContent = info.fullName;
  $('sid').textContent = guestMode() ? 'Dữ liệu sẽ mất khi thoát.' : 'MSSV ' + info.studentId;
  $('guestTag').hidden = !guestMode();
  $('tempNotice').hidden = !guestMode();
  $('account').setAttribute('aria-label', guestMode() ? 'Tài khoản khách' : 'Tài khoản');
  $('avatar').classList.toggle('guest', guestMode());
  if (guestMode()) $('avatar').replaceChildren(icon('user'));
  $('logout').replaceChildren(icon('sign-out'), guestMode() ? 'Thoát chế độ khách' : 'Đăng xuất');
  for (const btn of [$('save'), $('saveResult'), $('saveForm').querySelector('button')])
    btn.replaceChildren(icon('bookmark-simple'), saveLabel());
  $('auth').hidden = true;
  $('identity').hidden = false;
  $('workspace').hidden = false;
  display('calc');
  window.coursePicker?.start(info);
  if (!guestMode() && info.draft?.length) {
    for (const row of info.draft) {
      add();
      const [name, credits, score, included] = $('rows').lastElementChild.querySelectorAll('input');
      [name.value, credits.value, score.value, included.checked] = row;
      window.coursePicker?.restore($('rows').lastElementChild, row[4] || '');
    }
    countCourses();
    $('sync').textContent = 'Đã khôi phục nháp';
  } else add();
  resetPrediction();
  // Fetch the transcript on demand so entering courses never waits on a second request.
}
$('retry').onclick = () => location.reload();
run(async () => {
  try {
    const r = await api('OPEN');
    if (r.user) await dashboard(r.user);
    else auth();
  } catch (e) {
    $('why').textContent = e.message;
    $('blocked').hidden = false;
  }
});
window.addEventListener('hashchange', () => {
  if (location.hash.slice(1) !== invite) location.reload();
});

// Revalidate after back/forward cache restores. No guest state belongs to a previous visit.
window.addEventListener('pagehide', () => {
  if (guestMode()) auth();
});
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
