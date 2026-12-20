import { AIDetective } from './ai-detective.js';

export class AchievementEngine {
  static evaluateAll(state) {
    const books = state.books || [];
    const history = state.daily?.history || [];
    const currentSession = Math.round(state.daily?.sessionPages || 0);
    const streak = state.daily?.streak || 0;

    // 1. Суммарные страницы за всё время (история + текущая сессия + стартовые страницы)
    const historyPages = history.reduce((sum, d) => sum + (Number(d.pages) || 0), 0);
    const totalPages = Math.round(historyPages + currentSession);

    // 2. Прочитанные книги и счётчик по авторам
    const finishedBooks = books.filter(b => b.status === 'finished');
    const finishedCount = finishedBooks.length;

    const authorCounts = {};
    finishedBooks.forEach(b => {
      const a = (b.author || '').trim().toLowerCase();
      if (a) authorCounts[a] = (authorCounts[a] || 0) + 1;
    });
    const maxSameAuthor = Math.max(0, ...Object.values(authorCounts));

    // 3. Цитаты и мультиформат
    const totalQuotes = books.reduce((sum, b) => sum + (b.quotes?.length || 0), 0);
    const hasMultiformat = books.some(b => {
      const used = new Set((b.readingLog || []).map(l => l.format).filter(Boolean));
      return used.size >= 2;
    });

    // 4. Дневные рекорды (100+, 150+, 200+, 250+) и количество дней 100+
    const allDays = [...history.map(d => Number(d.pages) || 0)];
    if (currentSession > 0) allDays.push(currentSession);
    const maxSingleDay = Math.max(0, ...allDays);

    const days100PlusCount = allDays.filter(p => p >= 100).length;

    // Максимум дней подряд по 100+ страниц
    const orderedDays = [
      ...(currentSession > 0 ? [currentSession] : []),
      ...history.map(d => Number(d.pages) || 0)
    ];
    let maxConsecutive100 = 0;
    let curConsec = 0;
    for (const p of orderedDays) {
      if (p >= 100) {
        curConsec++;
        if (curConsec > maxConsecutive100) maxConsecutive100 = curConsec;
      } else {
        curConsec = 0;
      }
    }

    const list = [];
    const add = (id, icon, title, desc, current, target) => {
      list.push({
        id,
        icon,
        title,
        desc,
        current: Math.min(current, target),
        target,
        unlocked: current >= target
      });
    };

    // --- Группа 1: Страницы ---
    add('pages_100', '📖', 'Первые шаги', 'Прочитать 100 страниц', totalPages, 100);
    add('pages_500', '📘', 'Уверенный темп', 'Прочитать 500 страниц', totalPages, 500);
    add('pages_666', '🕯️', 'Дьявольское чтиво', 'Прочитать 666 страниц', totalPages, 666);

    const maxThousand = Math.max(5000, Math.ceil((totalPages + 1) / 1000) * 1000);
    for (let t = 1000; t <= maxThousand; t += 1000) {
      add(`pages_${t}`, '📚', `${t.toLocaleString('ru-RU')} страниц`, `Суммарно прочитано ${t.toLocaleString('ru-RU')} стр.`, totalPages, t);
    }

    [2222, 3333, 4444, 5555, 6666, 7777, 8888, 9999].forEach(rep => {
      if (totalPages >= rep - 1200 || rep <= 3333) {
        add(`pages_${rep}`, '✨', `Магия цифр: ${rep}`, `Достичь отметки ${rep} прочитанных страниц`, totalPages, rep);
      }
    });

    // --- Группа 2: Книги и авторы ---
    add('books_1', '🏁', 'Первая точка', 'Дочитать 1 книгу до финала', finishedCount, 1);
    add('books_3', '🥉', 'Трилогия', 'Завершить 3 книги', finishedCount, 3);
    add('books_5', '🥈', 'Пятикнижие', 'Завершить 5 книг', finishedCount, 5);
    add('books_10', '🥇', 'Книжная полка', 'Завершить 10 книг', finishedCount, 10);
    add('books_25', '🏛️', 'Библиотекарь', 'Завершить 25 книг', finishedCount, 25);

    add('author_2', '🖋️', 'Знакомый почерк', 'Прочитать 2 книги одного автора', maxSameAuthor, 2);
    add('author_3', '📜', 'Постоянный читатель', 'Прочитать 3 книги одного автора', maxSameAuthor, 3);
    add('author_5', '👑', 'Поклонник творчества', 'Прочитать 5 книг одного автора', maxSameAuthor, 5);

    // --- Группа 3: Серии дней подряд ---
    [
      [3, 'Втянулся'],
      [7, 'Недельный ритм'],
      [14, 'Две недели без пауз'],
      [30, 'Железная привычка'],
      [60, 'Два месяца в потоке'],
      [90, 'Сезонный марафон'],
      [180, 'Полгода с книгой'],
      [365, 'Книжный год']
    ].forEach(([days, label]) => {
      add(`streak_${days}`, '🔥', label, `Читать ${days} дн. подряд без перерыва`, streak, days);
    });

    // --- Группа 4: Дневные рекорды и серийные 100+ ---
    add('day_100', '⚡', 'Сотня за день', 'Прочитать 100+ страниц за один день', maxSingleDay, 100);
    add('day_150', '🚀', 'Полторы сотни', 'Прочитать 150+ страниц за один день', maxSingleDay, 150);
    add('day_200', '☄️', 'Двести за присест', 'Прочитать 200+ страниц за один день', maxSingleDay, 200);
    add('day_250', '🌌', 'Сверхновая (250+)', 'Прочитать 250+ страниц за один день', maxSingleDay, 250);

    add('centurion_3', '🎯', 'Трижды сотник', '3 дня с результатом 100+ страниц', days100PlusCount, 3);
    add('centurion_10', '💎', 'Десять марафонов', '10 дней с результатом 100+ страниц', days100PlusCount, 10);
    add('centurion_25', '🏆', 'Мастер темпа', '25 дней с результатом 100+ страниц', days100PlusCount, 25);
    add('centurion_streak_2', '⚔️', 'Двойной удар', '2 дня подряд по 100+ страниц', maxConsecutive100, 2);
    add('centurion_streak_3', '🛡️', 'Тройной форсаж', '3 дня подряд по 100+ страниц', maxConsecutive100, 3);

    // --- Группа 5: Цитаты и форматы ---
    add('quotes_1', '💬', 'Первая закладка', 'Сохранить 1 цитату из книги', totalQuotes, 1);
    add('quotes_5', '🔖', 'Коллекционер', 'Сохранить 5 цитат', totalQuotes, 5);
    add('quotes_15', '🧠', 'Охотник за мыслями', 'Сохранить 15 цитат', totalQuotes, 15);
    add('quotes_50', '📖', 'Сборник афоризмов', 'Сохранить 50 цитат', totalQuotes, 50);
    add('multiformat', '🔄', 'Мультиформат', 'Читать одну книгу на 2+ платформах', hasMultiformat ? 1 : 0, 1);

    return list;
  }

  // Дешёвая генерация 5 тайных сюжетных ачивок по 5 коротким срезам книги (~0.15 руб.)
  static async generateSecretBookAchievements({ apiKey, bookTitle, fullText }) {
    if (!fullText || fullText.length < 1000) {
      throw new Error('Для генерации тайных ачивок нужен прикреплённый файл .fb2.');
    }

        const points = new Array(15, 35, 55, 78, 96);

    const samples = points.map(pct => {
      const idx = Math.floor(fullText.length * (pct / 100));
      const chunk = fullText.slice(Math.max(0, idx - 1200), Math.min(fullText.length, idx + 1200));
      return `--- ОТМЕТКА ${pct}% ---\n${chunk}`;
    }).join('\n\n');

    const prompt = `Придумай 5 атмосферных скрытых читательских достижений (ачивок) по сюжету книги "${bookTitle}" строго для указанных 5 процентных отметок (15%, 35%, 55%, 78%, 96%).
Название ачивки должно быть образным и интригующим (2-4 слова), а описание — коротко фиксировать поворот или сцену на этой отметке (1 предложение).

Верни СТРОГО валидный JSON-объект вида:
{
  "achievements": [
    { "percent": 15, "title": "Название", "desc": "Короткое описание события" }
  ]
}

ОПОРНЫЕ ФРАГМЕНТЫ КНИГИ:
${samples}`;

    const raw = await AIDetective.callProxyAPI(apiKey, prompt, true);
    const cleaned = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    const items = Array.isArray(parsed) ? parsed : (parsed.achievements || []);

    return items.slice(0, 5).map((item, i) => ({
      id: `secret_${i}_${Date.now()}`,
      percent: Number(item.percent) || points[i],
      title: item.title || `Тайна #${i + 1}`,
      desc: item.desc || 'Сюжетный рубеж пройден',
      unlocked: false
    }));
  }
}
