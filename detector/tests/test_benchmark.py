from pathlib import Path

from app.benchmark import BenchmarkItem, BenchmarkRow, image_paths, load_items, predicted_label, summarize


def test_predicted_label_uses_thresholds() -> None:
    assert predicted_label(85, 70, 30) == "fake"
    assert predicted_label(10, 70, 30) == "real"
    assert predicted_label(50, 70, 30) == "uncertain"


def test_image_paths_filters_supported_files(tmp_path: Path) -> None:
    (tmp_path / "a.jpg").write_bytes(b"x")
    (tmp_path / "b.webp").write_bytes(b"x")
    (tmp_path / "c.txt").write_bytes(b"x")

    assert [path.name for path in image_paths(tmp_path)] == ["a.jpg", "b.webp"]


def test_load_items_assigns_labels(tmp_path: Path) -> None:
    real = tmp_path / "real"
    fake = tmp_path / "fake"
    real.mkdir()
    fake.mkdir()
    (real / "real.png").write_bytes(b"x")
    (fake / "fake.png").write_bytes(b"x")

    items = load_items(real, fake)

    assert items == [
        BenchmarkItem(path=real / "real.png", expected="real"),
        BenchmarkItem(path=fake / "fake.png", expected="fake"),
    ]


def test_summarize_reports_operational_metrics() -> None:
    rows = [
        BenchmarkRow("model", "real-ok.png", "real", "real", 5, "likely_human", 1, ""),
        BenchmarkRow("model", "real-fp.png", "real", "fake", 95, "likely_ai", 1, ""),
        BenchmarkRow("model", "fake-ok.png", "fake", "fake", 95, "likely_ai", 1, ""),
        BenchmarkRow("model", "fake-fn.png", "fake", "real", 5, "likely_human", 1, ""),
        BenchmarkRow("model", "fake-uncertain.png", "fake", "uncertain", 50, "uncertain", 1, ""),
    ]

    assert summarize(rows) == {
        "total": 5,
        "classified": 4,
        "errors": 0,
        "accuracy_total": 0.4,
        "accuracy_classified": 0.5,
        "uncertain_rate": 0.2,
        "false_positive_rate": 0.5,
        "false_negative_rate": 0.3333,
        "fake_recall": 0.3333,
        "real_recall": 0.5,
    }
