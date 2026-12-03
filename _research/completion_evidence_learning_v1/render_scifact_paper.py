"""Render the authored HSWM paper as a Korean PDF, preserving links and document metadata."""

from __future__ import annotations

import argparse
import hashlib
import html
import io
import os
import re
import subprocess
import tempfile
from pathlib import Path

from pypdf import PdfReader, PdfWriter
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

REPO = "https://github.com/gj3447/HSWM"


def inline(s: str, base: str) -> str:
    base = base.rstrip("/")
    s = html.escape(s)
    s = re.sub(r"\[([^]]+)]\((https?://[^)]+)\)", r'<a href="\2">\1</a>', s)
    s = re.sub(r"\[([^]]+)]\(([^)]+)\)", lambda m: f'<a href="{base}/{m.group(2)}">{m.group(1)}</a>', s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"(?<!\*)\*([^*]+)\*(?!\*)", r"<em>\1</em>", s)
    return re.sub(r"`([^`]+)`", r"<code>\1</code>", s)


def table(lines: list[str], base: str) -> str:
    rows = [
        [x.strip() for x in row.strip().strip("|").split("|")]
        for row in lines
        if not re.match(r"^\|\s*-", row)
    ]
    head = "".join(f"<th>{inline(x, base)}</th>" for x in rows[0])
    body = "".join("<tr>" + "".join(f"<td>{inline(x, base)}</td>" for x in row) + "</tr>" for row in rows[1:])
    return f"<table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table>"


def html_body(markdown: Path, figure: Path | None, base: str) -> tuple[str, str, str]:
    blocks, lines, i = [], markdown.read_text(encoding="utf-8").splitlines(), 0
    if not lines or not lines[0].startswith("# "):
        raise ValueError("Markdown must start with one # title")
    title = lines[0][2:].strip()
    metadata, i = [], 1
    while i < len(lines) and len(metadata) < 3:
        if lines[i].strip():
            metadata.append(lines[i].strip())
        i += 1
    if (
        len(metadata) != 3
        or not metadata[0].startswith("**공동저자**")
        or not metadata[1].startswith("**연구 저장소**")
    ):
        raise ValueError("expected three metadata lines")
    author = re.sub(r"^\*\*공동저자\*\*\s*", "", metadata[0]).strip()
    blocks.extend(
        [
            f"<h1>{inline(title, base)}</h1>",
            '<div class="byline"><div class="authors">'
            + inline(metadata[0], base)
            + "</div>"
            + "<br/>".join(inline(row, base) for row in metadata[1:])
            + "</div>",
        ]
    )
    while i < len(lines):
        line = lines[i].strip()
        if not line:
            i += 1
            continue
        if line.startswith("## "):
            blocks.append(f"<h2>{inline(line[3:], base)}</h2>")
        elif line.startswith("### "):
            blocks.append(f"<h3>{inline(line[4:], base)}</h3>")
        elif line.startswith("!["):
            match = re.fullmatch(r"!\[([^]]*)]\(([^)]+)\)", line)
            if not match:
                raise ValueError("Invalid manuscript figure reference")
            image = (figure or markdown.parent / match[2]).resolve(strict=True)
            caption = html.escape(match[1])
            blocks.append(
                f'<figure><img src="{image.as_uri()}" alt="{caption}"/><figcaption>{caption}</figcaption></figure>'
            )
        elif line.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                rows.append(lines[i].strip())
                i += 1
            blocks.append(table(rows, base))
            continue
        elif re.match(r"^\d+\.\s+", line):
            items, start = [], re.match(r"^(\d+)\.\s+", line).group(1)
            while i < len(lines) and re.match(r"^\d+\.\s+", lines[i].strip()):
                items.append(re.sub(r"^\d+\.\s+", "", lines[i].strip()))
                i += 1
            blocks.append(
                f'<ol start="{start}">'
                + "".join(f"<li>{inline(item, base)}</li>" for item in items)
                + "</ol>"
            )
            continue
        else:
            cls = ' class="reference"' if re.match(r"^\[\d+\] ", line) else ""
            blocks.append(f"<p{cls}>{inline(line, base)}</p>")
        i += 1
    return "".join(blocks), title, author


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--input", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--figure", type=Path)
    p.add_argument("--repo-base", default=REPO + "/blob/main/_research/completion_evidence_learning_v1")
    a = p.parse_args()
    a.output = a.output.resolve()
    a.input = a.input.resolve()
    a.output.parent.mkdir(parents=True, exist_ok=True)
    body, title, author = html_body(
        a.input, a.figure if a.figure and a.figure.exists() else None, a.repo_base
    )
    english = a.input.name.endswith(".en.md")
    language = "en" if english else "ko"
    text_fonts = ("'DejaVu Sans'," if english else "") + "'Noto Sans CJK KR','Noto Sans KR',sans-serif"
    if english:
        body = body.replace("<strong>공동저자</strong>", "<strong>Authors</strong>")
        body = body.replace("<strong>연구 저장소</strong>", "<strong>Research repository</strong>")
    tmp = tempfile.TemporaryDirectory(dir=a.output.parent, prefix="paper-render-")
    with tmp as dirname:
        directory = Path(dirname)
        html_path = directory / "paper.html"
        base = directory / "paper-base.pdf"
        html_path.write_text(
            f"""<!doctype html><html lang="{language}"><meta charset="utf-8"><style>
    @page{{size:A4;margin:18mm 17mm 28mm}}body{{font-family:{text_fonts};color:#17212b;font-size:10pt;line-height:1.62}}h1{{font-size:21pt;word-break:keep-all;text-wrap:balance;line-height:1.3;margin:0 0 4mm}}h2,h3{{break-after:avoid}}h2{{color:#005b8f;border-left:3px solid #0072b2;padding-left:3mm;margin-top:8mm;font-size:14pt}}h3{{color:#1f4c6e;font-size:11.5pt;margin-top:6mm}}p{{text-align:justify;margin:0 0 3mm}}a{{color:#006daa;text-decoration:none}}.byline{{background:#eaf2f8;padding:3mm;border-radius:3mm;font-size:8.8pt;margin-bottom:6mm}}.byline .authors{{font-size:12pt;margin-bottom:1.2mm}}.byline .authors strong{{font-size:8.8pt;color:#52606d}}p.reference{{text-align:left}}figure{{break-inside:avoid;margin:4mm 0}}figure img{{width:100%;border:.4pt solid #d8dee6}}figcaption{{text-align:center;color:#52606d;font-size:8pt}}table{{width:100%;border-collapse:collapse;font-size:8.3pt;break-inside:avoid}}th{{background:#005b8f;color:white;text-align:left}}td,th{{border:.35pt solid #c8d2dc;padding:2mm;vertical-align:top}}td{{background:#f8fafc}}</style><body>{body}</body></html>""",
            encoding="utf-8",
        )
        subprocess.run(
            [
                "chromium",
                "--headless",
                "--no-sandbox",
                "--disable-gpu",
                "--disable-background-networking",
                "--no-pdf-header-footer",
                f"--user-data-dir={directory / 'profile'}",
                f"--print-to-pdf={base}",
                html_path.as_uri(),
            ],
            check=True,
        )
        reader, writer = PdfReader(str(base)), PdfWriter()
        writer.add_metadata(
            {
                "/Title": title,
                "/Author": author,
                "/Subject": "Scientific claim verification on SciFact",
                "/ManuscriptSHA256": hashlib.sha256(a.input.read_bytes()).hexdigest(),
            }
        )
        pdfmetrics.registerFont(TTFont("PaperFooter", "Vera.ttf"))
        for n, page in enumerate(reader.pages, 1):
            overlay = io.BytesIO()
            c = Canvas(overlay, initialFontName="PaperFooter", pagesize=(float(page.mediabox.width), float(page.mediabox.height)))
            c.setFont("PaperFooter", 7)
            c.drawRightString(float(page.mediabox.width) - 48, 28, f"{n} / {len(reader.pages)}")
            c.save()
            overlay.seek(0)
            page.merge_page(PdfReader(overlay).pages[0])
            writer.add_page(page)
        with (directory / "final.pdf").open("wb") as out:
            writer.write(out)
        os.replace(directory / "final.pdf", a.output)


if __name__ == "__main__":
    main()
