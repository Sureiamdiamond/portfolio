// Turns a book into a PDF file in the browser. Each page is drawn on a canvas, because the
// browser already joins Persian letters and orders right-to-left text correctly.
(() => {
  const PAGE = { w: 420, h: 595, margin: 48, bottom: 56 }; // A5, in points
  const SCALE = 3;
  const TEXT = "Vazirmatn, Tahoma, sans-serif";
  const DISPLAY = "Lalezar, Vazirmatn, Tahoma, sans-serif";
  const isRtl = (s) => /[\u0590-\u08FF]/.test(s) || !/[A-Za-z]/.test(s);
  const faNum = (n) => Number(n).toLocaleString("fa-IR", { useGrouping: false });

  // "a **b c** d" -> words that know whether they are bold
  function toWords(text) {
    const words = [];
    text.split(/(\*\*[^*]+\*\*)/).forEach((part) => {
      const bold = /^\*\*[^*]+\*\*$/.test(part);
      const clean = bold ? part.slice(2, -2) : part.replace(/(^|[\s«(])\*([^*\s][^*]*)\*/g, "$1$2");
      clean.split(/\s+/).filter(Boolean).forEach((w) => words.push({ w, bold }));
    });
    return words;
  }

  async function renderPages(book, onPage) {
    const canvas = document.createElement("canvas");
    canvas.width = PAGE.w * SCALE;
    canvas.height = PAGE.h * SCALE;
    const ctx = canvas.getContext("2d");
    const width = PAGE.w - PAGE.margin * 2;
    let y = 0;
    let pageNo = 0;

    const font = (size, bold, family = TEXT) => { ctx.font = `${bold ? 700 : 400} ${size}px ${family}`; };
    const startPage = () => {
      ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, PAGE.w, PAGE.h);
      ctx.textBaseline = "alphabetic";
      y = PAGE.margin;
      pageNo += 1;
    };
    const endPage = async () => {
      if (pageNo > 1) {
        font(9.5, false);
        ctx.fillStyle = "#4d5b7c";
        ctx.direction = "rtl";
        ctx.textAlign = "center";
        ctx.fillText(faNum(pageNo - 1), PAGE.w / 2, PAGE.h - 28);
      }
      const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.88));
      if (!blob) throw new Error("PAGE_RENDER_FAILED");
      await onPage(new Uint8Array(await blob.arrayBuffer()));
    };
    const need = async (h) => {
      if (y + h > PAGE.h - PAGE.bottom) { await endPage(); startPage(); }
    };

    async function paragraph(text, { size = 12, lead = 2, bold = false, family = TEXT, color = "#101d42", center = false, inset = 0, after = 7 } = {}) {
      const rtl = isRtl(text);
      const max = width - inset * 2;
      const measure = (s, b) => { font(size, bold || b, family); return ctx.measureText(s).width; };
      const words = [];
      toWords(text).forEach((item) => { // break words that are wider than the page
        let rest = item.w;
        while (measure(rest, item.bold) > max && rest.length > 1) {
          let cut = rest.length - 1;
          while (cut > 1 && measure(rest.slice(0, cut), item.bold) > max) cut -= 1;
          words.push({ w: rest.slice(0, cut), bold: item.bold });
          rest = rest.slice(cut);
        }
        words.push({ w: rest, bold: item.bold });
      });
      const lines = [];
      let line = [];
      let used = 0;
      words.forEach((item) => {
        const w = measure(`${item.w} `, item.bold);
        if (line.length && used + w > max) { lines.push(line); line = []; used = 0; }
        line.push(item);
        used += w;
      });
      if (line.length) lines.push(line);

      for (const ln of lines) {
        await need(size * lead);
        const runs = [];
        ln.forEach((it) => {
          const last = runs[runs.length - 1];
          if (last && last.bold === it.bold) last.s += ` ${it.w}`;
          else runs.push({ s: it.w, bold: it.bold });
        });
        const gap = measure(" ", false);
        const total = runs.reduce((sum, r) => sum + measure(r.s, r.bold), 0) + gap * (runs.length - 1);
        const start = PAGE.margin + inset + (center ? (max - total) / 2 : 0);
        let x = rtl ? PAGE.w - start : start;
        ctx.direction = rtl ? "rtl" : "ltr";
        ctx.textAlign = rtl ? "right" : "left";
        ctx.fillStyle = color;
        runs.forEach((r) => {
          const w = measure(r.s, r.bold) + gap;
          ctx.fillText(r.s, x, y + size * lead * 0.68);
          x += rtl ? -w : w;
        });
        y += size * lead;
      }
      y += after;
    }

    // Cover
    startPage();
    ctx.fillStyle = "#1a3687";
    ctx.fillRect(0, 0, PAGE.w, PAGE.h);
    y = 170;
    await paragraph(book.title, { size: 32, lead: 1.4, family: DISPLAY, color: "#ffffff", center: true, after: 18 });
    if (book.author) await paragraph(book.author, { size: 15, color: "#ffffff", center: true, after: 26 });
    if (book.topic && book.topic !== book.title) await paragraph(`موضوع: ${book.topic}`, { size: 11, color: "#cdd8f7", center: true, after: 2 });
    await paragraph(`${faNum(book.words)} کلمه`, { size: 11, color: "#cdd8f7", center: true });
    y = PAGE.h - 74;
    await paragraph("هم‌نوشت", { size: 14, lead: 1, family: DISPLAY, color: "#f5a623", center: true, after: 0 });
    await endPage();

    for (const ch of book.chapters) {
      startPage();
      y += 26;
      await paragraph(ch.title || "بدون عنوان", { size: 22, lead: 1.5, family: DISPLAY, color: "#cf3e0e", after: 16 });
      for (const raw of (ch.content || "").split("\n")) {
        const text = raw.trim();
        if (!text) continue;
        const heading = text.match(/^(#{1,6})\s+(.*)/);
        if (heading) {
          await need(70); // keep a heading with the text under it
          y += 8;
          await paragraph(heading[2], { size: 15, lead: 1.7, bold: true, after: 5 });
        } else if (/^(\*\s*){3,}$|^-{3,}$/.test(text)) {
          y += 4;
          await paragraph("٭ ٭ ٭", { center: true, color: "#4d5b7c", after: 10 });
        } else if (text.startsWith(">")) {
          await paragraph(text.replace(/^>\s*/, ""), { inset: 18, color: "#4d5b7c" });
        } else {
          await paragraph(text);
        }
      }
      await endPage();
    }
  }

  function buildPdf(images, title) {
    const enc = new TextEncoder();
    const parts = [];
    const offsets = [];
    let size = 0;
    const push = (data) => { const b = typeof data === "string" ? enc.encode(data) : data; parts.push(b); size += b.length; };
    const obj = (n, ...body) => { offsets[n] = size; push(`${n} 0 obj\n`); body.forEach(push); push("\nendobj\n"); };
    const hex = [...`\uFEFF${title}`].join("").split("").map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join("");
    const pageId = (i) => 4 + i * 3;

    push("%PDF-1.4\n");
    obj(1, "<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /Direction /R2L /DisplayDocTitle true >> >>");
    obj(2, `<< /Type /Pages /Count ${images.length} /Kids [${images.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] >>`);
    obj(3, `<< /Title <${hex}> /Creator (Hamnevesht) >>`);
    images.forEach((img, i) => {
      const id = pageId(i);
      const draw = `q ${PAGE.w} 0 0 ${PAGE.h} 0 0 cm /P Do Q`;
      obj(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /XObject << /P ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`);
      obj(id + 1, `<< /Type /XObject /Subtype /Image /Width ${PAGE.w * SCALE} /Height ${PAGE.h * SCALE} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.length} >>\nstream\n`, img, "\nendstream");
      obj(id + 2, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    });
    const xref = size;
    const count = offsets.length;
    push(`xref\n0 ${count}\n0000000000 65535 f \n`);
    for (let n = 1; n < count; n++) push(`${String(offsets[n]).padStart(10, "0")} 00000 n \n`);
    push(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF`);
    return new Blob(parts, { type: "application/pdf" });
  }

  // book: { title, author, topic, words, chapters: [{ title, content }] }
  window.createBookPdf = async (book) => {
    const sample = "نوشته ABC ۱۲۳";
    await Promise.all([`400 12px Vazirmatn`, `700 12px Vazirmatn`, `400 12px Lalezar`]
      .map((f) => document.fonts.load(f, sample).catch(() => {})));
    const images = [];
    await renderPages(book, (img) => { images.push(img); });
    return buildPdf(images, book.title);
  };
})();
