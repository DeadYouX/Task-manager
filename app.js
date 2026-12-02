document.addEventListener('DOMContentLoaded', () => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const toLocalInputValue = (d) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

  let lastId = 0;
  const uid = () => { const t = Date.now(); lastId = t > lastId ? t : lastId + 1; return lastId; };

  const STORAGE_KEY = 'tasks';
  const PREFS_KEY = 'todo_prefs';
  const FILTERS = ['all', 'active', 'overdue', 'done'];
  const SORTS = ['manual', 'deadline', 'newest', 'alpha'];

  // ---------- DOM ----------
  const form = $('task-form'), input = $('task-input'), deadlineInput = $('task-deadline');
  const deadlineToggle = $('deadline-toggle'), deadlineLabel = $('deadline-label');
  const deadlinePanel = $('deadline-panel'), deadlineClear = $('deadline-clear');
  const list = $('task-list'), counter = $('counter'), progressFill = $('progress-fill');
  const searchInput = $('search'), searchClear = $('search-clear'), sortSelect = $('sort');
  const filterButtons = Array.from(document.querySelectorAll('.filters button'));
  const dragHint = $('drag-hint');
  const emptyState = $('empty-state'), emptyIcon = $('empty-icon'), emptyText = $('empty-text');
  const clearDoneBtn = $('clear-done');
  const drawer = $('drawer'), scrim = $('scrim');
  const drawerText = $('drawer-text'), drawerDeadline = $('drawer-deadline');
  const drawerDone = $('drawer-done'), drawerMeta = $('drawer-meta');
  const toast = $('toast'), toastMsg = $('toast-msg'), toastUndo = $('toast-undo');

  // ---------- Состояние ----------
  let tasks = loadTasks();
  let { filter, sort } = loadPrefs();
  let searchQuery = '';
  let sortable = null, isDragging = false, isEditing = false;
  let drawerTaskId = null, lastFocus = null;
  let undoData = null, toastTimer = null;
  const rowRefs = new Map();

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
    deadlineToggle.classList.toggle('open', open);
    deadlineToggle.setAttribute('aria-expanded', String(open));
  }

  deadlineToggle.addEventListener('click', () => setDeadlinePanel(deadlinePanel.hidden));
  deadlineInput.addEventListener('input', updateDeadlineUI);
  deadlineInput.addEventListener('change', updateDeadlineUI);

  deadlineClear.addEventListener('click', () => {
    deadlineInput.value = '';
    updateDeadlineUI();
  });

  document.querySelectorAll('.preset-row button').forEach(btn => {
    btn.addEventListener('click', () => {
      const now = new Date();
      let d;
      switch (btn.dataset.preset) {
        case 'hour':
          d = new Date(now.getTime() + 36e5);
          break;
        case 'evening':
          d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0);
          if (d <= now) d = new Date(d.getTime() + 864e5);
          break;
        case 'tomorrow':
          d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0);
          break;
        case 'week':
          d = new Date(now.getTime() + 7 * 864e5);
          break;
        default:
          return;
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
    return '⏰ ' + abs + (rel ? ' · ' + rel : '');
  }

  function truncate(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }

  // ---------- Построение строки ----------
  function buildRow(task) {
    const li = document.createElement('li');
    li.dataset.id = task.id;
    const overdue = isOverdue(task);
    if (task.done) li.classList.add('done');
    if (overdue) li.classList.add('overdue');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'done-check';
    cb.checked = task.done;
    cb.setAttribute('aria-label', 'Отметить выполненной');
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

    const info = document.createElement('button');
    info.type = 'button';
    info.className = 'icon-btn details-btn';
    info.textContent = '⋯';
    info.title = 'Детали задачи';
    info.setAttribute('aria-label', 'Детали задачи');
    info.addEventListener('click', () => openDrawer(task, info));

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'delete-btn';
    del.textContent = '✕';
    del.title = 'Удалить';
    del.setAttribute('aria-label', 'Удалить задачу');
    del.addEventListener('click', () => deleteTasks([task.id]));

    li.append(cb, body, info, del);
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

  // ---------- Точечное обновление строки (без пересоздания) ----------
  function patchRow(task) {
    const r = rowRefs.get(task.id);
    if (!r || r.li.classList.contains('removing')) return;
    const od = isOverdue(task);
    r.li.classList.toggle('done', task.done);
    r.li.classList.toggle('overdue', od);
    if (r.cb.checked !== task.done) r.cb.checked = task.done;
    if (r.span.textContent !== task.text) r.span.textContent = task.text;

    let meta = r.body.querySelector('.task-meta');
    if (task.deadline) {
      if (!meta) {
        meta = buildMeta(task);
        r.body.appendChild(meta);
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
    setTimeout(() => {
      li.remove();
      rowRefs.delete(id);
    }, 280);
  }

  // ---------- Статистика и пустые состояния ----------
  function emptyMessage() {
    if (searchQuery.trim()) return { icon: '🔍', text: `Ничего не найдено по запросу «${searchQuery.trim()}»` };
    switch (filter) {
      case 'active': return { icon: '🌿', text: 'Нет активных задач — всё выполнено или просрочено' };
      case 'overdue': return { icon: '🎉', text: 'Просроченных задач нет. Отличный темп!' };
      case 'done': return { icon: '✦', text: 'Пока ничего не выполнено — отметьте первую задачу' };
      default: return { icon: '✦', text: 'Задач пока нет — добавьте первую выше' };
    }
  }

  function updateStats() {
    const c = getCounts();
    $('count-all').textContent = c.all;
    $('count-active').textContent = c.active;
    $('count-overdue').textContent = c.overdue;
    $('count-done').textContent = c.done;
    document.querySelector('[data-filter="overdue"]').classList.toggle('has-overdue', c.overdue > 0);

    counter.textContent = c.all ? `Выполнено: ${c.done} из ${c.all}` : 'Задач пока нет';
    progressFill.style.width = c.all ? (c.done / c.all * 100) + '%' : '0%';
    clearDoneBtn.hidden = c.done === 0;
    searchClear.hidden = !searchQuery;

    const visCount = getVisible().length;
    if (visCount === 0) {
      const m = emptyMessage();
      emptyIcon.textContent = m.icon;
      emptyText.textContent = m.text;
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

  // ---------- Полная отрисовка (только при смене вида/восстановлении) ----------
  function fullRender() {
    rowRefs.clear();
    list.innerHTML = '';
    getVisible().forEach(task => list.appendChild(buildRow(task)));
    updateStats();
    updateDragAvailability();
  }

  // ---------- Сверка вида: патч на месте, если состав и порядок не менялись ----------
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

  // ---------- Редактирование по двойному клику ----------
  function startEdit(li, task, span) {
    if (isEditing) return;
    isEditing = true;
    if (sortable) sortable.option('disabled', true);

    const editInput = document.createElement('input');
    editInput.type = 'text';
    editInput.className = 'edit-input';
    editInput.maxLength = 200;
    editInput.value = task.text;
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
    toastTimer = setTimeout(hideToast, 6000);
  }

  function hideToast() {
    toast.classList.remove('visible');
    undoData = null;
    clearTimeout(toastTimer);
  }

  // ---------- Drawer ----------
  function openDrawer(task, trigger) {
    drawerTaskId = task.id;
    lastFocus = trigger || null;
    drawerText.value = task.text;
    drawerDeadline.value = task.deadline || '';
    drawerDone.checked = task.done;
    drawerMeta.textContent = 'Создана: ' + new Date(task.createdAt || task.id).toLocaleString('ru-RU', {
      day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit'
    });
    drawer.classList.add('open');
    scrim.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
    drawerText.focus();
  }

  function closeDrawer() {
    drawer.classList.remove('open');
    scrim.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    drawerTaskId = null;
    if (lastFocus && lastFocus.isConnected) lastFocus.focus();
  }

  // ---------- Фильтры ----------
  function setFilter(value) {
    filter = value;
    filterButtons.forEach(b => b.classList.toggle('active', b.dataset.filter === value));
    savePrefs();
  }

  // ---------- События ----------
  form.addEventListener('submit', e => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const task = {
      id: uid(),
      text,
      done: false,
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
      list.insertBefore(buildRow(task), alive[idx] || null);
      updateStats();
    }
    input.focus();
  });

  searchInput.addEventListener('input', e => {
    searchQuery = e.target.value;
    fullRender();
  });

  searchClear.addEventListener('click', () => {
    searchQuery = '';
    searchInput.value = '';
    fullRender();
    searchInput.focus();
  });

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
  });

  // ---------- Drag & Drop ----------
  sortable = Sortable.create(list, {
    animation: 150,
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

  // ---------- Живое обновление просрочки ----------
  setInterval(() => {
    if (!isEditing && !isDragging && drawerTaskId == null) syncView();
  }, 30000);

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !isEditing && !isDragging && drawerTaskId == null) syncView();
  });

  // ---------- Инициализация ----------
  sortSelect.value = sort;
  filterButtons.forEach(b => b.classList.toggle('active', b.dataset.filter === filter));
  updateDeadlineUI();
  fullRender();
});