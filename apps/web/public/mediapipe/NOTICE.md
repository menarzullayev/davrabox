# Third-party assets

- `selfie_segmenter.tflite`: MediaPipe selfie segmentation model (Google), Apache License 2.0.
  Source: https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite
  SHA-256: 191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b (checked by `scripts/prepare-assets.mjs`).
- `blaze_face_short_range.tflite`: MediaPipe BlazeFace short-range face detector (Google), Apache License 2.0. Used only on the
  device to guide the attendance capture (face present, size, head turn); no image leaves the page because of it.
  Source: https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite
  SHA-256: b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f (checked by `scripts/prepare-assets.mjs`).
- `wasm/`: generated at build time from `@mediapipe/tasks-vision` (Apache License 2.0); not committed.
