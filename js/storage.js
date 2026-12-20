const STORAGE_KEY = 'book_tracker_state_v1';
const DB_NAME = 'BookTrackerContentDB';
const DB_VERSION = 1;

export const DEFAULT_FORMAT_GOALS = {
  yandex: new Array(30, 50, 75, 100),
  paper: new Array(20, 35, 50, 70),
  xteink: new Array(50, 85, 130, 170)
};


export function getReadingDayKey(date = new Date(), dayStartHour = 8) {
  const shifted = new Date(date.getTime() - dayStartHour * 3600000);
  const y = shifted.getFullYear();
  const m = String(shifted.getMonth() + 1).padStart(2, '0');
  const d = String(shifted.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatShortDate(isoOrDateStr) {
  if (!isoOrDateStr || isoOrDateStr === 'earlier') return '';
  const parts = isoOrDateStr.split('-');
  if (parts.length !== 3) return isoOrDateStr;
  return `${parts[2]}.${parts[1]}.${parts[0].slice(-2)}`;
}

const DEFAULT_STATE = {
  books: [],
  unlockedAchievements: [],
  achievementDates: {},
  daily: {
    sessionPages: 0,
    sessionPoints: 0,
    lastFormat: 'xteink',
    currentSessionDate: null,
    streak: 0,
    lastCompletedDate: null,
    history: []
  },
  settings: {
    dayStartHour: 8,
    geminiApiKey: '',
    syncServerUrl: '',
    syncUsername: '',
    ghOwner: '',
    ghRepo: '',
    ghToken: '',
    formatGoals: JSON.parse(JSON.stringify(DEFAULT_FORMAT_GOALS))
  }
};

export class StorageManager {
  constructor() {
    this.state = this.loadState();
    this.db = null;
  }

  loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULT_STATE),
        ...parsed,
        daily: { ...structuredClone(DEFAULT_STATE.daily), ...(parsed.daily || {}) },
        settings: {
          ...structuredClone(DEFAULT_STATE.settings),
          ...(parsed.settings || {}),
          formatGoals: {
            ...structuredClone(DEFAULT_FORMAT_GOALS),
            ...(parsed.settings?.formatGoals || {})
          }
        }
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
  }

  async initDB() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('bookContents')) {
          db.createObjectStore('bookContents', { keyPath: 'bookId' });
        }
        if (!db.objectStoreNames.contains('aiCache')) {
          db.createObjectStore('aiCache', { keyPath: 'bookId' });
        }
      };
      req.onsuccess = () => {
        this.db = req.result;
        resolve();
      };
      req.onerror = () => reject(req.error);
    });
  }

  // Переводит прочитанные страницы формата в единые "очки" (где 100 очков = 1-я цель этого формата)
  pagesToPoints(pages, format) {
    const goals = this.state.settings.formatGoals?.[format] || DEFAULT_FORMAT_GOALS.xteink;
    const baseGoal = Math.max(1, Number(goals[0]) || 50);
    return (pages / baseGoal) * 100;
  }

  // Считает, сколько из 4 целей выполнено по набранным очкам
  evaluateGoalsFromPoints(points, format = 'xteink') {
    const goals = this.state.settings.formatGoals?.[format] || DEFAULT_FORMAT_GOALS.xteink;
    const baseGoal = Math.max(1, Number(goals[0]) || 50);
    const thresholds = goals.map(g => (Number(g) / baseGoal) * 100);
    const completedLevels = thresholds.map(t => points >= t - 0.01);
    const completedCount = completedLevels.filter(Boolean).length;
    return { goals, thresholds, completedLevels, completedCount };
  }

  checkAndRolloverDay() {
    const startHour = this.state.settings.dayStartHour ?? 8;
    const todayKey = getReadingDayKey(new Date(), startHour);
    const activeDate = this.state.daily.currentSessionDate;

    if (activeDate && activeDate !== todayKey) {
      const prevPages = Math.round(this.state.daily.sessionPages);
      const prevPoints = this.state.daily.sessionPoints ?? this.pagesToPoints(prevPages, this.state.daily.lastFormat || 'xteink');
      const fmt = this.state.daily.lastFormat || 'xteink';
      const { completedLevels } = this.evaluateGoalsFromPoints(prevPoints, fmt);

      if (prevPages > 0) {
        // Серия засчитывается от 50% первой цели (50 очков)
        if (prevPoints >= 50) {
          const yesterdayKey = getReadingDayKey(new Date(Date.now() - 86400000), startHour);
          const last = this.state.daily.lastCompletedDate;
          if (last === yesterdayKey || activeDate === yesterdayKey) {
            this.state.daily.streak = (last === yesterdayKey) ? this.state.daily.streak + 1 : 1;
          } else {
            this.state.daily.streak = 1;
          }
          this.state.daily.lastCompletedDate = activeDate;
        }

                this.state.daily.history.unshift({
          date: activeDate,
          pages: prevPages,
          points: Math.round(prevPoints),
          format: fmt,
          completedLevels,
          goalNumbers: [...goals]
        });


      }

      this.state.daily.sessionPages = 0;
      this.state.daily.sessionPoints = 0;
      this.state.daily.currentSessionDate = todayKey;
      this.saveState();
      return true;
    }

    if (!activeDate) {
      this.state.daily.currentSessionDate = todayKey;
      this.saveState();
    }
    return false;
  }

  addSessionPages(deltaPages, format = 'xteink') {
    if (deltaPages <= 0) return;
    this.checkAndRolloverDay();
    const startHour = this.state.settings.dayStartHour ?? 8;
    this.state.daily.currentSessionDate = getReadingDayKey(new Date(), startHour);
    this.state.daily.lastFormat = format;
    this.state.daily.sessionPages = Math.round((this.state.daily.sessionPages + deltaPages) * 10) / 10;
    const addedPoints = this.pagesToPoints(deltaPages, format);
    this.state.daily.sessionPoints = Math.round(((this.state.daily.sessionPoints || 0) + addedPoints) * 100) / 100;
    this.saveState();
  }

  resetSessionPages() {
    this.state.daily.sessionPages = 0;
    this.state.daily.sessionPoints = 0;
    this.saveState();
  }

  deleteHistoryItem(index) {
    if (index >= 0 && index < this.state.daily.history.length) {
      this.state.daily.history.splice(index, 1);
      this.saveState();
    }
  }

  updateSettings(newSettings) {
    this.state.settings = { ...this.state.settings, ...newSettings };
    this.saveState();
  }

  getBooks() {
    return this.state.books;
  }

  getBookById(id) {
    return this.state.books.find(b => b.id === id);
  }

  addBook({
    title,
    author,
    cover,
    status,
    fileHash = null,
    fileName = null,
    activeFormat = 'xteink',
    progressPercent = 0,
    customEndPage = null
  }) {
    const endVal = Number(customEndPage) > 0 ? Number(customEndPage) : null;
    const newBook = {
      id: crypto.randomUUID(),
      title: title.trim(),
      author: author.trim(),
      cover: cover?.trim() || '',
      status: status || 'reading',
      activeFormat,
      progressPercent: Math.min(100, Math.max(0, Number(progressPercent) || 0)),
      fileHash,
      fileName,
      quotes: [],
      srsCards: [],
      secretAchievements: [],
      startedFromPage: Number(progressPercent) > 0,
      startedAt: Number(progressPercent) > 0 ? Date.now() : null,
      finishedAt: status === 'finished' ? Date.now() : null,
      readingLog: [],
      calibrations: {
        yandex: { startPage: 1, endPage: activeFormat === 'yandex' && endVal ? endVal : 300 },
        xteink: { startPage: 1, endPage: activeFormat === 'xteink' && endVal ? endVal : 450 },
        paper: { startPage: 1, endPage: activeFormat === 'paper' && endVal ? endVal : 320 }
      },
      createdAt: Date.now()
    };
    this.state.books.unshift(newBook);
    this.saveState();
    return newBook;
  }

  updateBook(id, patch) {
    const idx = this.state.books.findIndex(b => b.id === id);
    if (idx === -1) return null;
    this.state.books[idx] = { ...this.state.books[idx], ...patch };
    this.saveState();
    return this.state.books[idx];
  }

  deleteBook(id) {
    this.state.books = this.state.books.filter(b => b.id !== id);
    this.saveState();
    if (this.db) {
      const tx = this.db.transaction(['bookContents', 'aiCache'], 'readwrite');
      tx.objectStore('bookContents').delete(id);
      tx.objectStore('aiCache').delete(id);
    }
  }

  addQuote(bookId, text, pageLabel) {
    const book = this.getBookById(bookId);
    if (!book) return;
    const quotes = [
      { id: crypto.randomUUID(), text: text.trim(), page: pageLabel, date: new Date().toLocaleDateString('ru-RU') },
      ...book.quotes
    ];
    this.updateBook(bookId, { quotes });
  }

  logBookSession(bookId, deltaPages, formatLabel) {
    if (deltaPages <= 0) return;
    const book = this.getBookById(bookId);
    if (!book) return;
    const startHour = this.state.settings.dayStartHour ?? 8;
    const today = getReadingDayKey(new Date(), startHour);
    const log = Array.isArray(book.readingLog) ? [...book.readingLog] : [];
    const rounded = Math.round(deltaPages * 10) / 10;

    if (log.length > 0 && log[0].date === today) {
      log[0] = { ...log[0], pages: Math.round((log[0].pages + rounded) * 10) / 10, format: formatLabel };
    } else {
      log.unshift({ date: today, pages: rounded, format: formatLabel });
    }
    this.updateBook(bookId, { startedAt: book.startedAt || Date.now(), readingLog: log });
  }

  saveBookContent(bookId, contentObj) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction('bookContents', 'readwrite');
      tx.objectStore('bookContents').put({ bookId, ...contentObj });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  getBookContent(bookId) {
    return new Promise((resolve) => {
      const tx = this.db.transaction('bookContents', 'readonly');
      const req = tx.objectStore('bookContents').get(bookId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  }

  saveAiCache(bookId, cacheObj) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction('aiCache', 'readwrite');
      tx.objectStore('aiCache').put({ bookId, ...cacheObj });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  getAiCache(bookId) {
    return new Promise((resolve) => {
      const tx = this.db.transaction('aiCache', 'readonly');
      const req = tx.objectStore('aiCache').get(bookId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  }

  async exportFullBackup() {
    const contents = await new Promise((resolve) => {
      const tx = this.db.transaction('bookContents', 'readonly');
      const req = tx.objectStore('bookContents').getAll();
      req.onsuccess = () => resolve(req.result || []);
    });
    const aiCaches = await new Promise((resolve) => {
      const tx = this.db.transaction('aiCache', 'readonly');
      const req = tx.objectStore('aiCache').getAll();
      req.onsuccess = () => resolve(req.result || []);
    });
    return JSON.stringify({
      exportedAt: new Date().toISOString(),
      state: this.state,
      contents,
      aiCaches
    });
  }

  async importFullBackup(jsonString) {
    const parsed = JSON.parse(jsonString);
    if (!parsed.state) throw new Error('Некорректный файл резервной копии');
    this.state = {
      ...structuredClone(DEFAULT_STATE),
      ...parsed.state,
      daily: { ...structuredClone(DEFAULT_STATE.daily), ...(parsed.state.daily || {}) },
      settings: {
        ...structuredClone(DEFAULT_STATE.settings),
        ...(parsed.state.settings || {}),
        formatGoals: {
          ...structuredClone(DEFAULT_FORMAT_GOALS),
          ...(parsed.state.settings?.formatGoals || {})
        }
      }
    };
    this.saveState();

    const tx = this.db.transaction(['bookContents', 'aiCache'], 'readwrite');
    tx.objectStore('bookContents').clear();
    tx.objectStore('aiCache').clear();
    (parsed.contents || []).forEach(c => tx.objectStore('bookContents').put(c));
    (parsed.aiCaches || []).forEach(a => tx.objectStore('aiCache').put(a));
    return new Promise((resolve) => { tx.oncomplete = () => resolve(); });
  }
}
