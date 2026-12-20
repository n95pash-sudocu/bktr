export class BookParser {
  static async parseFile(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    if (ext !== 'fb2') {
      throw new Error('Поддерживаются только файлы .fb2');
    }

    const arrayBuffer = await file.arrayBuffer();
    const md5 = this.computeMD5(new Uint8Array(arrayBuffer));
    const parsed = this.parseFB2(arrayBuffer);

    return { ...parsed, md5, fileName: file.name, format: 'fb2' };
  }

  static computeMD5(bytes) {
    const r = [
      7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
      5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20, 5,  9, 14, 20,
      4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
      6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21
    ];
    const k = new Uint32Array(64);
    for (let i = 0; i < 64; i++) {
      k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
    }

    const origLen = bytes.length;
    const bitLen = origLen * 8;
    const padLen = (((origLen + 8) >> 6) + 1) * 64;
    const buf = new Uint8Array(padLen);
    buf.set(bytes);
    buf[origLen] = 0x80;

    const view = new DataView(buf.buffer);
    view.setUint32(padLen - 8, bitLen >>> 0, true);
    view.setUint32(padLen - 4, Math.floor(bitLen / 4294967296) >>> 0, true);

    let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;

    for (let offset = 0; offset < padLen; offset += 64) {
      let a = a0, b = b0, c = c0, d = d0;
      for (let i = 0; i < 64; i++) {
        let f, g;
        if (i < 16) { f = (b & c) | (~b & d); g = i; }
        else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
        else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
        else { f = c ^ (b | ~d); g = (7 * i) % 16; }

        const m = view.getUint32(offset + g * 4, true);
        const temp = d;
        d = c;
        c = b;
        const sum = (a + f + k[i] + m) >>> 0;
        b = (b + ((sum << r[i]) | (sum >>> (32 - r[i])))) >>> 0;
        a = temp;
      }
      a0 = (a0 + a) >>> 0;
      b0 = (b0 + b) >>> 0;
      c0 = (c0 + c) >>> 0;
      d0 = (d0 + d) >>> 0;
    }

    const out = new Uint8Array(16);
    const outView = new DataView(out.buffer);
    outView.setUint32(0, a0, true);
    outView.setUint32(4, b0, true);
    outView.setUint32(8, c0, true);
    outView.setUint32(12, d0, true);
    return Array.from(out).map(b => b.toString(16).padStart(2, '0')).join('');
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

    const bodies = Array.from(xml.querySelectorAll('body'));
    const bodyEl = bodies.find(b => !b.getAttribute('name')) || bodies[0];
    const notesBodies = bodies.filter(b => b !== bodyEl);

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

    const notesLength = notesBodies.reduce(
      (sum, nb) => sum + nb.textContent.replace(/\s+/g, ' ').trim().length,
      0
    );
    const totalLength = fullText.length + notesLength;
    const mainTextRatio = totalLength > 0 ? fullText.length / totalLength : 1;

    return { title, author, cover, chapters, fullText, mainTextRatio };
  }
}

