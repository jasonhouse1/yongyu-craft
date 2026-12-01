"""Optional local print evidence. PyMuPDF stays in this tool's ignored artifacts."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).parent / "artifacts" / "pdf-tools"))
import fitz

pdf = Path(sys.argv[1]).resolve()
destination = Path(sys.argv[2]).resolve()
destination.mkdir(parents=True, exist_ok=True)
results = []
all_text = ""
with fitz.open(pdf) as document:
    for number, page in enumerate(document, 1):
        all_text += page.get_text()
        outside = []
        for block in page.get_text("blocks"):
            x0, y0, x1, y1, content, *_ = block
            if content.strip() and (x0 < 40 or y0 < 40 or x1 > page.rect.width - 40 or y1 > page.rect.height - 40):
                outside.append([round(value, 2) for value in (x0, y0, x1, y1)])
        if outside:
            raise AssertionError(f"Print content outside 40pt safe margin on page {number}: {outside}")
        page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5), colorspace=fitz.csGRAY).save(destination / f"print-page-{number}.png")
        results.append({"page": number, "widthPt": page.rect.width, "heightPt": page.rect.height, "outside": outside})
    normalized = "".join(all_text.split())
    for required in ["戒圍與珠寶保養指南", "內徑", "內周長", "珍珠", "祖母綠", "蛋白石", "查閱資料與適用範圍", "2026年12月1日"]:
        if required not in normalized:
            raise AssertionError(f"Missing printed content: {required}")
report = {"status": "PASS", "pages": results, "requiredContentPresent": True, "renderer": f"PyMuPDF {fitz.VersionBind}"}
(destination / "print-inspection.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf8")
print(json.dumps({"status": "PASS", "pages": len(results), "requiredContentPresent": True}))
