'use strict';
window.coursePicker = (() => {
  const picker = $('picker'),
    list = $('matches'),
    search = $('search'),
    major = $('major'),
    year = $('year'),
    track = $('track');
  let db,
    promise,
    all = [],
    index = new Map(),
    active = null,
    suggestions = [],
    highlight = -1,
    filtered = [],
    selected = new Set(),
    metadata = new Map(),
    limit = 100;
  const norm = (text) =>
    text
      .toLowerCase()
      .replaceAll('đ', 'd')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  // Browser preview of CourseIdentity. The Java service validates all submissions again.
  const titles = new Map(),
    known = new Set(),
    aliases = new Map(),
    titleCodes = new Map();
  const fold = (s) =>
    s
      .normalize('NFKD')
      .replace(/[\p{M}\p{Cf}]/gu, '')
      .toUpperCase()
      .replaceAll('Đ', 'D');
  const identityKey = (s) => fold(s).replace(/[^\p{L}\p{N}+#]/gu, '') || fold(s).trim();
  function buildIdentities(data) {
    for (const [code, [name]] of Object.entries(data.courses)) {
      const key = identityKey(name);
      titles.set(code, key);
      known.add(key);
      if (!titleCodes.has(key)) titleCodes.set(key, []);
      titleCodes.get(key).push(code);
    }
    for (const [name, code] of Object.entries(data.aliases)) aliases.set(identityKey(name), titles.get(code));
  }
  function oneEdit(a, b) {
    if (a.length > b.length) return oneEdit(b, a);
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return a.slice(i + (a.length === b.length ? 1 : 0)) === b.slice(i + 1);
  }
  function canonical(key) {
    if (known.has(key)) return key;
    if (aliases.has(key)) return aliases.get(key);
    if (!/^[A-Z]{10,}$/.test(key)) return key;
    let match;
    for (const candidate of known) {
      if (
        Math.abs(key.length - candidate.length) > 1 ||
        !oneEdit(key, candidate) ||
        !/^[A-Z]+$/.test(candidate)
      )
        continue;
      if (match) return key;
      match = candidate;
    }
    return match || key;
  }
  function identity(c) {
    let code = c.courseCode;
    if (!code) {
      for (const m of fold(c.courseName).matchAll(
        /(?<![A-Z0-9])([A-Z]{2,8})[ ._-]*([0-9]{2,5}[A-Z]?)(?![A-Z0-9])/g,
      )) {
        const found = m[1] + m[2];
        if (!titles.has(found)) continue;
        if (code && found !== code) return { multiple: true };
        code = found;
      }
    }
    return { code, title: titles.get(code) ?? canonical(identityKey(c.courseName)) };
  }
  function existingCodes() {
    const existing = new Set();
    for (const course of entries()) {
      const { code, title } = identity(course);
      if (code) existing.add(code);
      else for (const id of titleCodes.get(title) || []) existing.add(id);
    }
    return existing;
  }
  function duplicates(jump = false) {
    const rows = [...$('rows').children],
      courses = entries();
    const named = new Map(),
      manual = new Map(),
      codes = new Map(),
      problems = new Map();
    courses.forEach((course, i) => {
      if (!course.courseName) return;
      const { code, title, multiple } = identity(course);
      if (multiple) {
        problems.set(i, 'Mỗi dòng chỉ nhập một mã môn.');
        return;
      }
      const prior = (code ? codes.get(code) : named.get(title)) ?? manual.get(title);
      if (prior !== undefined) {
        problems.set(i, 'Trùng môn với dòng ' + (prior + 1) + '. Sửa tên, chọn mã khác hoặc xóa dòng này.');
      }
      if (!named.has(title)) named.set(title, i);
      if (code) codes.set(code, i);
      else manual.set(title, i);
    });
    rows.forEach((row, i) => {
      const input = row.querySelector('[name=courseName]');
      let warning = row.querySelector('.duplicate-warning');
      if (!problems.has(i)) {
        if (warning) {
          warning.remove();
          row.classList.remove('duplicate');
          input.removeAttribute('aria-invalid');
          input.removeAttribute('aria-describedby');
        }
        return;
      }
      if (!warning) {
        warning = el('div', null, 'duplicate-warning');
        warning.setAttribute('role', 'status');
        row.append(warning);
        row.classList.add('duplicate');
      }
      warning.id = 'duplicate-' + i;
      if (warning.textContent !== problems.get(i)) warning.textContent = problems.get(i);
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', warning.id);
    });
    if (jump && problems.size) {
      const i = problems.keys().next().value,
        row = rows[i];
      row.scrollIntoView({ block: 'center' });
      (row.querySelector('.course-title') || row.querySelector('[name=courseName]')).focus({
        preventScroll: true,
      });
      tell('Dòng ' + (i + 1) + ' · ' + problems.get(i), true);
    }
    return problems.size > 0;
  }

  const locale = new Intl.Collator('vi');
  function load() {
    if (!promise)
      promise = fetch('/catalog.json')
        .then((r) => {
          if (!r.ok) throw Error();
          return r.json();
        })
        .then((data) => {
          db = data;
          buildIdentities(data);
          all = Object.entries(data.courses).map(([code, [name, credits, excluded]]) => ({
            code,
            name,
            credits,
            excluded,
            match: norm(code + ' ' + name),
            key: norm(name),
          }));
          all.sort((a, b) => locale.compare(a.name, b.name));
          index = new Map(all.map((c) => [c.code, c]));
          db.programs.sort((a, b) => locale.compare(a.name, b.name));
          return db;
        })
        .catch(() => {
          promise = null;
          throw Error('Chưa tải được danh mục. Bạn vẫn có thể nhập tay.');
        });
    return promise;
  }
  function match(items, query) {
    const resolved = identity({ courseName: query });
    const preferred = resolved.code ? [resolved.code] : titleCodes.get(resolved.title);
    if (preferred && preferred.length) return items.filter((c) => preferred.includes(c.code));
    const q = norm(query);
    if (!q) return items;
    const words = q.split(' ');
    const rank = (c) =>
      c.code === q.toUpperCase()
        ? 0
        : c.key === q
          ? 1
          : c.code.startsWith(q.toUpperCase())
            ? 2
            : c.key.startsWith(q)
              ? 3
              : c.key.includes(q)
                ? 4
                : 5;
    return items.filter((c) => words.every((w) => c.match.includes(w))).sort((a, b) => rank(a) - rank(b));
  }
  function details(c, meta) {
    const label = el('span', null, 'option-name');
    label.append(el('strong', c.name));
    const codes = el(
      'small',
      c.code +
        (meta?.[2] ? '  ·  Học trước ' + meta[2] : '') +
        (meta?.[3] ? '  ·  Song hành ' + meta[3] : ''),
    );
    label.append(codes);
    const amount = el('span', null, 'amount');
    if (c.credits != null) amount.append(el('span', c.credits + ' TC'));
    if (c.excluded) amount.append(el('small', 'Không tích lũy'));
    return [label, amount];
  }
  function restore(row, code) {
    const [name, credits, score, inc] = row.querySelectorAll('input');
    row.dataset.code = code;
    const tag = row.querySelector('.course-code');
    tag.textContent = code;
    tag.hidden = !code;
    row.querySelector('.namewrap').classList.toggle('coded', !!code);
    score.required = inc.checked;
    score.placeholder = inc.checked ? '0 – 10' : 'Bỏ qua';
    if (!score.value) score.setCustomValidity('');
    credits.min = inc.checked ? 1 : 0;
    if (!inc.checked && credits.value === '0') {
      credits.required = false;
      credits.value = '';
      credits.placeholder = '—';
      credits.title = 'Chương trình không ghi tín chỉ';
    } else {
      credits.required = inc.checked || credits.value !== '';
      credits.placeholder = inc.checked ? '1 – 20' : '—';
    }
  }
  function apply(row, c) {
    const [name, credits, score, inc] = row.querySelectorAll('input');
    name.value = c.name;
    credits.value = c.credits ?? '';
    credits.title = c.credits == null ? 'Chương trình không ghi tín chỉ' : '';
    inc.checked = !c.excluded;
    restore(row, c.code);
    if (activePlan) summarize(row);
  }
  function hide() {
    if (active) {
      active.setAttribute('aria-expanded', 'false');
      active.removeAttribute('aria-activedescendant');
    }
    active = null;
    highlight = -1;
    list.hidden = true;
    list.replaceChildren();
  }
  function position() {
    if (!active || list.hidden) return;
    const rect = active.parentElement.getBoundingClientRect(),
      vv = window.visualViewport;
    const bottom = (vv?.height || innerHeight) + (vv?.offsetTop || 0);
    const space = bottom - rect.bottom - 12,
      above = rect.top - (vv?.offsetTop || 0) - 12;
    if (rect.bottom < 0 || rect.top > bottom) return hide();
    const up = space < 185 && above > space;
    const width = Math.min(Math.max(rect.width, 365), innerWidth - 24);
    Object.assign(list.style, {
      width: width + 'px',
      left: Math.max(12, Math.min(rect.left, innerWidth - width - 12)) + 'px',
      maxHeight: Math.min(295, Math.max(105, up ? above : space)) + 'px',
    });
    list.style.top = (up ? rect.top - list.offsetHeight - 6 : rect.bottom + 6) + 'px';
  }
  function pick(i) {
    if (!active || !suggestions[i]) return;
    const row = active.closest('.row'),
      c = suggestions[i];
    hide();
    apply(row, c);
    changed();
    countCourses();
    const score = row.querySelector('[name=score10]');
    score.focus();
    score.select();
  }
  async function suggest(input) {
    const text = input.value.trim();
    hide();
    if (!text) return;
    try {
      await load();
    } catch {
      return;
    }
    if (input !== document.activeElement || input.value.trim() !== text) return;
    suggestions = match(all, text).slice(0, 8);
    if (!suggestions.length) return;
    active = input;
    input.setAttribute('aria-expanded', 'true');
    suggestions.forEach((c, i) => {
      const option = el('div', null, 'suggestion');
      option.append(...details(c));
      option.id = 'option-' + i;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      option.addEventListener('mousedown', (e) => e.preventDefault());
      option.onclick = () => pick(i);
      list.append(option);
    });
    list.hidden = false;
    list.scrollTop = 0;
    position();
  }
  function bind(row) {
    const [name, credits, score, include] = row.querySelectorAll('input');
    const wrap = el('div', null, 'namewrap'),
      tag = el('b', null, 'course-code');
    tag.hidden = true;
    name.replaceWith(wrap);
    wrap.append(tag, name);
    name.setAttribute('role', 'combobox');
    name.setAttribute('aria-controls', 'matches');
    name.setAttribute('aria-autocomplete', 'list');
    name.setAttribute('aria-expanded', 'false');
    name.oninput = () => {
      if (row.dataset.code) {
        include.checked = true;
        credits.value = '3';
        credits.title = '';
        restore(row, '');
      }
      suggest(name);
    };
    name.onfocus = () => {
      if (!row.dataset.code) suggest(name);
    };
    name.onblur = () =>
      setTimeout(() => {
        if (active === name && document.activeElement !== name) hide();
      }, 175);
    include.onchange = () => restore(row, row.dataset.code || '');
    name.onkeydown = (e) => {
      if (e.isComposing || active !== name) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        hide();
        return;
      }
      if (
        e.key === 'Enter' &&
        (highlight >= 0 ||
          suggestions[0].code === name.value.trim().toUpperCase() ||
          suggestions.length === 1)
      ) {
        e.preventDefault();
        pick(Math.max(0, highlight));
        return;
      }
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      highlight =
        e.key === 'ArrowDown'
          ? (highlight + 1) % suggestions.length
          : highlight <= 0
            ? suggestions.length - 1
            : highlight - 1;
      [...list.children].forEach((node, i) => node.setAttribute('aria-selected', String(i === highlight)));
      const opt = list.children[highlight];
      name.setAttribute('aria-activedescendant', opt.id);
      opt.scrollIntoView({ block: 'nearest' });
    };
  }
  function majors() {
    const prior = major.value;
    major.replaceChildren(new Option('Tất cả ngành', ''));
    const programs = db.programs.filter(
      (p) => p.year === year.value && (!track.value || p.track === track.value),
    );
    for (const p of programs)
      major.add(new Option(p.name + (!track.value ? ' · ' + p.track : '') + ' (' + p.major + ')', p.id));
    if (programs.some((p) => p.id === prior)) major.value = prior;
    filter();
  }
  const autoPicked = new Set();
  function filter() {
    for (const code of autoPicked) selected.delete(code);
    autoPicked.clear();
    const programs = db.programs.filter(
      (p) =>
        p.year === year.value &&
        (!track.value || p.track === track.value) &&
        (!major.value || p.id === major.value),
    );
    metadata = new Map();
    for (const p of programs) for (const item of p.items) metadata.set(item[0], item);
    const source = major.value
      ? 'https://www.hutech.edu.vn/download/daotao/' + major.value
      : 'https://www.hutech.edu.vn/daotao/chuong-trinh-dao-tao/701-chuong-trinh-va-ke-hoach-dao-tao-dai-hoc-cao-dang';
    $('source').href = source;
    const scope = major.value
      ? [...metadata.keys()].map((code) => index.get(code))
      : all.filter((c) => metadata.has(c.code));
    const codes = search.value.toUpperCase().match(/[A-Z]{2,8}[0-9]{2,5}[A-Z]?/g);
    filtered =
      codes?.length > 1
        ? [...new Set(codes)].filter((c) => metadata.has(c)).map((c) => index.get(c))
        : match(scope, search.value);
    const skipped = codes?.length > 1 ? new Set(codes).size - filtered.length : 0;
    $('found').textContent =
      filtered.length.toLocaleString('vi-VN') +
      ' môn' +
      (skipped ? ' · ' + skipped + ' mã ngoài bộ lọc' : '');
    if (codes?.length > 1) {
      const existing = existingCodes();
      for (const c of filtered)
        if (!existing.has(c.code) && !selected.has(c.code)) {
          selected.add(c.code);
          autoPicked.add(c.code);
        }
    }
    limit = 100;
    render();
    $('pickList').scrollTop = 0;
  }
  function status() {
    $('apply').textContent = selected.size ? 'Thêm ' + selected.size + ' môn' : 'Thêm môn';
    $('apply').disabled = !selected.size;
    $('unselect').disabled = !selected.size;
  }
  function render() {
    const box = $('pickList');
    box.replaceChildren();
    const existing = existingCodes();
    if (!filtered.length)
      box.append(el('p', 'Không tìm thấy môn. Thử đổi khóa, ngành hoặc nhập tay.', 'none'));
    for (const c of filtered.slice(0, limit)) {
      const line = el('label', null, 'pickItem');
      const check = Object.assign(el('input'), {
        type: 'checkbox',
        value: c.code,
        checked: selected.has(c.code) || existing.has(c.code),
        disabled: existing.has(c.code),
      });
      check.setAttribute('aria-label', c.code + ' ' + c.name);
      check.onchange = () => {
        autoPicked.delete(c.code);
        if (check.checked) selected.add(c.code);
        else selected.delete(c.code);
        status();
      };
      line.append(check, ...details(c, major.value ? metadata.get(c.code) : null));
      box.append(line);
    }
    if (filtered.length > limit) {
      const more = el('button', 'Xem thêm', 'link');
      more.onclick = () => {
        const y = box.scrollTop;
        limit += 100;
        render();
        box.scrollTop = y;
      };
      box.append(more);
    }
    status();
  }
  $('browse').onclick = async () => {
    hide();
    try {
      await load();
    } catch (e) {
      return tell(e.message, true);
    }
    if (picker.open || !user) return;
    search.value = '';
    selected.clear();
    if (program.value) {
      year.value = cohort.value;
      track.value = currentProgram().track;
      majors();
      major.value = program.value;
    }
    majors();
    picker.showModal();
    if (!mobile()) search.focus();
  };
  picker.addEventListener('click', (e) => {
    if (e.target === picker) picker.close();
  });
  $('pickClose').onclick = () => picker.close();
  year.onchange = track.onchange = majors;
  major.onchange = search.oninput = filter;
  $('unselect').onclick = () => {
    selected.clear();
    render();
  };
  $('apply').onclick = () => {
    const empty = [...$('rows').children].filter(
      (r) => !r.querySelector('[name=courseName]').value.trim() && !r.querySelector('[name=score10]').value,
    );
    if (selected.size > 80 - $('rows').children.length + empty.length) {
      $('found').textContent = 'Tối đa 80 môn mỗi học kỳ.';
      return;
    }
    let first;
    for (const code of selected) {
      let row = empty.shift();
      if (!row) {
        add();
        row = $('rows').lastElementChild;
      }
      first ??= row;
      apply(row, index.get(code));
    }
    picker.close();
    countCourses();
    changed();
    first?.querySelector('[name=score10]').focus();
  };
  $('rows').addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Enter' || e.isComposing || e.target.name !== 'score10') return;
      let next = e.target.closest('.row').nextElementSibling;
      while (next && !next.querySelector('[name=included]').checked) next = next.nextElementSibling;
      if (next?.querySelector('[name=courseName]').value) {
        e.preventDefault();
        next.querySelector('[name=score10]').focus();
        next.querySelector('[name=score10]').select();
      }
    },
    true,
  );
  const reset = () => {
    hide();
    picker.close();
    major.value = '';
    track.value = '';
    year.value = '2025';
    search.value = '';
    selected.clear();
    $('pickList').replaceChildren();
    clearControls();
  };
  window.addEventListener('scroll', position);
  window.addEventListener('resize', position);
  window.visualViewport?.addEventListener('resize', position);
  document.addEventListener('pointerdown', (e) => {
    if (!list.contains(e.target) && active !== e.target) hide();
  });
  const cohort = $('cohort'),
    program = $('program'),
    termNo = $('termNo');
  let activePlan = null,
    modified = false;
  const currentProgram = () => db.programs.find((p) => p.id === program.value);
  const key = () => 'gpa.route.' + user.studentId;
  const defaultHint = 'Chọn ngành và học kỳ để điền sẵn môn học, tín chỉ.';
  function summarize(row) {
    const [name, credits, score, include] = row.querySelectorAll('input');
    if (!name.value.trim() || !name.validity.valid || !credits.validity.valid) return;
    const title = el('button', null, 'course-title');
    title.type = 'button';
    title.title = 'Sửa môn học';
    title.setAttribute('aria-label', 'Sửa ' + name.value);
    title.append(el('strong', name.value), el('small', row.dataset.code));
    const extra = el('span', null, 'small-screen');
    title.lastElementChild.append(extra);
    const update = () => {
      extra.textContent = [credits.value && credits.value + ' TC', !include.checked && 'Không tính GPA']
        .filter(Boolean)
        .map((v) => ' · ' + v)
        .join('');
      if (!credits.validity.valid) {
        row.classList.remove('compact');
        title.remove();
      }
    };
    update();
    credits.oninput = update;
    include.addEventListener('change', update);
    row.querySelector('.course-title')?.remove();
    row.querySelector('.title-field').before(title);
    row.classList.add('compact');
    title.onclick = () => {
      credits.oninput = null;
      include.removeEventListener('change', update);
      row.classList.remove('compact');
      title.remove();
      name.focus();
      name.select();
    };
  }
  function clearControls() {
    activePlan = null;
    modified = false;
    cohort.value = '2025';
    program.replaceChildren(new Option('Chọn ngành', ''));
    program.disabled = true;
    termNo.replaceChildren(new Option('Chọn kỳ', ''));
    termNo.disabled = true;
    $('clearRoute').hidden = $('programSource').hidden = true;
    $('routeHint').textContent = defaultHint;
  }
  function programs() {
    program.replaceChildren(new Option('Chọn ngành', ''));
    for (const option of [...track.options].slice(1)) {
      const group = el('optgroup');
      group.label = option.value;
      for (const p of db.programs.filter((p) => p.year === cohort.value && p.track === option.value))
        group.append(new Option(p.name + (p.track === 'Chính quy' ? '' : ' · ' + p.track), p.id));
      if (group.children.length) program.append(group);
    }
    program.disabled = false;
    terms();
  }
  function terms() {
    const p = currentProgram();
    termNo.replaceChildren(new Option('Chọn kỳ', ''));
    termNo.disabled = !p;
    $('programSource').hidden = !p;
    if (p) {
      $('programSource').href = 'https://www.hutech.edu.vn/download/daotao/' + p.id;
      p.terms.forEach((_, i) =>
        termNo.add(new Option('HK ' + ((i % 2) + 1) + ' · Năm ' + (Math.floor(i / 2) + 1), String(i + 1))),
      );
    }
  }
  function mark(p, number) {
    activePlan = { id: p.id, year: p.year, number };
    modified = false;
    $('semester').value =
      'HK ' + (((number - 1) % 2) + 1) + ' · Năm ' + Math.ceil(number / 2) + ' · K' + p.year;
    $('clearRoute').hidden = false;
    $('routeHint').textContent =
      'Chạm tên môn để sửa theo lịch đăng ký. Có thể bỏ qua điểm môn không tính GPA.' +
      (['72282', '74315'].includes(p.id)
        ? ' Dược học có môn thực tập yêu cầu hai nhóm tự chọn. Hãy kiểm tra nhóm chuyên ngành.'
        : '');
    if (!guestMode())
      try {
        localStorage.setItem(key(), JSON.stringify(activePlan));
      } catch {}
  }
  function restoreSelection() {
    cohort.value = activePlan.year;
    programs();
    program.value = activePlan.id;
    terms();
    termNo.value = activePlan.number;
  }
  function canReplace() {
    const rows = [...$('rows').children];
    const hasData = rows.some(
      (r) =>
        r.querySelector('[name=score10]').value ||
        (!activePlan && r.querySelector('[name=courseName]').value.trim()),
    );
    return (
      (!hasData && !modified) ||
      confirm('Thay danh sách hiện tại? Điểm và chỉnh sửa chưa lưu trong bảng này sẽ mất.')
    );
  }
  function discard() {
    hide();
    activePlan = null;
    modified = false;
    $('semester').value = '';
    $('rows').replaceChildren();
    $('clearRoute').hidden = true;
    $('routeHint').textContent = defaultHint;
    if (!guestMode())
      try {
        localStorage.removeItem(key());
      } catch {}
  }
  function pickTerm() {
    const p = currentProgram(),
      number = Number(termNo.value);
    if (!number) {
      if (activePlan) termNo.value = activePlan.number;
      return;
    }
    if (!canReplace()) {
      if (activePlan) restoreSelection();
      else termNo.value = '';
      return;
    }
    discard();
    mark(p, number);
    for (const code of p.terms[number - 1]) {
      add();
      apply($('rows').lastElementChild, index.get(code));
    }
    countCourses();
    changed();
  }
  async function start(info) {
    try {
      await load();
    } catch (e) {
      if (user === info) $('routeHint').textContent = e.message;
      return;
    }
    if (user !== info) return;
    programs();
    duplicates();
    if (guestMode() || !info.draft?.length) return;
    let plan;
    try {
      plan = JSON.parse(localStorage.getItem(key()));
    } catch {}
    const p = db.programs.find((p) => p.id === plan?.id && p.year === plan?.year);
    const codes = p?.terms[plan?.number - 1];
    if (!codes || !info.draft.some((r) => codes.includes(r[4]))) return;
    mark(p, plan.number);
    restoreSelection();
    modified = true;
    for (const row of $('rows').children) if (row.dataset.code) summarize(row);
  }
  function changeScope(event) {
    if (activePlan) {
      if (!canReplace()) {
        restoreSelection();
        return;
      }
      discard();
      add();
      changed();
    }
    if (event.target === cohort) {
      if (db) programs();
    } else terms();
  }
  cohort.onchange = program.onchange = changeScope;
  termNo.onchange = pickTerm;
  $('clearRoute').onclick = () => {
    if (!canReplace()) return;
    discard();
    programs();
    add(true);
    changed();
  };
  $('rows').addEventListener('input', () => {
    if (activePlan) modified = true;
  });
  $('rows').addEventListener(
    'click',
    (e) => {
      if (activePlan && e.target.closest('.delete')) modified = true;
    },
    true,
  );
  $('apply').addEventListener('click', () => {
    if (activePlan) modified = true;
  });

  return { load, restore, bind, hide, reset, start, duplicates };
})();
