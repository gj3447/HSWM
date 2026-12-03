#!/usr/bin/env python3
"""Bind the captured abstract-algebra sources: source lock, verification and the README catalogue.

  capture   rehash the archive, extract paper text, write source-lock.v1.json
  verify    re-check every locked byte in the local cache
  catalog   regenerate the catalogue section of README.md from sources.v1.json and the lock

Reuses the capture/verify logic of the category-theory build (same archive CLI and audit format)
with this folder's catalogue, lock and cache. No network, model call or package install.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FOLDER = Path('_research/abstract_algebra_v1')
spec = importlib.util.spec_from_file_location('ct_build', ROOT / '_research/category_theory_world_model_v1/build.py')
ct = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ct)
ct.CATALOG = FOLDER / 'sources.v1.json'
ct.LOCK = FOLDER / 'source-lock.v1.json'
ct.CACHE = Path('.hswm-local/abstract-algebra-20261203')
README = ROOT / FOLDER / 'README.md'
BEGIN, END = '<!-- catalog:begin -->', '<!-- catalog:end -->'


def catalog_markdown(catalog: dict, lock: dict) -> str:
    rows = {r['id']: r for r in lock['sources']}
    lines = []
    for axis, req in catalog['requirements'].items():
        papers = [s for s in catalog['sources'] if s['metadata']['axis'] == axis and s['metadata']['resource_kind'] == 'PAPER']
        code = [s for s in catalog['sources'] if s['metadata']['axis'] == axis and s['metadata']['resource_kind'] == 'CODE_ARCHIVE']
        lines += [f'### {axis} {req["name"]}', '', f'질문: {req["question"]}', '',
                  '| ID | 출처 | 근거 종류 | 요지 (AI 요약) | HSWM 적용 조건 | 한계 |', '| --- | --- | --- | --- | --- | --- |']
        for s in papers:
            m = s['metadata']
            pages = rows[s['id']].get('pages', '?')
            lines.append(f"| {s['id']} | [{m['title']}]({m['canonical_url']}) ({m['authors']}, {m['year']}, {pages}쪽) | {m['evidence_kind']} | "
                         f"{m['claim']} | {m['condition']} | {m['limitation']} |")
        for s in code:
            m = s['metadata']
            r = rows[s['id']]
            lines.append(f"| {s['id']} | [{m['repository']}]({m['canonical_url']}) `{m['commit'][:12]}` · `{m['selected_file']}` | CODE | "
                         f"{m['purpose']} | 정적 소스, 빌드·실행 안 함 | 라이선스 {m['license_reported']}, 파일 {r.get('archive_members', '?')}개 |")
        lines.append('')
    return '\n'.join(lines)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('action', choices=['capture', 'verify', 'catalog'])
    ap.add_argument('--cache', type=Path, default=ROOT / ct.CACHE)
    args = ap.parse_args()
    if args.action == 'capture':
        result = ct.capture(args.cache.resolve())
        result['schema'] = 'hswm-abstract-algebra-source-lock/v1'
        target = ROOT / ct.LOCK
        if target.exists() and ct.load(target) != result:
            raise SystemExit('existing source lock differs; preserve it and create a reviewed successor')
        ct.write_bytes(target, ct.encoded(result))
        print(json.dumps({'status': 'CAPTURE_BOUND', 'sources': len(result['sources'])}))
    elif args.action == 'verify':
        result = ct.verify(args.cache.resolve(), ct.load(ROOT / ct.LOCK))
        print(json.dumps(result))
        return 0 if result['status'] == 'VERIFIED' else 3
    else:
        text = README.read_text()
        start, end = text.index(BEGIN) + len(BEGIN), text.index(END)
        block = '\n' + catalog_markdown(ct.load(ROOT / ct.CATALOG), ct.load(ROOT / ct.LOCK)) + '\n'
        README.write_text(text[:start] + block + text[end:])
        print(json.dumps({'status': 'CATALOG_WRITTEN'}))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
