export class CloudBackup {
    static getEndpoint({ owner, repo }) {
    if (!owner || !repo) {
      throw new Error('Укажите ваш логин GitHub и имя закрытого репозитория в настройках.');
    }
    const protocol = 'https://';
    const domain = 'api.' + 'github.' + 'com';
    return protocol + domain + '/repos/' + owner.trim() + '/' + repo.trim() + '/contents/booktracker-backup.json';
  }


  static toBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin);
  }

  static fromBase64(b64) {
    const clean = b64.replace(/\s+/g, '');
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  static async uploadBackup({ token, owner, repo }, jsonString) {
    if (!token) {
      throw new Error('Укажите GitHub Token в настройках.');
    }
    const url = this.getEndpoint({ owner, repo });
    const headers = {
      'Accept': 'application/vnd.github+json',
      'Authorization': `Bearer ${token.trim()}`,
      'Content-Type': 'application/json'
    };

    // Проверяем, существует ли уже файл, чтобы получить его sha для перезаписи
    let sha = null;
    const checkRes = await fetch(url, { method: 'GET', headers });
    if (checkRes.ok) {
      const existing = await checkRes.json();
      sha = existing.sha || null;
    } else if (checkRes.status !== 404) {
      throw new Error(`Ошибка доступа к репозиторию (${checkRes.status}). Проверьте токен.`);
    }

    const payload = {
      message: `Auto-backup ${new Date().toISOString()}`,
      content: this.toBase64(jsonString)
    };
    if (sha) payload.sha = sha;

    const putRes = await fetch(url, {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload)
    });

    if (!putRes.ok) {
      const errData = await putRes.json().catch(() => ({}));
      throw new Error(errData.message || `Ошибка сохранения (${putRes.status})`);
    }
    return true;
  }

  static async downloadBackup({ token, owner, repo }) {
    if (!token) {
      throw new Error('Укажите GitHub Token в настройках.');
    }
    const url = this.getEndpoint({ owner, repo });
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${token.trim()}`
      }
    });

    if (res.status === 404) {
      throw new Error('В закрытом репозитории пока нет файла бэкапа.');
    }
    if (!res.ok) {
      throw new Error(`Ошибка загрузки из GitHub (${res.status}).`);
    }

    const data = await res.json();
    if (!data.content) {
      throw new Error('Файл бэкапа пуст.');
    }
    return this.fromBase64(data.content);
  }
}
