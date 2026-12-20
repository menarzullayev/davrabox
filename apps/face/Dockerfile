# syntax=docker/dockerfile:1.7
# FACE service: SCRFD-500M + MobileFaceNet on ONNX Runtime (CPU). Build context: apps/face.

# Models: official InsightFace release asset (buffalo_s pack), pinned by the sha256 of the zip and of both files we keep.
FROM python:3.12-slim AS models
ADD --checksum=sha256:d85a87f503f691807cd8bb97128bdf7a0660326cd9cd02657127fa978bab8b5e \
    https://github.com/deepinsight/insightface/releases/download/v0.7/buffalo_s.zip /tmp/buffalo_s.zip
RUN python -I - <<'PY'
import hashlib, zipfile
want = {
    "det_500m.onnx": "5e4447f50245bbd7966bd6c0fa52938c61474a04ec7def48753668a9d8b4ea3a",
    "w600k_mbf.onnx": "9cc6e4a75f0e2bf0b1aed94578f144d15175f357bdc05e815e5c4a02b319eb4f",
}
z = zipfile.ZipFile("/tmp/buffalo_s.zip")
for name, sha in want.items():
    data = z.read(name)  # a zip member is only read into memory, never executed
    assert hashlib.sha256(data).hexdigest() == sha, name
    open("/" + name, "wb").write(data)
PY

# Anti-spoof: official Silent-Face-Anti-Spoofing repo, pinned commit; every downloaded file is sha256-verified. torch lives
# only in this builder stage; the final image gets just the two .onnx files.
FROM python:3.12-slim AS antispoof
ARG SF=https://raw.githubusercontent.com/minivision-ai/Silent-Face-Anti-Spoofing/b6d5f04ad78778917853b25c778acef6d5626d15
ADD --checksum=sha256:a5eb02e1843f19b5386b953cc4c9f011c3f985d0ee2bb9819eea9a142099bec0 ${SF}/resources/anti_spoof_models/2.7_80x80_MiniFASNetV2.pth /src/
ADD --checksum=sha256:84ee1d37d96894d5e82de5a57df044ef80a58be2b218b5ed7cdfd875ec2f5990 ${SF}/resources/anti_spoof_models/4_0_0_80x80_MiniFASNetV1SE.pth /src/
ADD --checksum=sha256:e498c4ec5e1ddfaba62b941a126c19d65aa564999f3309661fe43ee8bf38acd7 ${SF}/src/model_lib/MiniFASNet.py /src/
COPY requirements.txt requirements-export.txt /
# PyPI's linux torch pulls ~3 GB of CUDA wheels; the export only needs the CPU-only wheel of the same version from the
# official PyTorch index (builder stage only). Pass --build-arg TORCH_INDEX= to use PyPI alone.
ARG TORCH_INDEX=https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir ${TORCH_INDEX:+--extra-index-url $TORCH_INDEX} -r /requirements.txt -r /requirements-export.txt
COPY export/export_antispoof.py /export_antispoof.py
RUN mkdir /out && python -I /export_antispoof.py /src /out

FROM python:3.12-slim AS deps
COPY requirements.txt /requirements.txt
RUN pip install --no-cache-dir --target /deps -r /requirements.txt

FROM python:3.12-slim
# libgomp1: OpenMP runtime used by onnxruntime; libglib is not needed with the headless OpenCV wheel.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin face
COPY --from=models /det_500m.onnx /w600k_mbf.onnx /models/
COPY --from=antispoof /out/*.onnx /models/
COPY --from=deps /deps /deps
COPY app /srv/app
ENV PYTHONPATH=/deps:/srv PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 FACE_MODEL_DIR=/models
WORKDIR /srv
USER 10001
EXPOSE 8080
# The service refuses to start without FACE_SERVICE_TOKEN. Access log is off: it would list every request.
CMD ["python", "-m", "uvicorn", "app.server:main_app", "--factory", "--host", "0.0.0.0", "--port", "8080", "--no-access-log"]
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
    CMD ["python", "-c", "import urllib.request,sys;sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/healthz',timeout=3).status==200 else 1)"]
