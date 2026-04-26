# AI Image Detector Service

Local FastAPI service for real image-pixel inference.

```bash
npm run detector:dev
```

The first run downloads the Hugging Face model configured by `DETECTOR_MODEL_ID`.
By default it uses `dima806/ai_vs_real_image_detection`.

```bash
npm run detector:test
```

Tests use a fake detector and do not download the real model.

## Benchmark local datasets

Put known real images and known AI-generated images in separate folders, then run:

```bash
npm run detector:benchmark -- \
  --real-dir /path/to/real \
  --fake-dir /path/to/ai \
  --models cifake-vit,capcheck-vit \
  --out-dir reports
```

The command writes a CSV with per-image results and a JSON summary with accuracy,
false-positive rate, false-negative rate, recall, and uncertain rate.
