import numpy as np

from tests.conftest import AUTH, face, img_b64, kps_for, unit


def near(seed, sim):
    """A unit vector with cosine `sim` to unit(seed)."""
    base, other = unit(seed), unit(seed + 1000)
    other = other - (other @ base) * base
    other /= np.linalg.norm(other)
    return sim * base + np.sqrt(1 - sim**2) * other


def gal(**ids):
    return [{"id": k, "embeddings": [e.tolist() for e in (v if isinstance(v, list) else [v])]} for k, v in ids.items()]


def identify(client, gallery, challenge=("front", "right"), **over):
    body = {"frames": [img_b64(i + 1) for i in range(len(challenge))], "challenge": list(challenge), "gallery": gallery, **over}
    return client.post("/v1/identify", headers=AUTH, json=body)


def two_frames(front_emb, side_emb=None):
    return [(1, face(front_emb, kps_for(0, 0.6))), (1, face(side_emb if side_emb is not None else front_emb, kps_for(0.5, 0.6)))]



def test_accept(make_client):
    c, _ = make_client(two_frames(unit(1)))
    j = identify(c, gal(a=unit(1), b=unit(2), c=unit(3))).json()
    assert j["decision"] == "accept" and j["match"]["id"] == "a" and j["match"]["score"] > 0.99
    assert j["second"]["id"] in ("b", "c") and j["antiSpoof"]["live"] and j["liveness"]["active"] and len(j["perFrame"]) == 2


def test_best_over_multiple_embeddings_of_an_id(make_client):
    c, _ = make_client(two_frames(unit(1)))
    j = identify(c, gal(a=[unit(5), unit(1), unit(6)], b=unit(2))).json()
    assert j["match"]["id"] == "a" and j["decision"] == "accept"


def test_confirm_when_margin_small(make_client):
    c, _ = make_client(two_frames(unit(1)))
    j = identify(c, gal(a=near(1, 0.62), b=near(1, 0.58))).json()
    assert j["decision"] == "confirm" and j["match"]["id"] == "a" and j["second"]["id"] == "b"


def test_margin_is_configurable(make_client):
    c, _ = make_client(two_frames(unit(1)), identify_margin=0.01)
    assert identify(c, gal(a=near(1, 0.62), b=near(1, 0.58))).json()["decision"] == "accept"


def test_reject_below_threshold(make_client):
    c, _ = make_client(two_frames(unit(1)))
    j = identify(c, gal(a=unit(2), b=unit(3))).json()
    assert j["decision"] == "reject" and j["match"] is None and "frame0:no_match" in j["reasons"]


def test_single_id_gallery_has_no_second(make_client):
    c, _ = make_client(two_frames(unit(1)))
    j = identify(c, gal(a=unit(1))).json()
    assert j["decision"] == "accept" and j["second"] is None


def test_other_frames_must_match_the_same_id(make_client):
    c, _ = make_client(two_frames(unit(1), unit(2)))  # side frame looks like b
    j = identify(c, gal(a=unit(1), b=unit(2))).json()
    assert j["decision"] == "reject" and "frame1:no_match" in j["reasons"] and j["match"]["id"] == "a"


def test_liveness_and_antispoof_still_apply(make_client):
    c, _ = make_client(two_frames(unit(1)), spoof_score=0.1)
    j = identify(c, gal(a=unit(1))).json()
    assert j["decision"] == "reject" and j["antiSpoof"]["live"] is False
    c, _ = make_client([(1, face(unit(1), kps_for())), (1, face(unit(1), kps_for()))])  # no head turn
    assert identify(c, gal(a=unit(1))).json()["decision"] == "reject"


def test_no_face_on_front_frame(make_client):
    c, _ = make_client([(0, None), (1, face(unit(1), kps_for(0.5, 0.6)))])
    j = identify(c, gal(a=unit(1))).json()
    assert j["decision"] == "reject" and j["match"] is None and j["second"] is None and "frame0:no_face" in j["reasons"]


def test_refused_without_antispoof_model(make_client):
    c, _ = make_client([], spoof_available=False)
    j = identify(c, gal(a=unit(1))).json()
    assert j["decision"] == "reject" and j["reasons"] == ["antispoof_unavailable"] and j["match"] is None


def test_gallery_caps_and_validation(make_client):
    c, _ = make_client(max_gallery_ids=3, max_gallery_embeddings=4)
    g = [unit(i) for i in range(5)]
    for bad in (
        [],
        "x",
        gal(**{f"i{i}": g[i] for i in range(4)}),  # too many ids
        gal(a=[g[0]] * 3, b=[g[1]] * 2),  # too many embeddings in total
        gal(a=[g[0]] * 11),
        [{"id": "a", "embeddings": []}],
        [{"id": "a", "embeddings": [[0.1] * 511]}],
        [{"id": "a", "embeddings": [[0.0] * 512]}],
        [{"id": "", "embeddings": [g[0].tolist()]}],
        [{"id": "a", "embeddings": [["x"] * 512]}],
        [{"id": "a", "embeddings": [g[0].tolist()]}, {"id": "a", "embeddings": [g[1].tolist()]}],
    ):
        assert identify(c, bad).status_code == 422, bad


def test_identify_validation_auth_and_size(make_client):
    c, _ = make_client()
    g = gal(a=unit(1))
    assert c.post("/v1/identify", json={}).status_code == 401
    assert identify(c, g, challenge=("front",)).status_code == 422
    assert identify(c, g, challenge=("left", "right")).status_code == 422
    assert identify(c, g, challenge=("front", "sideways")).status_code == 422
    c, _ = make_client(max_identify_body_bytes=2000)
    assert identify(c, g).status_code == 413  # gallery alone is over the 2000 byte cap
    assert c.post("/v1/verify", headers=AUTH, json={"x": "A" * 3000}).status_code == 422  # verify keeps its own (larger) cap


def test_scoring_2000_ids_is_vectorised_and_correct():
    from app import logic

    rng = np.random.default_rng(0)
    m = rng.normal(size=(2000, 512)).astype(np.float32)
    m /= np.linalg.norm(m, axis=1, keepdims=True)
    starts = np.arange(2000)
    sc = logic.score_gallery(m[1234], m, starts)
    assert logic.top_two(sc)[0] == 1234 and sc[1234] > 0.999
