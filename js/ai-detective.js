export class AIDetective {
  static getSafeEndPercent(progressPercent) {
    return Math.max(0.5, Number(progressPercent || 0) - 2);
  }

  static getSliceRange(fullText, fromPercent, toPercent, maxChars = 60000) {
    if (!fullText || fullText.length === 0) return '';
    const startIdx = Math.max(0, Math.floor(fullText.length * (Math.max(0, fromPercent) / 100)));
    const endIdx = Math.min(fullText.length, Math.floor(fullText.length * (Math.max(0.5, toPercent) / 100)));

    if (endIdx <= startIdx) {
      const fallbackEnd = Math.min(fullText.length, Math.max(3000, endIdx));
      return fullText.slice(Math.max(0, fallbackEnd - maxChars), fallbackEnd);
    }

    const slice = fullText.slice(startIdx, endIdx);
    return slice.length > maxChars ? slice.slice(-maxChars) : slice;
  }

  static async callProxyAPI(apiKey, promptText, expectJson = false) {
    if (!apiKey) {
      throw new Error('Укажите ключ ProxyAPI (sk-...) во вкладке «Настройки и Бэкап».');
    }

    const endpoint = ['https://api.proxyapi.ru', 'openai', 'v1', 'chat', 'completions'].join('/');

    const body = {
      model: 'gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: expectJson
            ? 'Ты внимательный литературный аналитик. Отвечай СТРОГО валидным JSON без markdown-оберток и лишнего текста.'
            : 'Ты внимательный помощник читателя. Отвечай строго по переданному тексту без спойлеров.'
        },
        {
          role: 'user',
          content: promptText
        }
      ],
      temperature: 0.3
    };

    if (expectJson) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify(body)
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) {
      const msg = data.error?.message || data.detail || JSON.stringify(data) || `HTTP ${res.status}`;
      throw new Error(`Ошибка ProxyAPI (${res.status}): ${msg}`);
    }

    const text = data.choices?.[0]?.message?.content || '';
    if (!text) throw new Error('Пустой ответ от нейросети.');
    return text;
  }

  static async generateDossier({
    apiKey,
    bookTitle,
    fullText,
    progressPercent,
    previousDossier = null,
    previousPercent = 0
  }) {
    if (!fullText) {
      throw new Error('К книге не прикреплен файл .fb2 с текстом.');
    }

    const safeToPct = this.getSafeEndPercent(progressPercent);
    const isIncremental = Boolean(previousDossier && previousPercent > 0 && safeToPct > previousPercent + 0.5);

    const fromPct = isIncremental ? Math.max(0, previousPercent - 0.5) : 0;
    const newTextSlice = this.getSliceRange(fullText, fromPct, safeToPct, 60000);

    const schemaDescription = `{
  "genreMode": "Детектив / Триллер или Художественная проза",
  "recap": "Связный пересказ всех ключевых событий от начала книги до текущей точки чтения (5-7 предложений)",
  "characters": [
    {
      "name": "Имя персонажа",
      "role": "Кем является, профессия или связь с героями",
      "status": "Актуальный статус (Жив / Убит / Подозреваемый / Союзник / Антагонист и т.д.)",
      "details": "Накопленные факты, мотивы, алиби, поступки и тайны строго по прочитанному тексту"
    }
  ],
  "timeline": [
    {
      "when": "Когда / Глава / Момент",
      "where": "Место действия",
      "event": "Что произошло"
    }
  ],
  "clues": [
    {
      "title": "Название улики, предмета, термина или зацепки",
      "note": "Почему это важно по тексту"
    }
  ]
}`;

    let prompt = '';
    if (isIncremental) {
      prompt = `Ты обновляешь читательское досье по книге "${bookTitle}" методом инкрементального накопления.
У тебя есть:
1) ПРЕДЫДУЩЕЕ ДОСЬЕ, собранное до ${Math.round(previousPercent)}% книги.
2) НОВЫЙ ПРОЧИТАННЫЙ ФРАГМЕНТ текста с ${Math.round(fromPct)}% до ${Math.round(safeToPct)}%.

ЗАДАЧА:
Объедини старое досье и события из нового фрагмента в единый актуальный JSON:
- Сохрани всех важных персонажей, события и улики из предыдущего досье (не удаляй их, если они не оказались ложными).
- Обнови статусы и детали персонажей, если в новом фрагменте с ними что-то случилось (например, был «Подозреваемый» -> стал «Убит» или «Алиби подтверждено»).
- Добавь новых персонажей, новые события в хронологию и новые улики/артефакты из нового фрагмента.
- Дополни общий пересказ ("recap"), чтобы он охватывал сюжет от начала до текущей точки.
- СТРОГИЙ ЗАПРЕТ: не используй внешние знания о продолжении книги и финале! Никаких спойлеров!

Верни СТРОГО валидный JSON по схеме:
${schemaDescription}

ПРЕДЫДУЩЕЕ ДОСЬЕ (JSON):
${JSON.stringify(previousDossier)}

НОВЫЙ ПРОЧИТАННЫЙ ФРАГМЕНТ ТЕКСТА:
${newTextSlice}`;
    } else {
      prompt = `Ниже дан фрагмент книги "${bookTitle}" от начала до текущей точки чтения (${Math.round(safeToPct)}%).

КРИТИЧЕСКИЕ ПРАВИЛА:
1. ЗАПРЕЩЕНО использовать внешние знания об этой книге, её продолжении или финале. Опирайся ИСКЛЮЧИТЕЛЬНО на переданный ниже текст. Никаких спойлеров!
2. Адаптируйся под жанр текста:
   - Если это детектив/триллер: фиксируй статусы (жив, убит/умер, пропал, подозреваемый, свидетель), обстоятельства смерти, мотивы, алиби и улики.
   - Если это фэнтези, фантастика, роман или драма: фиксируй роли персонажей, их цели, взаимоотношения, важные события, артефакты, термины и локации.

Верни ответ СТРОГО в виде JSON-объекта:
${schemaDescription}

ПРОЧИТАННЫЙ ТЕКСТ:
${newTextSlice}`;
    }

    const raw = await this.callProxyAPI(apiKey, prompt, true);
    const cleaned = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
    return {
      dossier: JSON.parse(cleaned),
      coveredUpToPercent: safeToPct,
      wasIncremental: isIncremental
    };
  }

  static async askQuestion({ apiKey, bookTitle, fullText, progressPercent, question }) {
    const safeToPct = this.getSafeEndPercent(progressPercent);
    const slice = this.getSliceRange(fullText, Math.max(0, safeToPct - 35), safeToPct, 55000);
    if (!slice) {
      throw new Error('К книге не прикреплен файл .fb2 с текстом.');
    }

    const prompt = `Ответь на вопрос пользователя по книге "${bookTitle}", опираясь ТОЛЬКО на приведённый ниже прочитанный фрагмент текста.
СТРОГИЙ ЗАПРЕТ: не используй знания о том, что будет дальше в книге, не спойлери финал и будущие повороты. Если в переданном отрывке ответа нет, честно скажи: «В прочитанном фрагменте об этом пока не упоминалось». Указывай контекст или сцену, где это встречалось.

ВОПРОС ЧИТАТЕЛЯ: ${question}

ПРОЧИТАННЫЙ ФРАГМЕНТ:
${slice}`;

    return await this.callProxyAPI(apiKey, prompt, false);
  }

  static async generateFlashcards({ apiKey, bookTitle, fullText, progressPercent }) {
    const safeToPct = this.getSafeEndPercent(progressPercent);
    const slice = this.getSliceRange(fullText, Math.max(0, safeToPct - 25), safeToPct, 35000);
    if (!slice) {
      throw new Error('К книге не прикреплен файл .fb2 с текстом.');
    }

    const prompt = `Составь 4 коротких проверочных вопроса по персонажам, событиям и деталям из прочитанного отрывка книги "${bookTitle}", чтобы читатель освежил память. Не используй ничего за пределами текста.
Верни СТРОГО JSON-объект вида:
{"cards": [{"q": "вопрос", "a": "короткий ответ"}]}

ТЕКСТ:
${slice}`;

    const raw = await this.callProxyAPI(apiKey, prompt, true);
    const cleaned = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(cleaned);
    return Array.isArray(parsed) ? parsed : (parsed.cards || []);
  }
}
