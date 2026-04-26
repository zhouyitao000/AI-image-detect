import argparse
import csv
import json
import time
from dataclasses import asdict, dataclass
from pathlib import Path

from .image import decode_image_bytes
from .model import DetectorModel
from .registry import list_model_options, resolve_model_id
from .thresholds import LIKELY_AI_THRESHOLD, LIKELY_HUMAN_THRESHOLD

SUPPORTED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}


@dataclass(frozen=True)
class BenchmarkItem:
    path: Path
    expected: str


@dataclass(frozen=True)
class BenchmarkRow:
    model_id: str
    image_path: str
    expected: str
    predicted: str
    ai_probability: float | None
    verdict: str | None
    inference_ms: float | None
    error: str


def image_paths(directory: Path) -> list[Path]:
    return sorted(
        path
        for path in directory.rglob("*")
        if path.is_file() and path.suffix.lower() in SUPPORTED_EXTENSIONS
    )


def load_items(real_dir: Path, fake_dir: Path) -> list[BenchmarkItem]:
    if not real_dir.exists():
        raise FileNotFoundError(f"Real image directory does not exist: {real_dir}")

    if not fake_dir.exists():
        raise FileNotFoundError(f"AI image directory does not exist: {fake_dir}")

    return [
        *(BenchmarkItem(path=path, expected="real") for path in image_paths(real_dir)),
        *(BenchmarkItem(path=path, expected="fake") for path in image_paths(fake_dir)),
    ]


def predicted_label(ai_probability: float, ai_threshold: float, human_threshold: float) -> str:
    if ai_probability >= ai_threshold:
        return "fake"

    if ai_probability <= human_threshold:
        return "real"

    return "uncertain"


def summarize(rows: list[BenchmarkRow]) -> dict[str, float | int]:
    total = len(rows)
    correct_total = sum(1 for row in rows if row.predicted == row.expected)
    classified = [row for row in rows if row.predicted != "uncertain" and not row.error]
    correct_classified = sum(1 for row in classified if row.predicted == row.expected)
    real_rows = [row for row in rows if row.expected == "real"]
    fake_rows = [row for row in rows if row.expected == "fake"]
    false_positives = sum(1 for row in real_rows if row.predicted == "fake")
    false_negatives = sum(1 for row in fake_rows if row.predicted == "real")
    uncertain = sum(1 for row in rows if row.predicted == "uncertain")
    errors = sum(1 for row in rows if row.error)

    return {
        "total": total,
        "classified": len(classified),
        "errors": errors,
        "accuracy_total": round(correct_total / total, 4) if total else 0,
        "accuracy_classified": round(correct_classified / len(classified), 4) if classified else 0,
        "uncertain_rate": round(uncertain / total, 4) if total else 0,
        "false_positive_rate": round(false_positives / len(real_rows), 4) if real_rows else 0,
        "false_negative_rate": round(false_negatives / len(fake_rows), 4) if fake_rows else 0,
        "fake_recall": round(
            sum(1 for row in fake_rows if row.predicted == "fake") / len(fake_rows),
            4,
        )
        if fake_rows
        else 0,
        "real_recall": round(
            sum(1 for row in real_rows if row.predicted == "real") / len(real_rows),
            4,
        )
        if real_rows
        else 0,
    }


def run_model(
    model_id: str,
    items: list[BenchmarkItem],
    ai_threshold: float,
    human_threshold: float,
) -> list[BenchmarkRow]:
    detector = DetectorModel(model_id)
    rows: list[BenchmarkRow] = []

    for item in items:
        try:
            image = decode_image_bytes(item.path.read_bytes())
            prediction = detector.predict(image)
            predicted = predicted_label(prediction.ai_probability, ai_threshold, human_threshold)
            rows.append(
                BenchmarkRow(
                    model_id=prediction.model_id,
                    image_path=str(item.path),
                    expected=item.expected,
                    predicted=predicted,
                    ai_probability=prediction.ai_probability,
                    verdict=prediction.verdict,
                    inference_ms=prediction.inference_ms,
                    error="",
                )
            )
        except Exception as exc:
            rows.append(
                BenchmarkRow(
                    model_id=model_id,
                    image_path=str(item.path),
                    expected=item.expected,
                    predicted="error",
                    ai_probability=None,
                    verdict=None,
                    inference_ms=None,
                    error=str(exc),
                )
            )

    return rows


def write_outputs(rows: list[BenchmarkRow], out_dir: Path, ai_threshold: float, human_threshold: float) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    timestamp = time.strftime("%Y%m%d-%H%M%S")
    csv_path = out_dir / f"benchmark-{timestamp}.csv"
    json_path = out_dir / f"benchmark-{timestamp}.json"

    with csv_path.open("w", newline="", encoding="utf-8") as csv_file:
        writer = csv.DictWriter(csv_file, fieldnames=list(asdict(rows[0]).keys()) if rows else [])
        if rows:
            writer.writeheader()
            writer.writerows(asdict(row) for row in rows)

    by_model: dict[str, dict[str, float | int]] = {}

    for model_id in sorted({row.model_id for row in rows}):
        by_model[model_id] = summarize([row for row in rows if row.model_id == model_id])

    json_path.write_text(
        json.dumps(
            {
                "thresholds": {
                    "likely_ai": ai_threshold,
                    "likely_human": human_threshold,
                },
                "models": by_model,
                "csv_path": str(csv_path),
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    print(f"Wrote rows: {csv_path}")
    print(f"Wrote summary: {json_path}")
    print(json.dumps(by_model, indent=2))


def parse_models(value: str) -> list[str]:
    selected = [part.strip() for part in value.split(",") if part.strip()]

    if not selected:
        return [resolve_model_id(None)]

    return [resolve_model_id(model) for model in selected]


def main() -> None:
    available = ", ".join(option.id for option in list_model_options())
    parser = argparse.ArgumentParser(description="Benchmark AI image detector models on local images.")
    parser.add_argument("--real-dir", required=True, type=Path, help="Directory of known real images.")
    parser.add_argument("--fake-dir", required=True, type=Path, help="Directory of known AI-generated images.")
    parser.add_argument(
        "--models",
        default="cifake-vit",
        help=f"Comma-separated model aliases. Available aliases: {available}",
    )
    parser.add_argument("--out-dir", type=Path, default=Path("reports"), help="Output directory.")
    parser.add_argument("--ai-threshold", type=float, default=LIKELY_AI_THRESHOLD)
    parser.add_argument("--human-threshold", type=float, default=LIKELY_HUMAN_THRESHOLD)
    args = parser.parse_args()

    items = load_items(args.real_dir, args.fake_dir)

    if not items:
        raise SystemExit("No supported images found. Use JPG, PNG, or WEBP files.")

    rows: list[BenchmarkRow] = []

    for model_id in parse_models(args.models):
        print(f"Benchmarking {model_id} on {len(items)} images...")
        rows.extend(run_model(model_id, items, args.ai_threshold, args.human_threshold))

    write_outputs(rows, args.out_dir, args.ai_threshold, args.human_threshold)


if __name__ == "__main__":
    main()
