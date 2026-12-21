from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from ingest.codec8 import codec8
from ingest.codec8.codec8 import (
    MAX_FRAME_PAYLOAD,
    AvlRecord,
    encode_codec8_packet,
    encode_imei,
    handle_client,
    parse_avl_packet,
    parse_imei,
    read_packet,
)
from sqlalchemy import select
from tracker_core.store.models import Position
from tracker_core.store.tenant_db_manager import tenant_db_manager

from .conftest import Account


def test_imei_roundtrip():
    raw = encode_imei("123456789012345")
    assert parse_imei(raw) == "123456789012345"


def test_codec8_roundtrip():
    rec = AvlRecord(
        timestamp=datetime(2025, 1, 2, 3, 4, 5, tzinfo=UTC),
        priority=1,
        lon=13.405,
        lat=52.52,
        altitude=42,
        angle=180,
        sats=9,
        speed=55,
        event_io_id=0,
    )
    frame = encode_codec8_packet([rec, rec])
    pkt = parse_avl_packet(frame)
    assert pkt.codec == 0x08
    assert len(pkt.records) == 2
    p = pkt.records[0]
    assert p.priority == 1
    assert round(p.lon, 4) == 13.405
    assert round(p.lat, 4) == 52.52
    assert p.altitude == 42
    assert p.angle == 180
    assert p.sats == 9
    assert p.speed == 55
    assert p.timestamp == rec.timestamp


def test_oversize_data_len_is_rejected():
    """Refuse a frame whose advertised data length exceeds MAX_FRAME_PAYLOAD.

    Without this guard a peer that sends `00000000 FFFFFFFF` would force the
    server into a ~4 GiB allocation per connection (real DoS vector against
    the public-facing TCP ingest).
    """
    bogus = b"\x00\x00\x00\x00" + b"\xff\xff\xff\xff" + b"\x00" * 12
    with pytest.raises(ValueError, match="data length"):
        parse_avl_packet(bogus)


def test_zero_data_len_is_rejected():
    bogus = b"\x00\x00\x00\x00" + b"\x00\x00\x00\x00" + b"\x00" * 4
    with pytest.raises(ValueError, match="data length"):
        parse_avl_packet(bogus)


async def test_read_packet_refuses_oversize_length():
    """Streaming reader applies the same cap before the second readexactly."""
    head = b"\x00\x00\x00\x00" + (MAX_FRAME_PAYLOAD + 1).to_bytes(4, "big")
    reader = asyncio.StreamReader()
    reader.feed_data(head)
    reader.feed_eof()
    with pytest.raises(ValueError, match="oversize"):
        await read_packet(reader)


async def test_read_packet_refuses_bad_preamble():
    head = b"\x01\x02\x03\x04" + (16).to_bytes(4, "big")
    reader = asyncio.StreamReader()
    reader.feed_data(head)
    reader.feed_eof()
    with pytest.raises(ValueError, match="preamble"):
        await read_packet(reader)


def test_reference_frame():
    # Reference Codec 8 frame from Teltonika docs (single record).
    hex_ = (
        "000000000000003608010000016B40D8EA30010000000000000000000000000000000105"
        "021503010101425E0F01F10000601A014E0000000000000000010000C7CF"
    )
    frame = bytes.fromhex(hex_)
    pkt = parse_avl_packet(frame)
    assert pkt.codec == 0x08
    assert len(pkt.records) == 1
    r = pkt.records[0]
    # The reference frame has lat/lon both 0, alt 0.
    assert r.lon == 0.0
    assert r.lat == 0.0
    assert r.priority == 1


# ---------------- handle_client: handshake + ACK ----------------


class _FakeWriter:
    """Collects everything the server writes back to the device."""

    def __init__(self) -> None:
        self.sent = bytearray()

    def write(self, data: bytes) -> None:
        self.sent += data

    async def drain(self) -> None:
        pass

    def get_extra_info(self, _name: str) -> str:
        return "test-peer"

    def close(self) -> None:
        pass

    async def wait_closed(self) -> None:
        pass


async def _run_session(imei: str, *packets: bytes) -> bytes:
    reader = asyncio.StreamReader()
    reader.feed_data(encode_imei(imei) + b"".join(packets))
    reader.feed_eof()
    writer = _FakeWriter()
    await handle_client(reader, writer)
    return bytes(writer.sent)


def _record(ts: datetime, lat: float = 52.52, lon: float = 13.405) -> AvlRecord:
    return AvlRecord(
        timestamp=ts,
        priority=1,
        lon=lon,
        lat=lat,
        altitude=42,
        angle=0,
        sats=7,
        speed=30,
        event_io_id=0,
    )


async def test_handshake_accepts_known_device_and_acks_record_count(account: Account):
    ts = datetime(2025, 1, 2, 3, 4, 5, tzinfo=UTC)
    pkt1 = encode_codec8_packet([_record(ts), _record(ts + timedelta(seconds=30))])
    pkt2 = encode_codec8_packet([_record(ts + timedelta(seconds=60))])

    sent = await _run_session(account.device_imei, pkt1, pkt2)

    assert sent == b"\x01" + (2).to_bytes(4, "big") + (1).to_bytes(4, "big")
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        rows = (await s.scalars(select(Position).where(Position.device_id == account.device_id))).all()
    assert len(rows) == 3


async def test_resent_packet_is_acked_but_not_stored_twice(account: Account):
    ts = datetime(2025, 1, 2, 3, 4, 5, tzinfo=UTC)
    pkt = encode_codec8_packet([_record(ts), _record(ts + timedelta(seconds=30))])

    # Same packet twice, as a device does when our first ACK got lost.
    sent = await _run_session(account.device_imei, pkt, pkt)

    assert sent == b"\x01" + (2).to_bytes(4, "big") * 2
    async with tenant_db_manager.get_tenant_session(account.tenant_id) as s:
        rows = (await s.scalars(select(Position).where(Position.device_id == account.device_id))).all()
    assert len(rows) == 2


async def test_storage_error_sends_no_ack(account: Account, monkeypatch: pytest.MonkeyPatch):
    async def boom(*_args: object) -> int:
        raise RuntimeError("db down")

    monkeypatch.setattr(codec8, "ingest_fixes", boom)
    sent = await _run_session(account.device_imei, encode_codec8_packet([_record(datetime.now(tz=UTC))]))
    assert sent == b"\x01"  # handshake only; device keeps the batch and resends


async def test_handshake_rejects_unknown_imei():
    sent = await _run_session("999999999999999")
    assert sent == b"\x00"


async def test_handshake_rejects_routed_imei_without_device_row(orphan_imei: str):
    sent = await _run_session(orphan_imei)
    assert sent == b"\x00"


async def test_handshake_rejects_revoked_device(revoked_account: Account):
    sent = await _run_session(revoked_account.device_imei, encode_codec8_packet([_record(datetime.now(tz=UTC))]))
    assert sent == b"\x00"
