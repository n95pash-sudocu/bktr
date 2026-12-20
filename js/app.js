import { StorageManager } from './storage.js';
import { BookParser } from './parser.js';
import { AIDetective } from './ai-detective.js';
import { UIRenderer, FORMAT_LABELS } from './ui.js';
import { XteinkSync } from './sync.js';
import { CloudBackup } from './cloud-backup.js';
import { AchievementEngine } from './achievements.js';

class BookTrackerApp {
  constructor() {
    this.storage = new StorageManager();
    this.currentFilter = 'all';
    this.activeBookId = null;
    this.pendingParsedFile = null;
  }

  async init() {
    await this.storage.initDB();
    this.bindEvents();
    this.loadSettingsToUI();
    this.renderDailyWidget();
    this.renderLibrary();
    this.refreshAchievements(false);
    UIRenderer.renderStats(this.storage.state.daily.history);
  }

  getCleanTotal(calib) {
    return Math.max(1, (Number(calib.endPage) || 1) - (Number(calib.startPage) || 1) + 1);
  }

  percentToFormatPage(percent, calib) {
    const total = this.getCleanTotal(calib);
    const cleanRead = Math.round((percent / 100) * total);
    return {
      absolutePage: (Number(calib.startPage) || 1) + cleanRead - (cleanRead > 0 ? 1 : 0),
      cleanRead,
      total
    };
  }

  formatPageToPercent(absolutePage, calib) {
    const start = Number(calib.startPage) || 1;
    const total = this.getCleanTotal(calib);
    if (absolutePage < start) return 0;
    const cleanRead = Math.min(total, absolutePage - start + 1);
    return Math.min(100, Math.max(0, (cleanRead / total) * 100));
  }

  bindEvents() {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
      });
    });

    document.querySelectorAll('.filter-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        document.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        this.currentFilter = chip.dataset.filter;
        this.renderLibrary();
      });
    });

    document.getElementById('daily-goal-select').addEventListener('change', (e) => {
      this.storage.setDailyGoal(e.target.value);
      this.renderDailyWidget();
    });

        document.getElementById('quick-sync-btn')?.addEventListener('click', async () => {
      await this.triggerAutoCloudBackup(true);
    });

        document.getElementById('reset-session-btn')?.addEventListener('click', () => {
      if (this.storage.state.daily.sessionPages <= 0) return;
      if (confirm('Обнулить страницы текущей сессии без записи в историю?')) {
        this.storage.resetSessionPages();
        this.renderDailyWidget();
      }
    });


    document.getElementById('open-add-book-btn').addEventListener('click', () => {
      this.pendingParsedFile = null;
      document.getElementById('add-book-form').reset();
      document.getElementById('new-book-file-status').textContent = 'Файл не выбран';
      document.getElementById('add-book-modal').classList.remove('hidden');
    });

    document.getElementById('new-book-file').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const statusEl = document.getElementById('new-book-file-status');
      statusEl.textContent = '⏳ Читаю файл...';
      try {
        const parsed = await BookParser.parseFile(file);
        this.pendingParsedFile = parsed;
        if (parsed.title) document.getElementById('book-title').value = parsed.title;
        if (parsed.author) document.getElementById('book-author').value = parsed.author;
        if (parsed.cover) document.getElementById('book-cover').value = parsed.cover;
        statusEl.textContent = '✅ ' + parsed.fileName + ' (' + parsed.chapters.length + ' глав)';
      } catch (err) {
        this.pendingParsedFile = null;
        statusEl.textContent = '❌ ' + err.message;
      }
    });
        document.getElementById('add-book-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const parsed = this.pendingParsedFile;
      const activeFormat = document.getElementById('new-book-format').value;
      const startReadPage = Math.max(0, Number(document.getElementById('new-book-start-page').value) || 0);
      const totalPages = Math.max(1, Number(document.getElementById('new-book-total-pages').value) || 300);

      const initialPercent = startReadPage > 0
        ? Math.min(100, (Math.min(startReadPage, totalPages) / totalPages) * 100)
        : 0;

      const newBook = this.storage.addBook({
        title: document.getElementById('book-title').value,
        author: document.getElementById('book-author').value,
        cover: document.getElementById('book-cover').value,
        status: document.getElementById('book-status').value,
        fileHash: parsed ? parsed.md5 : null,
        fileName: parsed ? parsed.fileName : null,
        activeFormat,
        progressPercent: initialPercent,
        customEndPage: totalPages
      });
      if (parsed) await this.storage.saveBookContent(newBook.id, parsed);
      this.pendingParsedFile = null;
      e.target.reset();
      this.closeAllModals();
      this.renderLibrary();
    });


    document.querySelectorAll('[data-close-modal]').forEach(el => {
      el.addEventListener('click', () => this.closeAllModals());
    });

    document.querySelectorAll('.sub-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.sub-tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.subtab-content').forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById('subtab-' + btn.dataset.subtab).classList.add('active');
      });
    });

    document.getElementById('detail-status').addEventListener('change', (e) => {
      if (!this.activeBookId) return;
      this.storage.updateBook(this.activeBookId, { status: e.target.value });
      this.renderLibrary();
      this.refreshAchievements(true);
    });

    document.getElementById('detail-active-format').addEventListener('change', async (e) => {
      if (!this.activeBookId) return;
      this.storage.updateBook(this.activeBookId, { activeFormat: e.target.value });
      await this.populateBookDetail(this.activeBookId);
      this.renderLibrary();
    });

    const handleCalibChange = async () => {
      if (!this.activeBookId) return;
      const book = this.storage.getBookById(this.activeBookId);
      const startPage = Math.max(1, Number(document.getElementById('calib-start').value) || 1);
      const endPage = Math.max(startPage, Number(document.getElementById('calib-end').value) || startPage);
      this.storage.updateBook(this.activeBookId, {
        calibrations: { ...book.calibrations, [book.activeFormat]: { startPage, endPage } }
      });
      await this.populateBookDetail(this.activeBookId);
      this.renderLibrary();
    };
    document.getElementById('calib-start').addEventListener('change', handleCalibChange);
    document.getElementById('calib-end').addEventListener('change', handleCalibChange);

    document.getElementById('update-progress-btn').addEventListener('click', async () => {
      if (!this.activeBookId) return;
      const book = this.storage.getBookById(this.activeBookId);
      const calib = book.calibrations[book.activeFormat];
      const newPage = Number(document.getElementById('current-page-input').value) || 0;
      const oldInfo = this.percentToFormatPage(book.progressPercent, calib);
      const newPercent = this.formatPageToPercent(newPage, calib);
      const newInfo = this.percentToFormatPage(newPercent, calib);
           const deltaPages = newInfo.cleanRead - oldInfo.cleanRead;
      if (deltaPages > 0) {
        this.storage.addSessionPages(deltaPages, book.activeFormat);
        this.storage.logBookSession(this.activeBookId, deltaPages, FORMAT_LABELS[book.activeFormat]);
        this.renderDailyWidget();
      }
      const isNowFinished = newPercent >= 100;
      this.storage.updateBook(this.activeBookId, {
        progressPercent: newPercent,
        status: isNowFinished ? 'finished' : book.status,
        finishedAt: isNowFinished ? (book.finishedAt || Date.now()) : book.finishedAt
      });
      await this.populateBookDetail(this.activeBookId);
      this.renderLibrary();
      this.refreshAchievements(true);
    });


    document.getElementById('add-quote-btn').addEventListener('click', async () => {
      if (!this.activeBookId) return;
      const input = document.getElementById('quote-input');
      const text = input.value.trim();
      if (!text) return;
      const book = this.storage.getBookById(this.activeBookId);
      const info = this.percentToFormatPage(book.progressPercent, book.calibrations[book.activeFormat]);
      this.storage.addQuote(this.activeBookId, text, info.absolutePage);
      input.value = '';
      await this.populateBookDetail(this.activeBookId);
      this.refreshAchievements(true);
    });

    document.getElementById('attach-book-file-input').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file || !this.activeBookId) return;
      const infoEl = document.getElementById('detail-file-info');
      infoEl.textContent = '⏳ Разбираю файл...';
      try {
        const parsed = await BookParser.parseFile(file);
        await this.storage.saveBookContent(this.activeBookId, parsed);
        const book = this.storage.getBookById(this.activeBookId);
        this.storage.updateBook(this.activeBookId, {
          fileHash: parsed.md5,
          fileName: parsed.fileName,
          cover: book.cover || parsed.cover || ''
        });
        await this.populateBookDetail(this.activeBookId);
        this.renderLibrary();
      } catch (err) {
        infoEl.textContent = '❌ ' + err.message;
      } finally {
        e.target.value = '';
      }
    });
    document.getElementById('ai-refresh-dossier-btn').addEventListener('click', async () => {
      console.log('1. Кнопка нажата!', this.activeBookId);
      if (!this.activeBookId) return;
      const book = this.storage.getBookById(this.activeBookId);
      const content = await this.storage.getBookContent(this.activeBookId);
      console.log('2. Текст книги:', content ? content.fullText.length : 'НЕТ ТЕКСТА');
      if (!content?.fullText) return alert('Сначала прикрепите файл .fb2.');

      const cached = await this.storage.getAiCache(this.activeBookId);
      const loader = document.getElementById('ai-loading-banner');
      loader.textContent = '⏳ Анализирую прочитанный фрагмент...';
      loader.classList.remove('hidden');

      try {
        console.log('3. Запрос в ProxyAPI...');
        const result = await AIDetective.generateDossier({
          apiKey: this.storage.state.settings.geminiApiKey,
          bookTitle: book.title,
          fullText: content.fullText,
          progressPercent: book.progressPercent,
          previousDossier: cached?.dossier || null,
          previousPercent: cached?.coveredUpToPercent || 0
        });
        console.log('4. Ответ получен:', result);
                await this.storage.saveAiCache(this.activeBookId, {
          dossier: result.dossier,
          coveredUpToPercent: result.coveredUpToPercent,
          updatedAt: Date.now()
        });
        UIRenderer.renderDossier(result.dossier);
        this.triggerAutoCloudBackup(false);
        console.log('5. Готово!');

      } catch (err) {
        console.error('ОШИБКА:', err);
        alert('Ошибка ИИ: ' + err.message);
      } finally {
        loader.classList.add('hidden');
      }
    });

    document.getElementById('ai-reset-dossier-btn')?.addEventListener('click', async () => {
      if (!this.activeBookId) return;
      if (confirm('Очистить накопленное досье?')) {
        await this.storage.saveAiCache(this.activeBookId, { dossier: null, coveredUpToPercent: 0 });
        UIRenderer.renderDossier(null);
      }
    });
        document.getElementById('ai-gen-secret-ach-btn')?.addEventListener('click', async () => {
      if (!this.activeBookId) return;
      const book = this.storage.getBookById(this.activeBookId);
      const content = await this.storage.getBookContent(this.activeBookId);
      if (!content?.fullText) return alert('Сначала прикрепите файл .fb2.');

      const loader = document.getElementById('ai-loading-banner');
      loader.textContent = '⏳ Загадываю 5 сюжетных ачивок по книге...';
      loader.classList.remove('hidden');
      try {
        const secrets = await AchievementEngine.generateSecretBookAchievements({
          apiKey: this.storage.state.settings.geminiApiKey,
          bookTitle: book.title,
          fullText: content.fullText
        });
        secrets.forEach(s => {
          if (book.progressPercent >= s.percent) s.unlocked = true;
        });
        const updated = this.storage.updateBook(this.activeBookId, { secretAchievements: secrets });
        UIRenderer.renderSecretBookAchievements(updated);
      } catch (err) {
        alert('Ошибка ИИ: ' + err.message);
      } finally {
        loader.classList.add('hidden');
      }
    });


    document.getElementById('ai-ask-btn').addEventListener('click', async () => {
      if (!this.activeBookId) return;
      const question = document.getElementById('ai-question-input').value.trim();
      if (!question) return;
      const book = this.storage.getBookById(this.activeBookId);
      const content = await this.storage.getBookContent(this.activeBookId);
      if (!content?.fullText) return alert('Сначала прикрепите файл .fb2.');

      const loader = document.getElementById('ai-loading-banner');
      const answerBox = document.getElementById('ai-answer-box');
      loader.textContent = '⏳ Ищу ответ...';
      loader.classList.remove('hidden');
      try {
        const answer = await AIDetective.askQuestion({
          apiKey: this.storage.state.settings.geminiApiKey,
          bookTitle: book.title,
          fullText: content.fullText,
          progressPercent: book.progressPercent,
          question
        });
        answerBox.textContent = answer;
        answerBox.classList.remove('hidden');
      } catch (err) {
        alert('Ошибка ИИ: ' + err.message);
      } finally {
        loader.classList.add('hidden');
      }
    });

    document.getElementById('ai-gen-srs-btn').addEventListener('click', async () => {
      if (!this.activeBookId) return;
      const book = this.storage.getBookById(this.activeBookId);
      const content = await this.storage.getBookContent(this.activeBookId);
      if (!content?.fullText) return alert('Сначала прикрепите файл .fb2.');

      const loader = document.getElementById('ai-loading-banner');
      loader.textContent = '⏳ Создаю карточки...';
      loader.classList.remove('hidden');
      try {
        const cards = await AIDetective.generateFlashcards({
          apiKey: this.storage.state.settings.geminiApiKey,
          bookTitle: book.title,
          fullText: content.fullText,
          progressPercent: book.progressPercent
        });
        const existing = [...(book.srsCards || [])];
        cards.forEach(item => existing.push({
          id: crypto.randomUUID(), q: item.q, a: item.a, interval: 1, nextReview: Date.now()
        }));
        const updated = this.storage.updateBook(this.activeBookId, { srsCards: existing });
        UIRenderer.renderSRS(updated, (id, days) => this.rateSrsCard(id, days));
        alert('Добавлено ' + cards.length + ' карточек!');
      } catch (err) {
        alert('Ошибка ИИ: ' + err.message);
      } finally {
        loader.classList.add('hidden');
      }
    });
        document.getElementById('sync-xteink-server-btn')?.addEventListener('click', async () => {
      if (!this.activeBookId) return;
      const book = this.storage.getBookById(this.activeBookId);
      const statusEl = document.getElementById('xteink-sync-status');
      statusEl.textContent = '⏳ Запрашиваю прогресс с сервера...';
      try {
        const pct = await XteinkSync.fetchFromServer({
          serverUrl: this.storage.state.settings.syncServerUrl,
          username: this.storage.state.settings.syncUsername,
          fileHash: book.fileHash
        });
        await this.applySyncedPercent(book, pct);
        statusEl.textContent = '✅ Синхронизировано с сервером: ' + pct + '%';
      } catch (err) {
        statusEl.textContent = '❌ ' + err.message;
      }
    });

    document.getElementById('sync-xteink-folder-btn')?.addEventListener('click', async () => {
      if (!this.activeBookId) return;
      const book = this.storage.getBookById(this.activeBookId);
      const statusEl = document.getElementById('xteink-sync-status');
      statusEl.textContent = '⏳ Ищу файл прогресса в папке ридера...';
      try {
        const pct = await XteinkSync.readFromReaderFolder(book.fileName);
        await this.applySyncedPercent(book, pct);
        statusEl.textContent = '✅ Считано из папки ридера: ' + pct + '%';
      } catch (err) {
        statusEl.textContent = '❌ ' + err.message;
      }
    });

    
    document.getElementById('delete-book-btn').addEventListener('click', () => {
      if (!this.activeBookId) return;
      if (confirm('Удалить эту книгу?')) {
        this.storage.deleteBook(this.activeBookId);
        this.closeAllModals();
        this.renderLibrary();
      }
    });

           document.getElementById('save-settings-btn').addEventListener('click', () => {
      const levels = new Array(1, 2, 3, 4);
      this.storage.updateSettings({
        dayStartHour: Number(document.getElementById('day-start-hour').value) || 0,
        geminiApiKey: document.getElementById('gemini-api-key').value.trim(),
        syncServerUrl: document.getElementById('sync-server-url').value.trim(),
        syncUsername: document.getElementById('sync-username').value.trim(),
        ghOwner: document.getElementById('gh-owner')?.value.trim() || '',
        ghRepo: document.getElementById('gh-repo')?.value.trim() || '',
        ghToken: document.getElementById('gh-token')?.value.trim() || '',
        formatGoals: {
          yandex: levels.map(i => Math.max(1, Number(document.getElementById('goal-yandex-' + i).value) || 30)),
          paper: levels.map(i => Math.max(1, Number(document.getElementById('goal-paper-' + i).value) || 20)),
          xteink: levels.map(i => Math.max(1, Number(document.getElementById('goal-xteink-' + i).value) || 50))
        }
      });
      const fmt = this.storage.state.daily.lastFormat || 'xteink';
      this.storage.state.daily.sessionPoints = this.storage.pagesToPoints(this.storage.state.daily.sessionPages, fmt);
      this.storage.saveState();
      this.renderDailyWidget();
      this.renderStatsTab();
      alert('Настройки сохранены.');
    });


    document.getElementById('cloud-upload-btn')?.addEventListener('click', async () => {
      await this.triggerAutoCloudBackup(true);
    });

    document.getElementById('cloud-download-btn')?.addEventListener('click', async () => {
      const statusEl = document.getElementById('cloud-status-text');
      const { ghToken, ghOwner, ghRepo } = this.storage.state.settings;
      statusEl.textContent = '⏳ Загружаю резервную копию из закрытого репозитория...';
      try {
        const jsonStr = await CloudBackup.downloadBackup({ token: ghToken, owner: ghOwner, repo: ghRepo });
        await this.storage.importFullBackup(jsonStr);
        this.loadSettingsToUI();
        this.renderDailyWidget();
        this.renderLibrary();
        UIRenderer.renderStats(this.storage.state.daily.history);
        statusEl.textContent = '✅ Данные успешно восстановлены из облака!';
      } catch (err) {
        statusEl.textContent = '❌ ' + err.message;
      }
    });


    document.getElementById('export-data-btn').addEventListener('click', async () => {
      const json = await this.storage.exportFullBackup();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      a.download = 'booktracker-backup-' + new Date().toISOString().split('T')[0] + '.json';
      a.click();
    });

    document.getElementById('import-data-input').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        await this.storage.importFullBackup(await file.text());
        this.loadSettingsToUI();
        this.renderDailyWidget();
        this.renderLibrary();
        UIRenderer.renderStats(this.storage.state.daily.history);
        alert('Резервная копия восстановлена!');
      } catch (err) {
        alert('Ошибка импорта: ' + err.message);
      } finally {
        e.target.value = '';
      }
    });
  }

    async applySyncedPercent(book, newPercent) {
    const calib = book.calibrations[book.activeFormat];
    const oldInfo = this.percentToFormatPage(book.progressPercent, calib);
    const newInfo = this.percentToFormatPage(newPercent, calib);
    const deltaPages = newInfo.cleanRead - oldInfo.cleanRead;

    if (deltaPages > 0) {
      this.storage.addSessionPages(deltaPages, book.activeFormat);
      this.storage.logBookSession(book.id, deltaPages, FORMAT_LABELS[book.activeFormat]);
      this.renderDailyWidget();
    }

    const isNowFinished = newPercent >= 100;
    this.storage.updateBook(book.id, {
      progressPercent: newPercent,
      status: isNowFinished ? 'finished' : book.status,
      finishedAt: isNowFinished ? (book.finishedAt || Date.now()) : book.finishedAt
    });
    await this.populateBookDetail(book.id);
    this.renderLibrary();
  }

  
  rateSrsCard(cardId, days) {
    if (!this.activeBookId) return;
    const book = this.storage.getBookById(this.activeBookId);
    const updatedCards = book.srsCards.map(c =>
      c.id === cardId ? { ...c, interval: days, nextReview: Date.now() + days * 86400000 } : c
    );
    const updatedBook = this.storage.updateBook(this.activeBookId, { srsCards: updatedCards });
    UIRenderer.renderSRS(updatedBook, (id, d) => this.rateSrsCard(id, d));
  }

  closeAllModals() {
    document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    this.activeBookId = null;
  }

    renderDailyWidget() {
    const { sessionPages, sessionPoints, lastFormat, streak } = this.storage.state.daily;
    const startHour = String(this.storage.state.settings.dayStartHour ?? 8).padStart(2, '0');
    const fmt = lastFormat || 'xteink';
    const pts = sessionPoints ?? this.storage.pagesToPoints(sessionPages, fmt);
    const { goals, thresholds, completedLevels, completedCount } = this.storage.evaluateGoalsFromPoints(pts, fmt);

    document.getElementById('daily-session-label').textContent = 'Прочитано за сессию (день с ' + startHour + ':00)';
    const halfDone = pts >= 50;
    const displayStreak = halfDone && streak === 0 ? 1 : streak;
    document.getElementById('streak-count').textContent = displayStreak;
    document.getElementById('session-pages').textContent = Math.round(sessionPages);

    const circleNums = ['①', '②', '③', '④'];
    const pillsEl = document.getElementById('daily-goal-pills');
    if (pillsEl) {
      pillsEl.innerHTML = completedLevels.map((done, i) => {
        const cls = done ? 'color: var(--success); font-weight:700;' : 'color: var(--text-muted); opacity:0.45;';
        return `<span style="${cls}" title="Цель ${i + 1}: ${goals[i]} стр. (${FORMAT_LABELS[fmt]})">${circleNums[i]}</span>`;
      }).join('');
    }

    // Определяем следующую непокорённую цель (1 -> 2 -> 3 -> 4)
    const nextIdx = Math.min(3, completedCount);
    const targetPts = thresholds[nextIdx];
    const targetPages = goals[nextIdx];
    const prevPts = nextIdx > 0 ? thresholds[nextIdx - 1] : 0;

    document.getElementById('daily-next-goal-label').textContent =
      completedCount >= 4
        ? 'Все 4 цели взяты!'
        : `Цель ${nextIdx + 1}: ${targetPages} стр. (${FORMAT_LABELS[fmt]})`;

    const pct = completedCount >= 4
      ? 100
      : Math.min(100, Math.max(0, Math.round(((pts - prevPts) / Math.max(1, targetPts - prevPts)) * 100)));

    document.getElementById('daily-progress-fill').style.width = pct + '%';

    let statusMsg = 'До 50% первой цели (серия) осталось немного';
    if (sessionPages === 0) {
      statusMsg = 'Отметьте прогресс в книге, чтобы начать';
    } else if (completedCount >= 4) {
      statusMsg = '🎉 Все 4 ступени дня выполнены!';
    } else if (completedCount >= 1) {
      statusMsg = `✅ Взято целей: ${completedCount} из 4 • до Цель ${nextIdx + 1}: ${pct}%`;
    } else if (halfDone) {
      statusMsg = `🔥 Серия дня спасена (50%+) • до Цель 1: ${pct}%`;
    } else {
      statusMsg = `Прогресс до Цель 1: ${pct}%`;
    }
    document.getElementById('daily-status-text').textContent = statusMsg;
  }


  renderLibrary() {
    const books = this.storage.getBooks().filter(b =>
      this.currentFilter === 'all' ? true : b.status === this.currentFilter
    );
    UIRenderer.renderLibraryGrid(
      books,
      (pct, calib) => this.percentToFormatPage(pct, calib),
      (id) => this.openBookDetail(id)
    );
  }

  async openBookDetail(bookId) {
    this.activeBookId = bookId;
    await this.populateBookDetail(bookId);
    document.getElementById('book-detail-modal').classList.remove('hidden');
  }

  async populateBookDetail(bookId) {
    const book = this.storage.getBookById(bookId);
    if (!book) return;
    const fmt = book.activeFormat;
    const calib = book.calibrations[fmt];
    const info = this.percentToFormatPage(book.progressPercent, calib);

    document.getElementById('detail-book-title').textContent = book.title;
    document.getElementById('detail-status').value = book.status;
    document.getElementById('detail-active-format').value = fmt;
    document.getElementById('calib-format-label').textContent = FORMAT_LABELS[fmt];
    document.getElementById('calib-start').value = calib.startPage;
    document.getElementById('calib-end').value = calib.endPage;
    document.getElementById('calib-total-clean').textContent = info.total + ' стр.';
    document.getElementById('current-page-input').value = info.absolutePage;
    document.getElementById('detail-percent').textContent = (Math.round(book.progressPercent * 10) / 10) + '%';
    document.getElementById('detail-clean-read').textContent = info.cleanRead + ' / ' + info.total;

    UIRenderer.renderQuotes(book.quotes);

    const content = await this.storage.getBookContent(bookId);
    const fileInfoEl = document.getElementById('detail-file-info');
    if (content) {
      const kChars = Math.round(content.fullText.length / 1000);
      fileInfoEl.innerHTML = '✅ Прикреплен: <strong>' + content.fileName + '</strong> (' + content.chapters.length + ' глав, ~' + kChars + ' тыс. симв.)<br>MD5: <code>' + content.md5 + '</code>';
    } else {
      fileInfoEl.textContent = 'Файл не прикреплен.';
    }

    const safePct = Math.max(0, Math.round((book.progressPercent - 2) * 10) / 10);
    document.getElementById('ai-safe-point-label').textContent = 'Отсечка без спойлеров: ' + safePct + '%';
    document.getElementById('ai-answer-box').classList.add('hidden');
    document.getElementById('ai-question-input').value = '';

    const cachedAi = await this.storage.getAiCache(bookId);
    UIRenderer.renderDossier(cachedAi?.dossier || null);
    UIRenderer.renderSRS(book, (id, days) => this.rateSrsCard(id, days));
    UIRenderer.renderSecretBookAchievements(book);
  }

      async triggerAutoCloudBackup(isManual = false) {
    const { ghToken, ghOwner, ghRepo } = this.storage.state.settings;
    if (!ghToken || !ghOwner || !ghRepo) {
      if (isManual) alert('Сначала заполните логин GitHub, имя репозитория и токен во вкладке «Настройки и Бэкап».');
      return;
    }
    const statusEl = document.getElementById('cloud-status-text');
    const dailyStatus = document.getElementById('daily-status-text');
    if (statusEl) statusEl.textContent = '⏳ Синхронизирую с закрытым репозиторием...';
    if (dailyStatus && isManual) dailyStatus.textContent = '⏳ Отправляю прогресс в облако...';

    try {
      const jsonStr = await this.storage.exportFullBackup();
      await CloudBackup.uploadBackup({ token: ghToken, owner: ghOwner, repo: ghRepo }, jsonStr);
      const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (statusEl) statusEl.textContent = '✅ Облачный бэкап обновлен (' + timeStr + ')';
      if (dailyStatus && isManual) dailyStatus.textContent = '✅ Синхронизировано в ' + timeStr;
    } catch (err) {
      console.warn('Ошибка автобэкапа:', err);
      if (statusEl) statusEl.textContent = '❌ ' + err.message;
      if (dailyStatus && isManual) dailyStatus.textContent = '❌ ' + err.message;
    }
  }


    refreshAchievements(notify = true) {
    const all = AchievementEngine.evaluateAll(this.storage.state);
    const savedUnlocked = new Set(this.storage.state.unlockedAchievements || []);
    let changed = false;

    all.forEach(ach => {
      if (ach.unlocked && !savedUnlocked.has(ach.id)) {
        savedUnlocked.add(ach.id);
        changed = true;
        if (notify) {
          UIRenderer.showCalmToast(`${ach.icon} Достижение: ${ach.title}`);
        }
      }
    });

    if (this.activeBookId) {
      const book = this.storage.getBookById(this.activeBookId);
      if (book && Array.isArray(book.secretAchievements)) {
        let bookChanged = false;
        const updatedSecrets = book.secretAchievements.map(s => {
          if (!s.unlocked && book.progressPercent >= s.percent) {
            bookChanged = true;
            if (notify) UIRenderer.showCalmToast(`🏆 Тайная ачивка: ${s.title}`);
            return { ...s, unlocked: true };
          }
          return s;
        });
        if (bookChanged) {
          const updatedBook = this.storage.updateBook(book.id, { secretAchievements: updatedSecrets });
          UIRenderer.renderSecretBookAchievements(updatedBook);
        }
      }
    }

    if (changed) {
      this.storage.state.unlockedAchievements = Array.from(savedUnlocked);
      this.storage.saveState();
    }
    UIRenderer.renderAchievements(all);
  }


    loadSettingsToUI() {
    const { dayStartHour, geminiApiKey, syncServerUrl, syncUsername, ghOwner, ghRepo, ghToken, formatGoals } = this.storage.state.settings;
    document.getElementById('day-start-hour').value = String(dayStartHour ?? 8);
    document.getElementById('gemini-api-key').value = geminiApiKey;
    document.getElementById('sync-server-url').value = syncServerUrl;
    document.getElementById('sync-username').value = syncUsername;
    if (document.getElementById('gh-owner')) document.getElementById('gh-owner').value = ghOwner || '';
    if (document.getElementById('gh-repo')) document.getElementById('gh-repo').value = ghRepo || '';
    if (document.getElementById('gh-token')) document.getElementById('gh-token').value = ghToken || '';

    if (formatGoals) {
      const formats = new Array('yandex', 'paper', 'xteink');
      const levels = new Array(1, 2, 3, 4);
      formats.forEach(f => {
        levels.forEach(i => {
          const el = document.getElementById('goal-' + f + '-' + i);
          if (el && formatGoals[f]) el.value = formatGoals[f][i - 1];
        });
      });
    }
  }
}
  


window.addEventListener('DOMContentLoaded', () => {
  const app = new BookTrackerApp();
  app.init();
});
