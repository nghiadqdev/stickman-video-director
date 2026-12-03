#!/usr/bin/env python3
"""Build app/fonts/coverage.json: which codepoints each font can draw.

Runtime never needs Python. Re-run this only when a font file changes.

  python3 tools/font-coverage.py app/fonts/PlaypenSans-Regular.ttf

Requires fontTools:  pip install fonttools
"""

from __future__ import annotations

import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

VIETNAMESE = (
    "ăâđơư"
    "ạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ"
    "ĂÂĐƠƯ"
    "ẠẢẤẦẨẪẬẮẰẲẴẶẸẺẼẾỀỂỄỆỈỊỌỎỐỒỔỖỘỚỜỞỠỢỤỦỨỪỬỮỰỲỴỶỸ"
)

OUT = Path(__file__).resolve().parent.parent / "app" / "fonts" / "coverage.json"


def ranges(codepoints: set[int]) -> list[list[int]]:
    out: list[list[int]] = []
    for cp in sorted(codepoints):
        if out and cp == out[-1][1] + 1:
            out[-1][1] = cp
        else:
            out.append([cp, cp])
    return out


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 2
    try:
        from fontTools.ttLib import TTFont
    except ImportError:
        print("Missing fontTools. Run: pip install fonttools", file=sys.stderr)
        return 1

    data = {"schema": 1, "generated_at": "", "fonts": {}}
    if OUT.exists():
        data = json.loads(OUT.read_text(encoding="utf-8"))

    for name in argv:
        path = Path(name)
        if not path.is_file():
            print(f"Missing font: {path}", file=sys.stderr)
            return 1
        raw = path.read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        font = TTFont(path)
        codepoints: set[int] = set()
        for table in font["cmap"].tables:
            codepoints.update(table.cmap)
        family = font["name"].getDebugName(1) or path.stem
        missing = [ch for ch in VIETNAMESE if ord(ch) not in codepoints]
        data["fonts"][digest] = {
            "file": path.name,
            "family": family,
            "codepoints": ranges(codepoints),
            "count": len(codepoints),
            "vietnamese_missing": "".join(missing),
        }
        print(
            f"{path.name}: {len(codepoints)} codepoints, "
            f"{'all Vietnamese glyphs' if not missing else f'MISSING {len(missing)} Vietnamese glyphs: ' + ''.join(missing)}"
        )

    data["schema"] = 1
    data["generated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    OUT.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"Wrote {OUT}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
