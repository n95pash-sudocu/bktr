const STATE_KEY = 'booktracker_state_v1';
const DB_NAME = 'BookTrackerDB';
const DB_VERSION = 1;

export function getReadingDayKey(dateObj = new Date(), startHour = 8) {
  const shifted = new Date(dateObj.getTime() - Number(startHour) * 3600 * 1000);
  const y = shifted.getFullYear();
  const m = String(shifted.getMonth() + 1).padStart(2, '0');
  const d = String(shifted.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const DEFAULT_STATE = {
  books: [],
  daily: {
    goal: 50,
    sessionPages: 0,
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
    ghToken: ''
  }
};

export class StorageManager {
  constructor() {
    this.state = this.loadState();
    this.db = null;
  }

  loadState() {
    try {
      const raw = localStorage.getItem(STATE_KEY);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULT_STATE),
        ...parsed,
        daily: { ...DEFAULT_STATE.daily, ...(parsed.daily || {}) },
        settings: { ...DEFAULT_STATE.settings, ...(parsed.settings || {}) }
      };
    } catch (e) {
      console.error('Ошибка чтения localStorage:', e);
      return structuredClone(DEFAULT_STATE);
    }
  }

  saveState() {
    localStorage.setItem(STATE_KEY, JSON.stringify(this.state));
  }

  getBooks() {
    return this.state.books;
  }

  getBookById(id) {
    return this.state.books.find(b => b.id === id) || null;
  }

    addBook({
    title,
    author,
    cover,
    status,
    fileHash = null,
    fileName = null,
    activeFormat = 'yandex',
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
      calibrations: {
        yandex: { startPage: 1, endPage: activeFormat === 'yandex' && endVal ? endVal : 300 },
        xteink: { startPage: 1, endPage: activeFormat === 'xteink' && endVal ? endVal : 450 },
        paper: { startPage: 1, endPage: activeFormat === 'paper' && endVal ? endVal : 320 }
      },
            startedFromPage: Number(progressPercent) > 0 ? true : false,
      startedAt: Number(progressPercent) > 0 ? Date.now() : null,
      finishedAt: status === 'finished' ? Date.now() : null,
      readingLog: [],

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
    this.deleteBookContent(id).catch(console.error);
  }

  addQuote(bookId, text, page) {
    const book = this.getBookById(bookId);
    if (!book) return;
    const quotes = Array.isArray(book.quotes) ? [...book.quotes] : [];
    const startHour = this.state.settings.dayStartHour ?? 8;
    quotes.unshift({
      id: crypto.randomUUID(),
      text: text.trim(),
      page: page || 0,
      date: getReadingDayKey(new Date(), startHour)
    });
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
      log[0] = {
        ...log[0],
        pages: Math.round((log[0].pages + rounded) * 10) / 10,
        format: formatLabel
      };
    } else {
      log.unshift({ date: today, pages: rounded, format: formatLabel });
    }

    this.updateBook(bookId, {
      startedAt: book.startedAt || Date.now(),
      readingLog: log
    });
  }
    checkAndRolloverDay() {
    const startHour = this.state.settings.dayStartHour ?? 8;
    const todayKey = getReadingDayKey(new Date(), startHour);
    const activeDate = this.state.daily.currentSessionDate;

    if (activeDate && activeDate !== todayKey) {
      const prevPages = Math.round(this.state.daily.sessionPages);
      if (prevPages > 0) {
        const yesterdayKey = getReadingDayKey(new Date(Date.now() - 86400000), startHour);
        const last = this.state.daily.lastCompletedDate;

        if (last === yesterdayKey || activeDate === yesterdayKey) {
          this.state.daily.streak = (last === yesterdayKey) ? this.state.daily.streak + 1 : 1;
        } else {
          this.state.daily.streak = 1;
        }

        this.state.daily.lastCompletedDate = activeDate;
        this.state.daily.history.unshift({
          date: activeDate,
          pages: prevPages,
          goal: this.state.daily.goal
        });
      }
      this.state.daily.sessionPages = 0;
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

  addSessionPages(deltaPages) {
    if (deltaPages <= 0) return;
    this.checkAndRolloverDay();
    const startHour = this.state.settings.dayStartHour ?? 8;
    this.state.daily.currentSessionDate = getReadingDayKey(new Date(), startHour);
    this.state.daily.sessionPages = Math.round((this.state.daily.sessionPages + deltaPages) * 10) / 10;
    this.saveState();
  }

  setDailyGoal(goal) {
    this.state.daily.goal = Number(goal) || 50;
    this.saveState();
  }

  resetSessionPages() {
    this.state.daily.sessionPages = 0;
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

  async initDB() {
    if (this.db) return this.db;
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains('bookContents')) {
          db.createObjectStore('bookContents', { keyPath: 'bookId' });
        }
        if (!db.objectStoreNames.contains('aiCache')) {
          db.createObjectStore('aiCache', { keyPath: 'bookId' });
        }
      };
      request.onsuccess = () => {
        this.db = request.result;
        resolve(this.db);
      };
      request.onerror = () => reject(request.error);
    });
  }

  async saveBookContent(bookId, data) {
    const db = await this.initDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('bookContents', 'readwrite');
      tx.objectStore('bookContents').put({ bookId, ...data });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getBookContent(bookId) {
    const db = await this.initDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('bookContents', 'readonly');
      const req = tx.objectStore('bookContents').get(bookId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async saveAiCache(bookId, data) {
    const db = await this.initDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('aiCache', 'readwrite');
      tx.objectStore('aiCache').put({ bookId, ...data });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAiCache(bookId) {
    const db = await this.initDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('aiCache', 'readonly');
      const req = tx.objectStore('aiCache').get(bookId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async deleteBookContent(bookId) {
    const db = await this.initDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['bookContents', 'aiCache'], 'readwrite');
      tx.objectStore('bookContents').delete(bookId);
      tx.objectStore('aiCache').delete(bookId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async getAllStoreItems(storeName) {
    const db = await this.initDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async exportFullBackup() {
    const aiCache = await this.getAllStoreItems('aiCache');
    const backupPayload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      state: this.state,
      aiCache
    };
    return JSON.stringify(backupPayload, null, 2);
  }

  async importFullBackup(jsonString) {
    const parsed = JSON.parse(jsonString);
    if (!parsed || !parsed.state || !Array.isArray(parsed.state.books)) {
      throw new Error('Некорректный формат файла резервной копии.');
    }
    this.state = {
      ...structuredClone(DEFAULT_STATE),
      ...parsed.state,
      daily: { ...DEFAULT_STATE.daily, ...(parsed.state.daily || {}) },
      settings: { ...DEFAULT_STATE.settings, ...(parsed.state.settings || {}) }
    };
    this.saveState();

    if (Array.isArray(parsed.aiCache) && parsed.aiCache.length > 0) {
      const db = await this.initDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction('aiCache', 'readwrite');
        const store = tx.objectStore('aiCache');
        parsed.aiCache.forEach(item => store.put(item));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }
  }
}
