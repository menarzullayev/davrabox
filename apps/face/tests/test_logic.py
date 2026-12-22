import numpy as np
import pytest

from app import logic
from app.logic import FrameResult
from tests.conftest import kps_for, settings, unit

S = settings()


def test_cosine_identical_orthogonal_opposite():
    v = unit(1)
    assert logic.cosine(v, v) == pytest.approx(1.0, abs=1e-5)
    assert logic.cosine([1, 0], [0, 1]) == pytest.approx(0.0, abs=1e-6)
    assert logic.cosine(v, -v) == pytest.approx(-1.0, abs=1e-5)


def test_best_score_takes_best_reference():
    v = unit(2)
    assert logic.best_score(v, [unit(3), v, unit(4)]) == pytest.approx(1.0, abs=1e-5)


@pytest.mark.parametrize(
    "yaw_shift,nose_y,label",
    [(0, 0.6, "front"), (0.5, 0.6, "right"), (-0.5, 0.6, "left"), (0, 0.3, "up"), (0, 0.9, "down")],
)
def test_pose_label_from_landmarks(yaw_shift, nose_y, label):
    yaw, pitch = logic.estimate_pose(kps_for(yaw_shift, nose_y))
    assert logic.pose_label(yaw, pitch, S) == label
    assert logic.pose_matches(label, yaw, pitch, S)


def test_pose_is_not_a_different_challenge():
    yaw, pitch = logic.estimate_pose(kps_for(0.5, 0.6))
    assert not logic.pose_matches("left", yaw, pitch, S)
    assert not logic.pose_matches("front", yaw, pitch, S)


def test_small_turn_in_the_gap_matches_nothing():
    yaw, pitch = logic.estimate_pose(kps_for(0.23, 0.6))  # between front and turn limits
    assert not any(logic.pose_matches(c, yaw, pitch, S) for c in logic.CHALLENGES)


def test_left_right_are_the_persons_own_directions():
    # Unmirrored frame (what the camera sees): the person turned to their own LEFT shows the nose on the image RIGHT.
    nose_right_in_image = np.array([[80, 100], [120, 100], [112, 124], [85, 140], [115, 140]], dtype=np.float32)
    yaw, pitch = logic.estimate_pose(nose_right_in_image)
    assert yaw > 0  # image terms
    assert logic.pose_label(yaw, pitch, S) == "left"
    assert logic.pose_matches("left", yaw, pitch, S) and not logic.pose_matches("right", yaw, pitch, S)
    # The same landmarks in a mirrored (selfie) frame mean the person turned to their own right.
    assert logic.pose_label(yaw, pitch, settings(mirror=True)) == "right"


def test_mirror_swaps_left_right():
    yaw, pitch = logic.estimate_pose(kps_for(0.5, 0.6))
    assert logic.pose_label(yaw, pitch, settings(mirror=True)) == "left"


def test_near_duplicates():
    a = np.full((64, 64), 100, np.uint8)
    b = a.copy()
    c = np.random.default_rng(0).integers(0, 255, (64, 64), dtype=np.uint8)
    assert logic.near_duplicates([a, b, c], 3.0) == [(0, 1)]
    assert logic.near_duplicates([a, c], 3.0) == []


def ok(score=0.8, yaw=0.0, pitch=0.0, pose="front"):
    return FrameResult(True, score, yaw, pitch, pose, 0.9)


def side_yaw():
    return logic.estimate_pose(kps_for(0.5, 0.6))


def test_accept_when_everything_passes():
    y, p = side_yaw()
    out = logic.decide([ok(), ok(0.6, y, p, "right")], ["front", "right"], [], S)
    assert out["decision"] == "accept" and out["match"] and out["liveness"]["active"] and out["reasons"] == []
    assert out["score"] == 0.8


def test_reject_low_score_front():
    y, p = side_yaw()
    out = logic.decide([ok(0.2), ok(0.6, y, p, "right")], ["front", "right"], [], S)
    assert out["decision"] == "reject" and not out["match"] and "frame0:no_match" in out["reasons"]


def test_turned_frame_uses_lower_threshold():
    y, p = side_yaw()
    assert logic.decide([ok(), ok(0.37, y, p, "right")], ["front", "right"], [], S)["decision"] == "accept"
    assert logic.decide([ok(), ok(0.30, y, p, "right")], ["front", "right"], [], S)["decision"] == "reject"


def test_reject_wrong_pose_even_with_good_score():
    out = logic.decide([ok(), ok()], ["front", "left"], [], S)
    assert out["decision"] == "reject" and not out["liveness"]["active"] and out["match"]


def test_reject_duplicates():
    y, p = side_yaw()
    out = logic.decide([ok(), ok(0.6, y, p, "right")], ["front", "right"], [(0, 1)], S)
    assert out["decision"] == "reject" and out["liveness"]["reasons"] == ["frame0_frame1:duplicate"]


def test_reject_missing_face():
    out = logic.decide([ok(), FrameResult(False, reasons=["no_face"])], ["front", "right"], [], S)
    assert out["decision"] == "reject" and "frame1:no_face" in out["reasons"]
