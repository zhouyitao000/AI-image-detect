from io import BytesIO

from fastapi.testclient import TestClient
from PIL import Image
from pytest import approx

from app.image import ImageDecodeError, decode_image_bytes
from app.main import app, get_detector, resolve_detector
from app.model import Prediction, ai_probability_from_labels
from app.thresholds import thresholds, verdict_for


def png_bytes(color: tuple[int, int, int] = (255, 0, 0)) -> bytes:
    image = Image.new("RGB", (16, 16), color)
    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return buffer.getvalue()


class FakeDetector:
    model_id = "fake/model"
    device = "cpu"

    def predict(self, image: Image.Image) -> Prediction:
        assert image.mode == "RGB"
        return Prediction(
            ai_probability=73.25,
            verdict="likely_ai",
            scores={"FAKE": 73.25, "REAL": 26.75},
            model_id=self.model_id,
            device=self.device,
            inference_ms=1.5,
        )


def test_verdict_thresholds() -> None:
    assert verdict_for(70) == "likely_ai"
    assert verdict_for(30) == "likely_human"
    assert verdict_for(50) == "uncertain"
    assert thresholds() == {"likely_ai": 70.0, "likely_human": 30.0}


def test_ai_probability_from_common_labels() -> None:
    assert ai_probability_from_labels(["REAL", "FAKE"], [0.9, 0.1]) == 10.0
    assert ai_probability_from_labels(["human", "generated"], [0.2, 0.8]) == 80.0
    assert ai_probability_from_labels(["authentic"], [0.7]) == approx(30.0)


def test_decode_image_bytes_returns_rgb_image() -> None:
    image = decode_image_bytes(png_bytes())

    assert image.mode == "RGB"
    assert image.size == (16, 16)


def test_decode_image_bytes_rejects_invalid_payload() -> None:
    try:
        decode_image_bytes(b"not an image")
    except ImageDecodeError as exc:
        assert "readable image" in str(exc)
    else:
        raise AssertionError("Expected ImageDecodeError")


def test_predict_endpoint_uses_dependency_detector() -> None:
    get_detector.cache_clear()
    app.dependency_overrides[resolve_detector] = lambda: FakeDetector()

    try:
        client = TestClient(app)
        response = client.post(
            "/predict",
            files={"image": ("sample.png", png_bytes(), "image/png")},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 200
    payload = response.json()
    assert payload["ai_probability"] == 73.25
    assert payload["verdict"] == "likely_ai"
    assert payload["scores"] == {"FAKE": 73.25, "REAL": 26.75}
    assert payload["model_id"] == "fake/model"
    assert payload["device"] == "cpu"
    assert payload["inference_ms"] == 1.5
    assert payload["thresholds"] == {"likely_ai": 70.0, "likely_human": 30.0}


def test_predict_endpoint_rejects_invalid_type() -> None:
    get_detector.cache_clear()
    app.dependency_overrides[resolve_detector] = lambda: FakeDetector()

    try:
        client = TestClient(app)
        response = client.post(
            "/predict",
            files={"image": ("sample.txt", b"hello", "text/plain")},
        )
    finally:
        app.dependency_overrides.clear()

    assert response.status_code == 415


def test_models_endpoint_exposes_registry() -> None:
    client = TestClient(app)
    response = client.get("/models")

    assert response.status_code == 200
    payload = response.json()
    assert any(model["id"] == "cifake-vit" for model in payload)
    assert any(model["model_id"] == "capcheck/ai-image-detection" for model in payload)
