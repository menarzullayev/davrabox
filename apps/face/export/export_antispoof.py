"""Docker build stage only (needs torch): export the official MiniFASNet .pth weights to ONNX.

Usage: python export_antispoof.py <src_dir> <out_dir>
<src_dir> holds MiniFASNet.py (official repo, pinned commit) and the two .pth files. Prints the sha256 of each output.
"""
import hashlib
import importlib.util
import os
import sys

import numpy as np
import onnxruntime as ort
import torch

src, out = sys.argv[1:3]
spec = importlib.util.spec_from_file_location("MiniFASNet", os.path.join(src, "MiniFASNet.py"))
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
KERNEL = ((80 + 15) // 16, (80 + 15) // 16)  # the repo's get_kernel(80, 80)
for pth, cls, name in (
    ("2.7_80x80_MiniFASNetV2.pth", "MiniFASNetV2", "antispoof_2.7_v2.onnx"),
    ("4_0_0_80x80_MiniFASNetV1SE.pth", "MiniFASNetV1SE", "antispoof_4.0_v1se.onnx"),
):
    net = getattr(mod, cls)(conv6_kernel=KERNEL)
    sd = torch.load(os.path.join(src, pth), map_location="cpu", weights_only=True)
    net.load_state_dict({k.removeprefix("module."): v for k, v in sd.items()})
    net.eval()
    x = torch.rand(1, 3, 80, 80) * 255
    path = os.path.join(out, name)
    torch.onnx.export(net, x, path, input_names=["input"], output_names=["logits"], opset_version=13, dynamo=False)
    with torch.no_grad():
        want = net(x).numpy()
    got = ort.InferenceSession(path, providers=["CPUExecutionProvider"]).run(None, {"input": x.numpy()})[0]
    assert np.abs(want - got).max() < 1e-3, f"{name}: onnx differs from torch"
    print(name, hashlib.sha256(open(path, "rb").read()).hexdigest(), flush=True)
