/**
 * Minimal single-purpose PDF writer (A4, built-in Helvetica fonts, ASCII text only).
 * Enough for simple tables, without adding a dependency.
 */

export const PAGE = { width: 595.28, height: 841.89 };

type Font = "F1" | "F2"; // F1 = Helvetica, F2 = Helvetica-Bold

const esc = (s: string) =>
	s
		.replace(/[–—]/g, "-")
		.replace(/[^\x20-\x7e]/g, "?")
		.replace(/\\/g, "\\\\")
		.replace(/\(/g, "\\(")
		.replace(/\)/g, "\\)");

/** Rough Helvetica text width, used only for wrapping. */
export const textWidth = (s: string, size: number, bold = false) => s.length * size * (bold ? 0.58 : 0.54);

export function wrap(text: string, maxWidth: number, size: number, bold = false) {
	const lines: string[] = [];
	let line = "";
	for (const word of text.split(/\s+/)) {
		const next = line ? `${line} ${word}` : word;
		if (line && textWidth(next, size, bold) > maxWidth) {
			lines.push(line);
			line = word;
		} else line = next;
	}
	if (line) lines.push(line);
	return lines;
}

export class PdfPage {
	private ops: string[] = [];

	/** y is measured from the top of the page. */
	text(x: number, y: number, s: string, size = 11, font: Font = "F1", color: [number, number, number] = [0, 0, 0]) {
		this.ops.push(
			`BT /${font} ${size} Tf ${color.join(" ")} rg 1 0 0 1 ${x.toFixed(2)} ${(PAGE.height - y).toFixed(2)} Tm (${esc(s)}) Tj ET`,
		);
	}

	rect(x: number, y: number, w: number, h: number, fill: [number, number, number]) {
		this.ops.push(`${fill.join(" ")} rg ${x.toFixed(2)} ${(PAGE.height - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
	}

	line(x1: number, y1: number, x2: number, y2: number, color: [number, number, number] = [0.8, 0.8, 0.8]) {
		this.ops.push(
			`${color.join(" ")} RG 0.6 w ${x1.toFixed(2)} ${(PAGE.height - y1).toFixed(2)} m ${x2.toFixed(2)} ${(PAGE.height - y2).toFixed(2)} l S`,
		);
	}

	get content() {
		return this.ops.join("\n");
	}
}

export function buildPdf(pages: PdfPage[]): Uint8Array {
	const objects: string[] = [];
	const add = (body: string) => objects.push(body) && objects.length;

	const fontRegular = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
	const fontBold = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");

	// Reserve the page tree id (object 3), then add content + page objects.
	const pagesId = 3;
	objects.push(""); // placeholder for object 3
	const kids: number[] = [];
	for (const page of pages) {
		const content = page.content;
		const contentId = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
		const pageId = add(
			`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${contentId} 0 R >>`,
		);
		kids.push(pageId);
	}
	objects[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
	const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

	let out = "%PDF-1.4\n";
	const offsets: number[] = [];
	objects.forEach((body, i) => {
		offsets.push(out.length);
		out += `${i + 1} 0 obj\n${body}\nendobj\n`;
	});
	const xref = out.length;
	out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
	out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF`;

	// Content is ASCII (see esc), so string length equals byte length.
	const bytes = new Uint8Array(out.length);
	for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
	return bytes;
}
