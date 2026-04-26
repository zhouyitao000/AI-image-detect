import os
import time
from dataclasses import dataclass
from typing import Protocol

from PIL import Image

from .thresholds import DetectionVerdict, clamp_probability, verdict_for

DEFAULT_MODEL_ID = "dima806/ai_vs_real_image_detection"


@dataclass(frozen=True)
class Prediction:
    ai_probability: float
    verdict: DetectionVerdict
    scores: dict[str, float]
    model_id: str
    device: str
    inference_ms: float


class DetectorProtocol(Protocol):
    model_id: str
    device: str

    def predict(self, image: Image.Image) -> Prediction:
        ...


def _is_ai_label(label: str) -> bool:
    normalized = label.lower().replace("_", " ").replace("-", " ")
    return any(token in normalized for token in ("ai", "artificial", "fake", "generated", "synthetic"))


def _is_human_label(label: str) -> bool:
    normalized = label.lower().replace("_", " ").replace("-", " ")
    return any(token in normalized for token in ("real", "human", "camera", "authentic", "natural", "photo"))


def ai_probability_from_labels(labels: list[str], probabilities: list[float]) -> float:
    ai_score = sum(probability for label, probability in zip(labels, probabilities) if _is_ai_label(label))

    if ai_score > 0:
        return clamp_probability(ai_score * 100.0)

    human_score = sum(probability for label, probability in zip(labels, probabilities) if _is_human_label(label))

    if human_score > 0:
        return clamp_probability((1.0 - human_score) * 100.0)

    if len(probabilities) == 2:
        return clamp_probability(probabilities[1] * 100.0)

    return clamp_probability(max(probabilities, default=0.0) * 100.0)


def label_scores(labels: list[str], probabilities: list[float]) -> dict[str, float]:
    return {
        label: round(clamp_probability(probability * 100.0), 4)
        for label, probability in zip(labels, probabilities)
    }


def select_device(torch_module: object) -> str:
    backends = getattr(torch_module, "backends", None)
    mps = getattr(backends, "mps", None)

    if mps is not None and mps.is_available():
        return "mps"

    cuda = getattr(torch_module, "cuda", None)

    if cuda is not None and cuda.is_available():
        return "cuda"

    return "cpu"


class DetectorModel:
    def __init__(self, model_id: str = DEFAULT_MODEL_ID) -> None:
        try:
            import torch
            from transformers import AutoImageProcessor, AutoModelForImageClassification
        except ImportError as exc:
            raise RuntimeError(
                "Detector ML dependencies are missing. Run `npm run detector:dev` "
                "or install the detector project with the `ml` extra."
            ) from exc

        self.model_id = model_id
        self._torch = torch
        self.device = select_device(torch)
        self.processor = AutoImageProcessor.from_pretrained(model_id)
        self.model = AutoModelForImageClassification.from_pretrained(model_id)
        self.model.to(self.device)
        self.model.eval()

    @classmethod
    def default_model_id(cls) -> str:
        return os.getenv("DETECTOR_MODEL_ID", DEFAULT_MODEL_ID)

    @classmethod
    def from_env(cls) -> "DetectorModel":
        return cls(cls.default_model_id())

    def predict(self, image: Image.Image) -> Prediction:
        started_at = time.perf_counter()
        inputs = self.processor(images=image, return_tensors="pt")
        inputs = {name: value.to(self.device) for name, value in inputs.items()}

        with self._torch.inference_mode():
            logits = self.model(**inputs).logits
            probabilities = self._torch.softmax(logits, dim=-1)[0].detach().cpu().tolist()

        id_to_label = getattr(self.model.config, "id2label", {})
        labels = [str(id_to_label.get(index, f"LABEL_{index}")) for index in range(len(probabilities))]
        ai_probability = ai_probability_from_labels(labels, probabilities)

        return Prediction(
            ai_probability=round(ai_probability, 4),
            verdict=verdict_for(ai_probability),
            scores=label_scores(labels, probabilities),
            model_id=self.model_id,
            device=self.device,
            inference_ms=round((time.perf_counter() - started_at) * 1000.0, 2),
        )
