from pydantic import BaseModel, ConfigDict, Field

from .thresholds import DetectionVerdict, DetectionThresholds


class HealthResponse(BaseModel):
    ok: bool = True
    model_id: str
    device: str


class ModelOptionResponse(BaseModel):
    id: str
    model_id: str
    label: str
    description: str
    tags: list[str]

    model_config = ConfigDict(protected_namespaces=())


class PredictionResponse(BaseModel):
    ai_probability: float = Field(ge=0.0, le=100.0)
    verdict: DetectionVerdict
    scores: dict[str, float]
    model_id: str
    device: str
    inference_ms: float
    thresholds: DetectionThresholds

    model_config = ConfigDict(protected_namespaces=())
