"""Tests for settings validation."""

from __future__ import annotations

import pytest
from pydantic import ValidationError
from tracker_core.internal.appctx.config import Settings


@pytest.mark.parametrize(
    "secret",
    ["replace-me-with-output-of-openssl-rand-hex-32", "  REPLACE-ME-with-some-other-long-placeholder-text "],
)
def test_jwt_secret_rejects_env_example_placeholder(secret: str) -> None:
    with pytest.raises(ValidationError, match="known-default"):
        Settings(jwt_secret=secret)


def test_jwt_secret_accepts_random_value() -> None:
    assert Settings(jwt_secret="a" * 64).jwt_secret == "a" * 64
