document.addEventListener('DOMContentLoaded', () => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const toLocalInputValue = (d) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  let lastId = 0;
  const uid = () => { const t = Date.now(); lastId = t > lastId ? t : lastId + 1; return lastId; };

  const STORAGE_KEY = 'tasks';
  const PREFS_KEY = 'todo_prefs';
  const THEME_KEY = 'todo_theme';
  const FILTERS = ['all', 'active', 'overdue', 'done'];
  const SORTS = ['manual', 'deadline', 'newest', 'alpha'];
  const THEMES = ['system', 'light', 'dark'];
  const THEME_LABELS = { system: 'системная', light: 'светлая', dark: 'тёмная' };

  // ---------- DOM ----------
  const appEl = $('app');
  const form = $('task-form'), input = $('task-input'), deadlineInput = $('task-deadline');
  const deadlineToggle = $('deadline-toggle'), deadlineLabel = $('deadline-label');
  const deadlinePanel = $('deadline-panel'), deadlineClear = $('deadline-clear');
  const list = $('task-list'), counter = $('counter'), progressFill = $('progress-fill'), progressBar = $('progress-bar');
  const searchInput = $('search'), searchClear = $('search-clear'), sortSelect = $('sort');
  const filterButtons = Array.from(document.querySelectorAll('.filters button'));
  const dragHint = $('drag-hint');
  const emptyState = $('empty-state'), emptyTitle = $('empty-title'), emptyText = $('empty-text'), emptyAction = $('empty-action');
  const clearDoneBtn = $('clear-done');
  const drawer = $('drawer'), scrim = $('scrim');
  const drawerText = $('drawer-text'), drawerDeadline = $('drawer-deadline');
  const drawerDone = $('drawer-done'), drawerMeta = $('drawer-meta');
  const moveUpBtn = $('move-up'), moveDownBtn = $('move-down'), reorderGroup = $('reorder-group');
  const toast = $('toast'), toastMsg = $('toast-msg'), toastUndo = $('toast-undo');
  const themeToggle = $('theme-toggle'), metaTheme = $('meta-theme');

  // ---------- Состояние ----------
  let tasks = loadTasks();
  let { filter, sort } = loadPrefs();
  let searchQuery = '';
  let sortable = null, isDragging = false, isEditing = false;
  let drawerTaskId = null, lastFocus = null;
  let undoData = null, toastTimer = null;
  const rowRefs = new Map();

  // ---------- Тема ----------
  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  let themeMode = loadTheme();

  function loadTheme() {
    try {
      const t = localStorage.getItem(THEME_KEY);
      return THEMES.includes(t) ? t : 'system';
    } catch (e) { return 'system'; }
  }

  function applyTheme() {
    const dark = themeMode === 'dark' || (themeMode === 'system' && systemDark.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.themeMode = themeMode;
    metaTheme.setAttribute('content', dark ? '#0f0f10' : '#faf9f7');
    const next = THEMES[(THEMES.indexOf(themeMode) + 1) % THEMES.length];
    themeToggle.setAttribute('aria-label',
      `Тема: ${THEME_LABELS[themeMode]}. Нажмите, чтобы переключить на ${THEME_LABELS[next]}`);
    themeToggle.title = `Тема: ${THEME_LABELS[themeMode]}`;
  }

  themeToggle.addEventListener('click', () => {
    themeMode = THEMES[(THEMES.indexOf(themeMode) + 1) % THEMES.length];
    try { localStorage.setItem(THEME_KEY, themeMode); } catch (e) {}
    applyTheme();
  });

  systemDark.addEventListener('change', () => {
    if (themeMode === 'system') applyTheme();
  });

  // ---------- Хранилище ----------
  function loadTasks() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) {
      const seeded = seedTasks();
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded)); } catch (e) {}
      return seeded;
    }
    try {
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr
        .filter(t => t && typeof t.text === 'string')
        .map(t => ({
          id: t.id != null ? t.id : uid(),
          text: t.text,
          done: !!t.done,
          deadline: t.deadline || null,
          createdAt: t.createdAt || t.id || Date.now()
        }));
    } catch (e) { return []; }
  }

  function seedTasks() {
    const now = Date.now(), H = 36e5, D = 864e5;
    const mk = (text, offset, done) => ({
      id: uid(), text, done,
      deadline: offset === null ? null : toLocalInputValue(new Date(now + offset)),
      createdAt: now
    });
    return [
      mk('Подготовить презентацию для команды', -2 * H, false),
      mk('Ответить на письма клиентов', -26 * H, false),
      mk('Купить продукты на неделю', 5 * H, false),
      mk('Записаться к стоматологу', 2 * D, false),
      mk('Обновить резюме и портфолио', null, false),
      mk('Оплатить интернет', -3 * D, true),
      mk('Утренняя пробежка — 5 км', 1 * D, true)
    ];
  }

  function loadPrefs() {
    try {
      const p = JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
      return {
        filter: FILTERS.includes(p.filter) ? p.filter : 'all',
        sort: SORTS.includes(p.sort) ? p.sort : 'manual'
      };
    } catch (e) { return { filter: 'all', sort: 'manual' }; }
  }

  function saveTasks() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks)); } catch (e) {}
  }
  function savePrefs() {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify({ filter, sort })); } catch (e) {}
  }

  // ---------- Дедлайн в форме ----------
  function updateDeadlineUI() {
    const v = deadlineInput.value;
    if (v) {
      deadlineLabel.textContent = new Date(v).toLocaleString('ru-RU', {
        day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
      });
      deadlineToggle.classList.add('has-value');
      deadlineClear.hidden = false;
    } else {
      deadlineLabel.textContent = 'Дедлайн';
      deadlineToggle.classList.remove('has-value');
      deadlineClear.hidden = true;
    }
  }

  function setDeadlinePanel(open) {
    deadlinePanel.hidden = !open;
    deadlineToggle.setAttribute('aria-expanded', String(open));
  }

  deadlineToggle.addEventListener('click', () => setDeadlinePanel(deadlinePanel.hidden));
  deadlineInput.addEventListener('input', updateDeadlineUI);
  deadlineInput.addEventListener('change', updateDeadlineUI);
  deadlineClear.addEventListener('click', () => { deadlineInput.value = ''; updateDeadlineUI(); });

  document.querySelectorAll('.preset-row button').forEach(btn => {
    btn.addEventListener('click', () => {
      const now = new Date();
      let d;
      switch (btn.dataset.preset) {
        case 'hour': d = new Date(now.getTime() + 36e5); break;
        case 'evening':
          d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0);
          if (d <= now) d = new Date(d.getTime() + 864e5);
          break;
        case 'tomorrow': d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0); break;
        case 'week': d = new Date(now.getTime() + 7 * 864e5); break;
        default: return;
      }
      deadlineInput.value = toLocalInputValue(d);
      updateDeadlineUI();
      setDeadlinePanel(false);
    });
  });

  // ---------- Логика статусов ----------
  function isOverdue(t) {
    return !!t.deadline && !t.done && new Date(t.deadline).getTime() < Date.now();
  }

  function getCounts() {
    const c = { all: tasks.length, active: 0, overdue: 0, done: 0 };
    tasks.forEach(t => {
      if (t.done) c.done++;
      else if (isOverdue(t)) c.overdue++;
      else c.active++;
    });
    return c;
  }

  function matchesFilter(t) {
    const od = isOverdue(t);
    return filter === 'all' ||
      (filter === 'active' && !t.done && !od) ||
      (filter === 'overdue' && od) ||
      (filter === 'done' && t.done);
  }

  function isVisible(t) {
    const q = searchQuery.trim().toLowerCase();
    return (!q || t.text.toLowerCase().includes(q)) && matchesFilter(t);
  }

  function getVisible() {
    let arr = tasks.filter(isVisible);
    const MAX = Number.MAX_SAFE_INTEGER;
    if (sort === 'deadline') {
      arr = [...arr].sort((a, b) =>
        (a.deadline ? new Date(a.deadline).getTime() : MAX) -
        (b.deadline ? new Date(b.deadline).getTime() : MAX));
    } else if (sort === 'newest') {
      arr = [...arr].sort((a, b) => (b.createdAt || b.id) - (a.createdAt || a.id));
    } else if (sort === 'alpha') {
      arr = [...arr].sort((a, b) => a.text.localeCompare(b.text, 'ru'));
    }
    return arr;
  }

  function aliveRows() {
    return Array.from(list.children).filter(li => !li.classList.contains('removing'));
  }

  // ---------- Форматирование ----------
  function humanize(ms) {
    const m = Math.max(1, Math.round(ms / 60000));
    if (m < 60) return m + ' мин';
    const h = Math.round(m / 60);
    if (h < 24) return h + ' ч';
    return Math.round(h / 24) + ' дн';
  }

  function relDeadline(t) {
    if (t.done) return '';
    const time = new Date(t.deadline).getTime();
    const diff = time - Date.now();
    if (diff < 0) return 'просрочено на ' + humanize(-diff);
    if (diff < 36e5) return 'через ' + humanize(diff);
    const dayDiff = Math.round((startOfDay(new Date(time)) - startOfDay(new Date())) / 864e5);
    if (dayDiff === 0) return 'сегодня';
    if (dayDiff === 1) return 'завтра';
    return 'через ' + humanize(diff);
  }

  function deadlineText(t) {
    const abs = new Date(t.deadline).toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
    });
    const rel = relDeadline(t);
    return abs + (rel ? ' · ' + rel : '');
  }

  function truncate(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  function makeIcon(pathD) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', pathD);
    svg.appendChild(p);
    return svg;
  }

  // ---------- Построение строки ----------
  function buildRow(task, animate) {
    const li = document.createElement('li');
    li.dataset.id = task.id;
    li.tabIndex = 0;
    li.setAttribute('aria-label', task.text + (task.done ? ', выполнено' : '') + (isOverdue(task) ? ', просрочено' : ''));
    const overdue = isOverdue(task);
    if (task.done) li.classList.add('done');
    if (overdue) li.classList.add('overdue');
    if (animate && !reducedMotion.matches) {
      li.classList.add('entering');
      li.addEventListener('animationend', () => li.classList.remove('entering'), { once: true });
    }

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'done-check';
    cb.checked = task.done;
    cb.setAttribute('aria-label', 'Выполнено: ' + task.text);
    cb.addEventListener('change', () => {
      task.done = cb.checked;
      saveTasks();
      patchRow(task);
      updateStats();
      if (!isVisible(task)) removeRowAnimated(li);
    });

    const body = document.createElement('div');
    body.className = 'task-body';

    const span = document.createElement('span');
    span.className = 'task-text';
    span.textContent = task.text;
    span.title = 'Двойной клик — редактировать';
    span.addEventListener('dblclick', () => startEdit(li, task, span));
    body.appendChild(span);

    if (task.deadline) body.appendChild(buildMeta(task));

    const actions = document.createElement('div');
    actions.className = 'row-actions';

    const info = document.createElement('button');
    info.type = 'button';
    info.className = 'icon-btn details-btn';
    info.setAttribute('aria-label', 'Детали задачи: ' + task.text);
    info.appendChild(makeIcon('M5 12h.01M12 12h.01M19 12h.01'));
    info.addEventListener('click', () => openDrawer(task, info));

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'icon-btn delete-btn';
    del.setAttribute('aria-label', 'Удалить задачу: ' + task.text);
    del.appendChild(makeIcon('M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m-9 0 1 13h8l1-13'));
    del.addEventListener('click', () => deleteTasks([task.id]));

    actions.append(info, del);
    li.append(cb, body, actions);

    li.addEventListener('keydown', e => {
      if (!e.altKey || sort !== 'manual') return;
      if (e.key === 'ArrowUp') { e.preventDefault(); moveTask(task.id, -1); }
      if (e.key === 'ArrowDown') { e.preventDefault(); moveTask(task.id, 1); }
    });

    rowRefs.set(task.id, { li, cb, span, body });
    return li;
  }

  function buildMeta(task) {
    const meta = document.createElement('div');
    meta.className = 'task-meta';
    const chip = document.createElement('span');
    chip.className = 'deadline-chip';
    chip.textContent = deadlineText(task);
    const od = isOverdue(task);
    if (od) chip.classList.add('overdue');
    else if (!task.done && new Date(task.deadline).getTime() - Date.now() < 2 * 36e5) chip.classList.add('soon');
    meta.appendChild(chip);
    if (od) {
      const b = document.createElement('span');
      b.className = 'overdue-badge';
      b.textContent = 'Просрочено';
      meta.appendChild(b);
    }
    return meta;
  }

  // ---------- Точечное обновление ----------
  function patchRow(task) {
    const r = rowRefs.get(task.id);
    if (!r || r.li.classList.contains('removing')) return;
    const od = isOverdue(task);
    r.li.classList.toggle('done', task.done);
    r.li.classList.toggle('overdue', od);
    r.li.setAttribute('aria-label', task.text + (task.done ? ', выполнено' : '') + (od ? ', просрочено' : ''));
    r.cb.setAttribute('aria-label', 'Выполнено: ' + task.text);
    if (r.cb.checked !== task.done) r.cb.checked = task.done;
    if (r.span.textContent !== task.text) r.span.textContent = task.text;

    let meta = r.body.querySelector('.task-meta');
    if (task.deadline) {
      if (!meta) {
        r.body.appendChild(buildMeta(task));
      } else {
        const chip = meta.querySelector('.deadline-chip');
        const txt = deadlineText(task);
        if (chip.textContent !== txt) chip.textContent = txt;
        chip.classList.toggle('overdue', od);
        chip.classList.toggle('soon', !od && !task.done && new Date(task.deadline).getTime() - Date.now() < 2 * 36e5);
        let badge = meta.querySelector('.overdue-badge');
        if (od && !badge) {
          badge = document.createElement('span');
          badge.className = 'overdue-badge';
          badge.textContent = 'Просрочено';
          meta.appendChild(badge);
        } else if (!od && badge) {
          badge.remove();
        }
      }
    } else if (meta) {
      meta.remove();
    }
  }

  function removeRowAnimated(li) {
    if (li.classList.contains('removing')) return;
    const id = li.dataset.id;
    li.style.height = li.offsetHeight + 'px';
    li.classList.add('removing');
    requestAnimationFrame(() => { li.style.height = '0px'; });
    setTimeout(() => { li.remove(); rowRefs.delete(id); }, 160);
  }

  // ---------- Перемещение ----------
  function moveTask(id, dir) {
    const vis = getVisible();
    const vi = vis.findIndex(t => t.id === id);
    const target = vis[vi + dir];
    if (vi < 0 || !target) return false;
    const moved = vis[vi];
    const from = tasks.findIndex(t => t.id === id);
    const to = tasks.findIndex(t => t.id === target.id);
    tasks.splice(from, 1);
    tasks.splice(to, 0, moved);
    saveTasks();
    const r = rowRefs.get(id);
    const tr = rowRefs.get(target.id);
    if (r && tr) {
      if (dir < 0) list.insertBefore(r.li, tr.li);
      else list.insertBefore(r.li, tr.li.nextSibling);
      r.li.focus();
    }
    updateReorderButtons();
    return true;
  }

  // ---------- Статистика ----------
  function emptyContent() {
    if (searchQuery.trim()) {
      return {
        title: 'Ничего не найдено',
        text: `По запросу «${searchQuery.trim()}» задач нет. Попробуйте другой запрос или сбросьте поиск.`,
        action: true
      };
    }
    switch (filter) {
      case 'active': return { title: 'Активных задач нет', text: 'Всё выполнено или ждёт дедлайна. Добавьте новую задачу выше.', action: false };
      case 'overdue': return { title: 'Просроченных задач нет', text: 'Все дедлайны под контролем.', action: false };
      case 'done': return { title: 'Выполненных пока нет', text: 'Отметьте задачу галочкой — она появится здесь.', action: false };
      default: return { title: 'Задач пока нет', text: 'Добавьте первую задачу в поле выше.', action: false };
    }
  }

  function updateStats() {
    const c = getCounts();
    $('count-all').textContent = c.all;
    $('count-active').textContent = c.active;
    $('count-overdue').textContent = c.overdue;
    $('count-done').textContent = c.done;
    $('count-overdue').classList.toggle('has-items', c.overdue > 0);

    counter.textContent = c.all ? `Выполнено: ${c.done} из ${c.all}` : 'Задач пока нет';
    const pct = c.all ? Math.round(c.done / c.all * 100) : 0;
    progressFill.style.width = pct + '%';
    progressBar.setAttribute('aria-valuenow', String(pct));
    clearDoneBtn.hidden = c.done === 0;
    searchClear.hidden = !searchQuery;

    if (getVisible().length === 0) {
      const m = emptyContent();
      emptyTitle.textContent = m.title;
      emptyText.textContent = m.text;
      emptyAction.hidden = !m.action;
      emptyState.hidden = false;
    } else {
      emptyState.hidden = true;
    }
  }

  function updateDragAvailability() {
    const dragOff = sort !== 'manual';
    dragHint.hidden = !dragOff;
    list.classList.toggle('no-drag', dragOff);
    if (sortable) sortable.option('disabled', dragOff || isEditing);
  }

  function fullRender() {
    rowRefs.clear();
    list.innerHTML = '';
    getVisible().forEach(task => list.appendChild(buildRow(task, false)));
    updateStats();
    updateDragAvailability();
  }

  function syncView() {
    const desired = getVisible();
    const alive = aliveRows();
    const same = alive.length === desired.length &&
      alive.every((li, i) => li.dataset.id === String(desired[i].id));
    if (same) {
      desired.forEach(patchRow);
      updateStats();
    } else {
      fullRender();
    }
  }

  // ---------- Редактирование ----------
  function startEdit(li, task, span) {
    if (isEditing) return;
    isEditing = true;
    if (sortable) sortable.option('disabled', true);

    const editInput = document.createElement('input');
    editInput.type = 'text';
    editInput.className = 'edit-input';
    editInput.maxLength = 200;
    editInput.value = task.text;
    editInput.setAttribute('aria-label', 'Редактировать задачу');
    span.replaceWith(editInput);
    editInput.focus();
    editInput.select();

    let finished = false;
    function finish(save) {
      if (finished) return;
      finished = true;
      const val = editInput.value.trim();
      isEditing = false;
      if (save && val && val !== task.text) {
        task.text = val;
        saveTasks();
        patchRow(task);
        updateStats();
        if (!isVisible(task)) removeRowAnimated(li);
        else if (sort === 'alpha') fullRender();
      } else {
        editInput.replaceWith(span);
      }
      updateDragAvailability();
    }

    editInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      if (e.key === 'Escape') { finish(false); }
    });
    editInput.addEventListener('blur', () => finish(true));
  }

  // ---------- Удаление + Undo ----------
  function deleteTasks(ids) {
    const removed = [];
    ids.forEach(id => {
      const index = tasks.findIndex(t => t.id === id);
      if (index > -1) removed.push({ task: tasks[index], index });
    });
    if (!removed.length) return;
    tasks = tasks.filter(t => !ids.includes(t.id));
    saveTasks();
    ids.forEach(id => {
      const r = rowRefs.get(id);
      if (r) removeRowAnimated(r.li);
    });
    updateStats();
    undoData = removed;
    const msg = removed.length === 1
      ? `Задача «${truncate(removed[0].task.text, 28)}» удалена`
      : `Удалено задач: ${removed.length}`;
    showToast(msg, true);
  }

  function undoDelete() {
    if (!undoData) return;
    [...undoData].sort((a, b) => a.index - b.index)
      .forEach(({ task, index }) => tasks.splice(Math.min(index, tasks.length), 0, task));
    saveTasks();
    hideToast();
    fullRender();
  }

  function showToast(msg, withUndo) {
    toastMsg.textContent = msg;
    toastUndo.hidden = !withUndo;
    if (!withUndo) undoData = null;
    toast.classList.add('visible');
    clearTimeout(toastTimer);
    if (!withUndo) toastTimer = setTimeout(hideToast, 4000);
  }

  function hideToast() {
    toast.classList.remove('visible');
    undoData = null;
    clearTimeout(toastTimer);
  }

  // ---------- Drawer ----------
  function updateReorderButtons() {
    if (drawerTaskId == null) return;
    const manual = sort === 'manual';
    reorderGroup.hidden = !manual;
    if (!manual) return;
    const vis = getVisible();
    const vi = vis.findIndex(t => t.id === drawerTaskId);
    moveUpBtn.disabled = vi <= 0;
    moveDownBtn.disabled = vi < 0 || vi >= vis.length - 1;
  }

  function openDrawer(task, trigger) {
    drawerTaskId = task.id;
    lastFocus = trigger || null;
    drawerText.value = task.text;
    drawerDeadline.value = task.deadline || '';
    drawerDone.checked = task.done;
    drawerMeta.textContent = 'Создана: ' + new Date(task.createdAt || task.id).toLocaleString('ru-RU', {
      day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit'
    });
    updateReorderButtons();
    drawer.classList.add('open');
    scrim.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    appEl.inert = true;
    drawerText.focus();
  }

  function closeDrawer() {
    drawer.classList.remove('open');
    scrim.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    appEl.inert = false;
    drawerTaskId = null;
    if (lastFocus && lastFocus.isConnected) lastFocus.focus();
  }

  moveUpBtn.addEventListener('click', () => moveTask(drawerTaskId, -1));
  moveDownBtn.addEventListener('click', () => moveTask(drawerTaskId, 1));

  // ---------- Фильтры ----------
  function setFilter(value) {
    filter = value;
    filterButtons.forEach(b => {
      const on = b.dataset.filter === value;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    savePrefs();
  }

  // ---------- События ----------
  form.addEventListener('submit', e => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const task = {
      id: uid(), text, done: false,
      deadline: deadlineInput.value || null,
      createdAt: Date.now()
    };
    tasks.push(task);
    input.value = '';
    deadlineInput.value = '';
    updateDeadlineUI();
    setDeadlinePanel(false);
    saveTasks();

    if (!isVisible(task)) {
      searchQuery = '';
      searchInput.value = '';
      setFilter('all');
      fullRender();
    } else {
      const vis = getVisible();
      const idx = vis.findIndex(t => t.id === task.id);
      const alive = aliveRows();
      list.insertBefore(buildRow(task, true), alive[idx] || null);
      updateStats();
    }
    input.focus();
  });

  searchInput.addEventListener('input', e => {
    searchQuery = e.target.value;
    fullRender();
  });

  function resetSearch() {
    searchQuery = '';
    searchInput.value = '';
    fullRender();
    searchInput.focus();
  }
  searchClear.addEventListener('click', resetSearch);
  emptyAction.addEventListener('click', resetSearch);

  sortSelect.addEventListener('change', () => {
    sort = sortSelect.value;
    savePrefs();
    fullRender();
  });

  filterButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      setFilter(btn.dataset.filter);
      fullRender();
    });
  });

  clearDoneBtn.addEventListener('click', () => {
    deleteTasks(tasks.filter(t => t.done).map(t => t.id));
  });

  $('drawer-close').addEventListener('click', closeDrawer);
  scrim.addEventListener('click', closeDrawer);

  $('drawer-save').addEventListener('click', () => {
    const task = tasks.find(t => t.id === drawerTaskId);
    if (!task) { closeDrawer(); return; }
    const text = drawerText.value.trim();
    if (!text) { drawerText.focus(); return; }
    task.text = text;
    task.deadline = drawerDeadline.value || null;
    task.done = drawerDone.checked;
    saveTasks();
    closeDrawer();
    fullRender();
    showToast('Изменения сохранены', false);
  });

  $('drawer-delete').addEventListener('click', () => {
    const id = drawerTaskId;
    closeDrawer();
    if (id != null) deleteTasks([id]);
  });

  toastUndo.addEventListener('click', undoDelete);
  $('toast-close').addEventListener('click', hideToast);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && drawerTaskId != null) closeDrawer();
    if (e.key === 'Tab' && drawerTaskId != null) {
      const focusables = drawer.querySelectorAll('button:not([disabled]):not([hidden]), input, [tabindex="0"]');
      const visible = Array.from(focusables).filter(el => el.offsetParent !== null);
      if (!visible.length) return;
      const first = visible[0], last = visible[visible.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });

  // ---------- Drag & Drop ----------
  sortable = Sortable.create(list, {
    animation: reducedMotion.matches ? 0 : 150,
    draggable: 'li',
    filter: 'input, button, .edit-input',
    preventOnFilter: false,
    delay: 120,
    delayOnTouchOnly: true,
    disabled: sort !== 'manual',
    ghostClass: 'sortable-ghost',
    chosenClass: 'sortable-chosen',
    onStart() { isDragging = true; },
    onEnd(evt) {
      isDragging = false;
      const { oldIndex, newIndex } = evt;
      if (oldIndex == null || newIndex == null || oldIndex === newIndex) return;
      const visible = getVisible();
      const moved = visible[oldIndex];
      const target = visible[newIndex];
      if (!moved || !target) { fullRender(); return; }
      const from = tasks.findIndex(t => t.id === moved.id);
      const to = tasks.findIndex(t => t.id === target.id);
      tasks.splice(from, 1);
      tasks.splice(to, 0, moved);
      saveTasks();
    }
  });

  // ---------- Живое обновление ----------
  setInterval(() => {
    if (!isEditing && !isDragging && drawerTaskId == null) syncView();
  }, 30000);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !isEditing && !isDragging && drawerTaskId == null) syncView();
  });

  // ---------- Инициализация ----------
  $('today-line').textContent = new Date().toLocaleDateString('ru-RU', {
    weekday: 'long', day: 'numeric', month: 'long'
  });
  sortSelect.value = sort;
  setFilter(filter);
  updateDeadlineUI();
  applyTheme();
  fullRender();
});