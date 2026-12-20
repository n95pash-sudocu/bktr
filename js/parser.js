export class BookParser {
  static async parseFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (ext !== 'fb2') {
      throw new Error('Поддерживаются только файлы .fb2');
    }

    const arrayBuffer = await file.arrayBuffer();
    const md5 = await this.computeHash(arrayBuffer);
    const parsed = this.parseFB2(arrayBuffer);

    return { ...parsed, md5, fileName: file.name, format: 'fb2' };
  }

  static async computeHash(arrayBuffer) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', arrayBuffer);
    return Array.from(new Uint8Array(hashBuffer))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 32);
  }

  static decodeBuffer(arrayBuffer) {
    const headBytes = new Uint8Array(arrayBuffer.slice(0, 512));
    const headStr = new TextDecoder('ascii', { fatal: false }).decode(headBytes);
    const match = headStr.match(/encoding=["']([^"']+)["']/i);
    const encoding = match ? match[1].toLowerCase() : 'utf-8';
    try {
      return new TextDecoder(encoding).decode(arrayBuffer);
    } catch {
      return new TextDecoder('utf-8').decode(arrayBuffer);
    }
  }

  static parseFB2(arrayBuffer) {
    const xmlText = this.decodeBuffer(arrayBuffer);
    const parser = new DOMParser();
    const xml = parser.parseFromString(xmlText, 'text/xml');

    const title = xml.querySelector('title-info book-title')?.textContent?.trim() || '';
    const firstName = xml.querySelector('title-info author first-name')?.textContent?.trim() || '';
    const lastName = xml.querySelector('title-info author last-name')?.textContent?.trim() || '';
    const author = `${firstName} ${lastName}`.trim();

    let cover = '';
    const coverImg = xml.querySelector('coverpage image');
    if (coverImg) {
      const href = coverImg.getAttribute('l:href') || coverImg.getAttribute('xlink:href') || '';
      const binId = href.replace(/^#/, '');
      const binary = xml.getElementById(binId);
      if (binary) {
        const mime = binary.getAttribute('content-type') || 'image/jpeg';
        cover = `data:${mime};base64,${binary.textContent.replace(/\s+/g, '')}`;
      }
    }

    const bodyEl = xml.querySelector('body');
    const chapters = [];
    let fullText = '';

    if (bodyEl) {
      const sections = Array.from(bodyEl.querySelectorAll(':scope > section'));
      if (sections.length > 0) {
        sections.forEach((sec, idx) => {
          const titleNode = sec.querySelector(':scope > title');
          const chTitle = titleNode
            ? titleNode.textContent.replace(/\s+/g, ' ').trim()
            : `Глава ${idx + 1}`;

          const clone = sec.cloneNode(true);
          clone.querySelectorAll('title').forEach(t => t.remove());
          const chText = clone.textContent.replace(/\s+/g, ' ').trim();

          if (chText.length > 0) {
            chapters.push({
              index: idx,
              title: chTitle,
              startChar: fullText.length,
              text: chText
            });
            fullText += (fullText ? '\n\n' : '') + `${chTitle}\n${chText}`;
          }
        });
      }

      if (chapters.length === 0) {
        fullText = bodyEl.textContent.replace(/\s+/g, ' ').trim();
        chapters.push({ index: 0, title: 'Основной текст', startChar: 0, text: fullText });
      }
    }

    return { title, author, cover, chapters, fullText };
  }
}
