import { formatShortDate } from './storage.js';
export const FORMAT_LABELS = {
  yandex: 'Яндекс Книги',
  xteink: 'Xteink (inkMOD)',
  paper: 'Бумажная книга'
};

export const STATUS_LABELS = {
  reading: 'Читаю',
  planned: 'В планах',
  finished: 'Прочитано'
};

export class UIRenderer {
  static renderLibraryGrid(books, calcFn, onOpenBook) {
    const grid = document.getElementById('books-grid');
    if (books.length === 0) {
      grid.innerHTML = '<p class="muted-text">Книг в этой категории пока нет.</p>';
      return;
    }

    grid.innerHTML = books.map(book => {
      const calib = book.calibrations[book.activeFormat];
      const info = calcFn(book.progressPercent, calib);
      const pct = Math.round(book.progressPercent * 10) / 10;
      const coverHtml = book.cover
        ? `<img src="${book.cover}" alt="" class="book-cover">`
        : '<div class="book-cover">📘</div>';

      return `
        <article class="book-card" data-book-id="${book.id}">
          ${coverHtml}
          <div class="book-meta">
            <div>
              <div class="book-title" title="${book.title}">${book.title}</div>
              <div class="book-author">${book.author}</div>
              <div class="book-badges">
                <span class="badge badge-${book.status}">${STATUS_LABELS[book.status]}</span>
                <span class="badge">${FORMAT_LABELS[book.activeFormat]}</span>
                 ${UIRenderer.getDurationBadgeHtml(book)}
              </div>
            </div>
            <div>
              <div class="progress-bar-bg" style="height:6px; margin-bottom:6px;">
                <div class="progress-bar-fill" style="width:${pct}%"></div>
              </div>
              <div class="muted-text" style="display:flex; justify-content:space-between; font-size:0.78rem;">
                <span>${pct}%</span>
                <span>${info.cleanRead} / ${info.total} стр.</span>
              </div>
            </div>
          </div>
        </article>
      `;
    }).join('');

    grid.querySelectorAll('.book-card').forEach(card => {
      card.addEventListener('click', () => onOpenBook(card.dataset.bookId));
    });
  }
    static calcReadingDays(book) {
    if (!book.startedAt) return null;
    const endTs = book.status === 'finished' && book.finishedAt ? book.finishedAt : Date.now();
    const days = Math.max(1, Math.ceil((endTs - book.startedAt) / 86400000));
    return days;
  }

  static getDurationBadgeHtml(book) {
    if (book.status !== 'finished' || !book.startedAt) return '';
    const days = UIRenderer.calcReadingDays(book);
    return `<span class="badge badge-finished">⏱ за ${days} дн.</span>`;
  }

  static renderBookLog(book) {
    const container = document.getElementById('book-reading-log');
    const durBadge = document.getElementById('detail-duration-badge');
    const days = UIRenderer.calcReadingDays(book);

    if (days && book.status === 'finished') {
      durBadge.textContent = book.startedFromPage
        ? `Прочитано за ${days} дн. (в трекере)`
        : `Прочитано за ${days} дн.`;
      durBadge.classList.remove('hidden');
    } else if (days && book.status === 'reading') {
      durBadge.textContent = `В процессе: ${days}-й дн.`;
      durBadge.classList.remove('hidden');
    } else {
      durBadge.classList.add('hidden');
    }

    const log = book.readingLog || [];
    if (log.length === 0) {
      container.innerHTML = '<p class="muted-text" style="font-size:0.8rem;">Записей по этой книге пока нет.</p>';
      return;
    }
    container.innerHTML = log.map(entry => `
      <div class="history-item" style="padding:6px 0;">
        <span>📅 ${formatShortDate(entry.date)} <span class="muted-text">(${entry.format || ''})</span></span>
        <strong>+${Math.round(entry.pages)} стр.</strong>
      </div>
    `).join('');
  }

  static renderQuotes(quotes) {
    const list = document.getElementById('quotes-list');
    if (!quotes || quotes.length === 0) {
      list.innerHTML = '<p class="muted-text" style="font-size:0.8rem;">Цитат пока нет.</p>';
      return;
    }
    list.innerHTML = quotes.map(q => `
      <div class="quote-item">
        <div>«${q.text}»</div>
        <div class="quote-meta">Стр. ${q.page} • ${q.date}</div>
      </div>
    `).join('');
  }

  static renderDossier(dossier) {
    const container = document.getElementById('ai-dossier-content');
    if (!dossier) {
      container.innerHTML = '<div class="placeholder-panel">Нажмите <strong>«✨ Обновить досье»</strong>, чтобы собрать персонажей, события и важные детали строго до вашей текущей страницы.</div>';
      return;
    }

    const charsHtml = (dossier.characters || []).map(c => `
      <div class="char-card">
        <div class="char-header">
          <div class="char-name">${c.name}</div>
          <span class="char-status">${c.status}</span>
        </div>
        <div class="char-role">${c.role}</div>
        <div class="char-details">${c.details}</div>
      </div>
    `).join('');

    const timelineHtml = (dossier.timeline || []).map(t => `
      <div class="timeline-item">
        <strong>${t.when}</strong> ${t.where ? `• <em>${t.where}</em>` : ''}<br>
        <span>${t.event}</span>
      </div>
    `).join('');

    const cluesHtml = (dossier.clues || []).map(cl => `
      <div class="quote-item">
        <strong>${cl.title}</strong>: ${cl.note}
      </div>
    `).join('');

    container.innerHTML = `
      <div class="calibration-box">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
          <h4>📖 Что было ранее</h4>
          <span class="badge">${dossier.genreMode || 'Анализ сюжета'}</span>
        </div>
        <p style="font-size:0.88rem; color:var(--text-secondary);">${dossier.recap || ''}</p>
      </div>
      ${charsHtml ? `<div class="dossier-section-title">🎭 Персонажи (${dossier.characters.length})</div><div class="char-grid">${charsHtml}</div>` : ''}
      ${timelineHtml ? `<div class="dossier-section-title">⏳ Хронология событий</div>${timelineHtml}` : ''}
      ${cluesHtml ? `<div class="dossier-section-title">🔍 Важные детали и улики</div><div class="quotes-list">${cluesHtml}</div>` : ''}
    `;
  }

  static renderSRS(book, onRateCard) {
    const sec = document.getElementById('srs-section');
    if (!book || !book.srsCards || book.srsCards.length === 0) {
      sec.classList.add('hidden');
      return;
    }

    sec.classList.remove('hidden');
    const now = Date.now();
    const due = book.srsCards.filter(c => c.nextReview <= now);
    document.getElementById('srs-due-badge').textContent = `${due.length} на сегодня`;

    const box = document.getElementById('srs-card-box');
    if (due.length === 0) {
      box.innerHTML = '<p class="muted-text" style="text-align:center;">Все карточки на сегодня повторены!</p>';
      return;
    }

    const card = due[0];
    box.innerHTML = `
      <div class="srs-flashcard">
        <div style="font-weight:700; margin-bottom:10px;">${card.q}</div>
        <button id="srs-show-btn" class="btn btn-secondary btn-sm">Показать ответ</button>
        <div id="srs-ans-wrap" class="hidden">
          <div style="color:var(--success); margin-top:10px; padding-top:10px; border-top:1px dashed var(--border);">${card.a}</div>
          <div class="srs-btns">
            <button class="btn btn-danger btn-sm" data-srs-days="1">Снова (1д)</button>
            <button class="btn btn-secondary btn-sm" data-srs-days="3">Хорошо (3д)</button>
            <button class="btn btn-primary btn-sm" data-srs-days="7">Легко (7д)</button>
          </div>
        </div>
      </div>
    `;

    document.getElementById('srs-show-btn').addEventListener('click', () => {
      document.getElementById('srs-show-btn').classList.add('hidden');
      document.getElementById('srs-ans-wrap').classList.remove('hidden');
    });

    box.querySelectorAll('[data-srs-days]').forEach(btn => {
      btn.addEventListener('click', () => onRateCard(card.id, Number(btn.dataset.srsDays) || 1));
    });
  }

    static renderStats(history, onDeleteItem, dailyState = null, allAchievements = [], achievementDates = {}, storageRef = null) {
    const container = document.getElementById('stats-history-list');
    const rows = [];

    if (dailyState && dailyState.sessionPages > 0) {
      const todayKey = dailyState.currentSessionDate || new Date().toISOString().split('T')[0];
      const fmt = dailyState.lastFormat || 'xteink';
      const pts = dailyState.sessionPoints ?? (storageRef ? storageRef.pagesToPoints(dailyState.sessionPages, fmt) : 0);
      const { completedLevels } = storageRef
        ? storageRef.evaluateGoalsFromPoints(pts, fmt)
        : { completedLevels: [false, false, false, false] };

      rows.push({
        date: todayKey,
        pages: Math.round(dailyState.sessionPages),
        completedLevels,
        isToday: true,
        histIndex: -1
      });
    }

    history.forEach((item, idx) => {
      let levels = item.completedLevels;
      if (!Array.isArray(levels)) {
        const ratio = (item.pages || 0) / Math.max(1, item.goal || 50);
        levels = [ratio >= 1, ratio >= 1.66, ratio >= 2.5, ratio >= 3.33];
      }
      rows.push({ ...item, completedLevels: levels, isToday: false, histIndex: idx });
    });

    if (!rows.length) {
      container.innerHTML = '<p class="muted-text">Пока нет читательских дней.</p>';
      return;
    }

    const circleNums = ['①', '②', '③', '④'];

    container.innerHTML = rows.map(item => {
      const shortDate = formatShortDate(item.date);
      const goalsHtml = item.completedLevels.map((done, i) => {
        const style = done
          ? 'color: var(--success); font-weight: 700;'
          : 'color: var(--text-muted); opacity: 0.45;';
        return `<span style="${style}" title="Цель ${i + 1}${done ? ' выполнена' : ''}">${circleNums[i]}</span>`;
      }).join(' ');

      const dayIcons = allAchievements
        .filter(a => achievementDates[a.id] === item.date)
        .map(a => `<span title="${a.title}" style="cursor:help;">${a.icon}</span>`)
        .join(' ');

      const delBtn = item.isToday
        ? '<span class="muted-text" style="font-size:0.75rem;">сегодня</span>'
        : `<button class="btn btn-danger btn-sm" data-del-hist="${item.histIndex}" style="padding:2px 8px;">✕</button>`;

      return `
        <div class="history-item">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <span>📅 <strong>${shortDate}</strong></span>
            <span style="letter-spacing:2px; font-size:0.95rem;">${goalsHtml}</span>
            ${dayIcons ? `<span style="font-size:0.9rem;">${dayIcons}</span>` : ''}
          </div>
          <div style="display:flex; align-items:center; gap:10px;">
            <span><strong>${item.pages}</strong> стр.</span>
            ${delBtn}
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('[data-del-hist]').forEach(btn => {
      btn.addEventListener('click', () => onDeleteItem(Number(btn.dataset.delHist)));
    });
 }
}
