import os
from functools import lru_cache

from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile

from .image import ImageDecodeError, decode_image_bytes
from .model import DetectorModel, DetectorProtocol
from .registry import list_model_options, resolve_model_id
from .schemas import HealthResponse, ModelOptionResponse, PredictionResponse
from .thresholds import thresholds

MAX_UPLOAD_BYTES = int(os.getenv("DETECTOR_MAX_UPLOAD_BYTES", str(10 * 1024 * 1024)))
MODEL_CACHE_SIZE = int(os.getenv("DETECTOR_MODEL_CACHE_SIZE", "2"))
SUPPORTED_CONTENT_TYPES = {"image/jpeg", "image/png", "image/webp"}

app = FastAPI(title="AI Image Detect Model Service", version="0.1.0")


@lru_cache(maxsize=MODEL_CACHE_SIZE)
def get_detector(model_id: str | None = None) -> DetectorProtocol:
    if model_id:
        return DetectorModel(resolve_model_id(model_id))

    default_model_id = DetectorModel.default_model_id()

    try:
        return DetectorModel(resolve_model_id(default_model_id))
    except ValueError:
        return DetectorModel(default_model_id)


@app.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    detector = get_detector()
    return HealthResponse(model_id=detector.model_id, device=detector.device)


@app.get("/models", response_model=list[ModelOptionResponse])
def models() -> list[ModelOptionResponse]:
    return [
        ModelOptionResponse(
            id=option.id,
            model_id=option.model_id,
            label=option.label,
            description=option.description,
            tags=list(option.tags),
        )
        for option in list_model_options()
    ]


def resolve_detector(model_id: str | None = Form(default=None)) -> DetectorProtocol:
    try:
        return get_detector(model_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/predict", response_model=PredictionResponse)
async def predict(
    image: UploadFile = File(...),
    detector: DetectorProtocol = Depends(resolve_detector),
) -> PredictionResponse:
    if image.content_type not in SUPPORTED_CONTENT_TYPES:
        raise HTTPException(
            status_code=415,
            detail="Unsupported file type. Please upload JPG, PNG, or WEBP.",
        )

    content = await image.read()

    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="File is too large. Maximum size is 10MB.")

    try:
        decoded_image = decode_image_bytes(content)
    except ImageDecodeError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    prediction = detector.predict(decoded_image)

    return PredictionResponse(
        ai_probability=prediction.ai_probability,
        verdict=prediction.verdict,
        scores=prediction.scores,
        model_id=prediction.model_id,
        device=prediction.device,
        inference_ms=prediction.inference_ms,
        thresholds=thresholds(),
    )
