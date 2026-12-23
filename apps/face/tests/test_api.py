import base64
import json

import cv2
import numpy as np

from app.server import small_photo
from tests.conftest import AUTH, face, img_b64, kps_for, unit


def enroll(client, headers=AUTH, **body):
    return client.post("/v1/enroll", headers=headers, json=body or {"image": img_b64()})


def test_healthz_needs_no_token(make_client):
    c, _ = make_client()
    r = c.get("/healthz")
    assert r.status_code == 200 and r.json()["ok"] is True and "models" in r.json()


def test_auth_required(make_client):
    c, _ = make_client()
    assert enroll(c, headers={}).status_code == 401
    assert enroll(c, headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert enroll(c, headers={"Authorization": "Basic " + "t" * 32}).status_code == 401
    assert c.post("/v1/verify", json={}).status_code == 401


def test_enroll_ok(make_client):
    c, _ = make_client([(1, face(unit(1)))])
    r = enroll(c)
    j = r.json()
    assert r.status_code == 200 and len(j["embedding"]) == 512 and j["bbox"] == [10, 10, 100, 100] and 0 <= j["quality"] <= 1


def test_enroll_reasons(make_client):
    c, _ = make_client([(0, None), (2, face(unit(1))), (1, face(unit(1), quality=0.1))])
    assert [enroll(c).json() for _ in range(3)] == [{"reason": "no_face"}, {"reason": "many_faces"}, {"reason": "low_quality"}]


def test_enroll_invalid_input_is_422(make_client):
    c, _ = make_client()
    for body in ({}, {"image": 5}, {"image": "!!!notbase64"}, {"image": "aGVsbG8="}):
        assert c.post("/v1/enroll", headers=AUTH, json=body).status_code == 422
    assert c.post("/v1/enroll", headers=AUTH, content=b"not json").status_code == 422
    assert c.post("/v1/enroll", headers=AUTH, content=json.dumps([1])).status_code == 422


def test_body_size_cap(make_client):
    c, _ = make_client(max_body_bytes=1000)
    assert c.post("/v1/enroll", headers=AUTH, json={"image": "A" * 5000}).status_code == 413
    assert c.post("/v1/enroll", headers={**AUTH, "Content-Length": "999999"}, content=b"{}").status_code == 413


def verify(client, frames=2, challenge=("front", "right"), refs=None, **over):
    body = {
        "frames": [img_b64(i + 1) for i in range(frames)],
        "challenge": list(challenge),
        "references": refs if refs is not None else [unit(1).tolist()],
        **over,
    }
    return client.post("/v1/verify", headers=AUTH, json=body)


def test_verify_validation(make_client):
    c, _ = make_client()
    assert verify(c, frames=1, challenge=("front",)).status_code == 422
    assert verify(c, frames=5, challenge=("front",) * 5).status_code == 422
    assert verify(c, challenge=("front",)).status_code == 422
    assert verify(c, challenge=("front", "sideways")).status_code == 422
    assert verify(c, challenge=("left", "right")).status_code == 422  # nothing to match against a front frame
    assert verify(c, refs=[]).status_code == 422
    assert verify(c, refs=[[0.1] * 511]).status_code == 422
    assert verify(c, refs=[[0.0] * 512]).status_code == 422
    assert verify(c, refs=[unit(1).tolist()] * 11).status_code == 422


def test_small_photo_shrinks_and_keeps_shape():
    big = np.random.default_rng(1).integers(0, 255, (480, 640, 3), dtype=np.uint8)
    out = cv2.imdecode(np.frombuffer(base64.b64decode(small_photo(big)), np.uint8), cv2.IMREAD_COLOR)
    assert out.shape == (240, 320, 3)
    assert cv2.imdecode(np.frombuffer(base64.b64decode(small_photo(big[:96, :96])), np.uint8), cv2.IMREAD_COLOR).shape == (96, 96, 3)


def test_verify_accept(make_client):
    c, _ = make_client([(1, face(unit(1), kps_for(0, 0.6))), (1, face(unit(1), kps_for(0.5, 0.6)))])
    j = verify(c).json()
    assert j["decision"] == "accept" and j["match"] and j["liveness"]["active"]
    assert base64.b64decode(j["photo"])[:3] == b"\xff\xd8\xff"  # the small picture the API keeps
    assert [f["pose"] for f in j["perFrame"]] == ["front", "right"]


def test_verify_reject_other_person_and_wrong_pose(make_client):
    c, _ = make_client([(1, face(unit(9), kps_for())), (1, face(unit(9), kps_for(0.5)))])
    assert verify(c).json()["decision"] == "reject"
    c, _ = make_client([(1, face(unit(1), kps_for())), (1, face(unit(1), kps_for()))])
    j = verify(c).json()
    assert j["decision"] == "reject" and j["match"] and not j["liveness"]["active"]


def test_verify_same_image_twice_is_rejected(make_client):
    c, _ = make_client([(1, face(unit(1), kps_for())), (1, face(unit(1), kps_for(0.5)))])
    same = img_b64(7)
    r = c.post("/v1/verify", headers=AUTH, json={"frames": [same, same], "challenge": ["front", "right"], "references": [unit(1).tolist()]})
    j = r.json()
    assert j["decision"] == "reject" and any("duplicate" in r for r in j["liveness"]["reasons"])


def test_verify_no_face_frame(make_client):
    c, _ = make_client([(1, face(unit(1))), (0, None)])
    j = verify(c).json()
    assert j["decision"] == "reject" and j["perFrame"][1]["face"] is False


def test_verify_requires_antispoof_on_front_frame(make_client):
    c, _ = make_client([(1, face(unit(1), kps_for(0, 0.6))), (1, face(unit(1), kps_for(0.5, 0.6)))], spoof_score=0.2)
    j = verify(c).json()
    assert j["decision"] == "reject" and j["antiSpoof"]["live"] is False and "front:antispoof" in j["liveness"]["reasons"]
    c, _ = make_client([(1, face(unit(1), kps_for(0, 0.6))), (1, face(unit(1), kps_for(0.5, 0.6)))], spoof_score=0.9)
    j = verify(c).json()
    assert j["decision"] == "accept" and j["antiSpoof"] == {"live": True, "score": 0.9}


def test_verify_refuses_when_model_missing_unless_switched_off(make_client):
    c, eng = make_client([], spoof_available=False)
    j = verify(c).json()
    assert j["decision"] == "reject" and j["reasons"] == ["antispoof_unavailable"] and eng.answers == []
    c, _ = make_client([(1, face(unit(1), kps_for(0, 0.6))), (1, face(unit(1), kps_for(0.5, 0.6)))], spoof_available=False, antispoof_required=False)
    assert verify(c).json()["decision"] == "accept"
