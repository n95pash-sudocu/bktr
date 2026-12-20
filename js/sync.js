export class XteinkSync {
  // Способ 1: Синхронизация по сети через сервер KOReader / CrossPoint Sync API
  static async fetchFromServer({ serverUrl, username, fileHash }) {
    if (!serverUrl || !username) {
      throw new Error('Укажите URL сервера и логин во вкладке «Настройки и Бэкап».');
    }
    if (!fileHash) {
      throw new Error('Сначала прикрепите файл .fb2 к этой книге, чтобы вычислить её MD5-хэш.');
    }

    const baseUrl = serverUrl.replace(/\/+$/, '');
    const endpoint = `${baseUrl}/syncs/progress/${encodeURIComponent(fileHash)}`;

    const res = await fetch(endpoint, {
      method: 'GET',
      headers: {
        'Accept': 'application/vnd.koreader.v1+json',
        'x-auth-user': username
      }
    });

    if (!res.ok) {
      throw new Error(`Сервер вернул ошибку ${res.status}. Проверьте адрес и логин.`);
    }

    const data = await res.json();
    if (typeof data.percentage !== 'number') {
      throw new Error('Прогресс для этой книги на сервере пока не найден.');
    }

    // KOReader хранит percentage от 0 до 1 (например, 0.425 -> 42.5%)
    const percent = data.percentage <= 1 ? data.percentage * 100 : data.percentage;
    return Math.min(100, Math.max(0, Math.round(percent * 10) / 10));
  }

  // Способ 2: Чтение файла прогресса напрямую из папки кэша ридера (по кабелю / SD-карте)
  static async readFromReaderFolder(fileName) {
    if (!window.showDirectoryPicker) {
      throw new Error('Ваш браузер не поддерживает прямой выбор папок (используйте Chrome/Edge на ПК).');
    }
    if (!fileName) {
      throw new Error('У книги не указано имя файла .fb2.');
    }

    const dirHandle = await window.showDirectoryPicker();
    const cleanBaseName = fileName.replace(/\.fb2$/i, '');
    let foundPercent = null;

    async function scanDir(handle, depth = 0) {
      if (depth > 3 || foundPercent !== null) return;
      for await (const entry of handle.values()) {
        if (entry.kind === 'directory') {
          if (entry.name.includes(cleanBaseName) || entry.name === '.crosspoint' || entry.name === 'cache') {
            await scanDir(entry, depth + 1);
          }
        } else if (entry.kind === 'file') {
          const low = entry.name.toLowerCase();
          if (low.includes('progress') || low.includes('metadata') || low.endsWith('.json') || low.endsWith('.lua')) {
            const file = await entry.getFile();
            const text = await file.text();
            if (text.includes(cleanBaseName) || handle.name.includes(cleanBaseName)) {
              const match = text.match(/["']?percent(?:age)?["']?\s*[:=]\s*([0-9.]+)/i);
              if (match) {
                const rawVal = parseFloat(match[1]);
                foundPercent = rawVal <= 1 ? rawVal * 100 : rawVal;
                return;
              }
            }
          }
        }
      }
    }

    await scanDir(dirHandle);
    if (foundPercent === null) {
      throw new Error('Файл прогресса для этой книги в выбранной папке не найден.');
    }
    return Math.min(100, Math.max(0, Math.round(foundPercent * 10) / 10));
  }
}
