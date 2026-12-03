#!/usr/bin/env python3
"""Create a deterministic local preprint pack. It never submits or attests."""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import zipfile
from pathlib import Path

from pypdf import PdfReader

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT_DEFAULT = ROOT / ".hswm-local/scifact-archive-20261203/pack-v1.1"
EN_MD = HERE / "hswm-scifact-paper.en.md"
KO_MD = HERE / "hswm-scifact-paper.md"
EN_SVG = HERE / "scifact-review-figure-20261203.en.svg"
KO_SVG = HERE / "scifact-review-figure-20261203.svg"
BIB = HERE / "hswm-scifact-paper.bib"


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def copy_file(destination: Path, source: Path, archive_name: str) -> dict[str, object]:
    target = destination / archive_name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(source.read_bytes())
    return {"path": archive_name, "sha256": digest(target), "bytes": target.stat().st_size}


def markdown_metadata(path: Path) -> tuple[str, str, str]:
    text = path.read_text(encoding="utf-8")
    title = re.search(r"^#\s+(.+)$", text, re.M)
    authors = re.search(r"^\*\*공동저자\*\*\s*(.+?)\s*$", text, re.M)
    abstract = re.search(r"^##\s+Abstract\s*\n\n(.+?)(?=\n\n|$)", text, re.M | re.S)
    if not title or not authors or not abstract:
        raise ValueError(f"missing title, Korean byline, or English Abstract in {path.name}")
    return title.group(1).strip(), authors.group(1).strip(), abstract.group(1).strip()


def verify_pdf(pdf: Path, manuscript_sha: str, title: str, authors: str) -> None:
    metadata = PdfReader(str(pdf)).metadata
    if metadata.get("/ManuscriptSHA256") != manuscript_sha:
        raise ValueError("PDF /ManuscriptSHA256 must equal the English manuscript source")
    if metadata.get("/Title") != title or metadata.get("/Author") != authors:
        raise ValueError("PDF Title or Author metadata differs from English manuscript")


def add_zip(zip_path: Path, pack: Path, items: list[dict[str, object]]) -> None:
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as archive:
        for item in sorted(items, key=lambda row: str(row["path"])):
            info = zipfile.ZipInfo(str(item["path"]), date_time=(2026, 12, 3, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, (pack / str(item["path"])).read_bytes())


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--pdf", type=Path, required=True, help="English manuscript PDF")
    parser.add_argument("--out-dir", type=Path, default=OUT_DEFAULT)
    parser.add_argument("--korean-pdf", type=Path, help="Optional Korean reader PDF; never the upload file")
    args = parser.parse_args()

    english_pdf = args.pdf.resolve()
    pack = args.out_dir.resolve()
    title, authors, abstract = markdown_metadata(EN_MD)
    verify_pdf(english_pdf, digest(EN_MD), title, authors)
    for required in (EN_MD, KO_MD, EN_SVG, KO_SVG, BIB):
        if not required.exists():
            raise ValueError(f"missing required source: {required.name}")

    pack.mkdir(parents=True, exist_ok=True)
    items = [
        copy_file(pack, english_pdf, "upload/manuscript-en.pdf"),
        copy_file(pack, EN_MD, "source/hswm-scifact-paper.en.md"),
        copy_file(pack, KO_MD, "source/" + KO_MD.name),
        copy_file(pack, EN_SVG, "source/" + EN_SVG.name),
        copy_file(pack, KO_SVG, "source/" + KO_SVG.name),
        copy_file(pack, BIB, "source/" + BIB.name),
    ]
    receipt = next(iter(re.findall(r"\]\((receipts/[0-9a-f]{64}\.json)\)", EN_MD.read_text())), None)
    if not receipt:
        raise ValueError("missing aggregate receipt reference")
    items.append(copy_file(pack, HERE / receipt, "source/" + receipt))
    if len(abstract) > 1920 or not abstract.isascii():
        raise ValueError("English abstract must fit the arXiv ASCII metadata field")
    if args.korean_pdf:
        korean_title, korean_authors, _ = markdown_metadata(KO_MD)
        verify_pdf(args.korean_pdf, digest(KO_MD), korean_title, korean_authors)
        items.append(copy_file(pack, args.korean_pdf.resolve(), "optional/korean-reader.pdf"))

    (pack / "english-metadata.txt").write_text(
        f"TITLE\n{title}\n\nABSTRACT\n{abstract}\n\nDISPLAYED AUTHORS\n{authors}\n",
        encoding="utf-8",
    )
    (pack / "README-ko.txt").write_text(
        "HSWM v1.1 제출자 안내\n\n"
        "1. 영문판 PDF는 upload/manuscript-en.pdf입니다. 원고는 Markdown에서 만들었습니다. "
        "arXiv에서 PDF 제출을 선택하고 이 파일을 올리세요. source/는 저자 보관용 원본입니다. "
        "https://info.arxiv.org/help/submit_pdf.html\n"
        "공개 소스 트리 https://github.com/gj3447/HSWM/tree/scifact-preprint-v1.1/_research/completion_evidence_learning_v1\n"
        "2. https://arxiv.org/submit 에 책임저자 계정으로 로그인하고 cs.CL 분야의 제출 자격을 확인하세요. "
        "추천이 필요하면 제출 화면에서 절차를 시작할 수 있습니다. https://info.arxiv.org/help/endorsement.html\n"
        "3. english-metadata.txt에서 제목과 초록을 옮기고, 세 공동저자가 승인한 영문 이름 표기와 순서를 입력하세요. "
        "공동저자 동의와 배포 권한을 확인하고 라이선스를 선택한 뒤 미리보기를 검토하세요. "
        "https://info.arxiv.org/help/prep.html 및 https://info.arxiv.org/help/license/index.html\n"
        "4. 접수 후 사용자 화면의 접수번호와 공개 후 arXiv 식별자를 기록하세요. 동료심사를 원하면 "
        "ACL Rolling Review의 익명 원고, 양식, 저자 요건을 별도로 준비할 수 있습니다. "
        "https://aclrollingreview.org/authors\n",
        encoding="utf-8",
    )
    items += [
        copy_file(pack, pack / "english-metadata.txt", "english-metadata.txt"),
        copy_file(pack, pack / "README-ko.txt", "README-ko.txt"),
    ]
    manifest = {
        "format": "LOCAL_PDF_ONLY_PREPRINT_PACK",
        "upload_file": "upload/manuscript-en.pdf",
        "title": title,
        "displayed_authors_ko": authors,
        "repository": "https://github.com/gj3447/HSWM",
        "files": items,
    }
    (pack / "metadata.json").write_text(json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2) + "\n", encoding="utf-8")
    items.append(copy_file(pack, pack / "metadata.json", "metadata.json"))
    archive = pack / "hswm-scifact-preprint-pack-v1.1.zip"
    add_zip(archive, pack, items)
    print(json.dumps({"pack": str(pack), "zip_sha256": digest(archive), "upload": "upload/manuscript-en.pdf"}, ensure_ascii=False))


if __name__ == "__main__":
    main()
