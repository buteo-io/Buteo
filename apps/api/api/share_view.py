"""What a Share link reveals: the privacy rules, with no database and no HTTP.

``ShareView.at(link, now)`` fixes the effective time window once (Trip bounds, share range,
delay cutoff). Given the rows the caller loaded, the view decides what is shared and visible
by then, and blurs positions. ``can_serve`` is the selection / spot rule for owners;
``media_visible`` is the time rule every medium must also pass. Loading the rows and shaping
the response live in :mod:`api.routers.public_share`.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING

from tracker_core.store.models import OvernightSpot, Place, ShareLink
from tracker_core.timeutil import DAY_START, align_tz, solar_date, trip_end

if TYPE_CHECKING:
    from .media_utils import Media, MediaOwner


def _degrade_coordinate(coord: float, meters: int, lat: float | None = None) -> float:
    """Snap a coordinate to an N-meter grid (0 = untouched). Longitude scales by ``lat``."""
    if meters == 0:
        return coord
    degrees_per_meter = 1 / (111320 * math.cos(math.radians(lat))) if lat is not None else 1 / 111320
    degrees = meters * degrees_per_meter
    return round(coord / degrees) * degrees


def _effective_share_window(link: ShareLink, now_utc: datetime) -> tuple[datetime, datetime, bool]:
    """Clamp effective share window to trip bounds + delay cutoff.

    Also returns ``ongoing``: true while the end still trails now - delay, i.e. neither the Trip end
    nor the share end cut it, so more track can still appear.
    """
    trip = link.trip
    cutoff = now_utc - timedelta(hours=link.delay_hours)
    trip_start = trip.started_at

    start = trip_start
    if link.share_started_at is not None:
        start = max(trip_start, align_tz(link.share_started_at, trip_start))

    end = trip_end(trip, now_utc)
    if link.share_ended_at is not None:
        end = min(end, align_tz(link.share_ended_at, end))

    if link.delay_hours > 0:
        end = min(end, align_tz(cutoff, end))

    ongoing = all(align_tz(b, cutoff) > cutoff for b in (trip.ended_at, link.share_ended_at) if b is not None)
    return start, end, ongoing


def photo_day(media: Media, lon: float) -> date:
    """Local day of the Capture time (upload time if unknown); days start at ``DAY_START``.

    ``lon`` is the unblurred parent longitude; only the derived date leaves the server.
    """
    return solar_date((media.taken_at or media.created_at) - DAY_START, lon)


@dataclass(frozen=True)
class ShareView:
    """What a share link may reveal at one moment."""

    link: ShareLink
    start: datetime
    end: datetime
    ongoing: bool

    @classmethod
    def at(cls, link: ShareLink, now: datetime) -> ShareView:
        """``link`` (with its Trip and selections loaded) as seen at ``now``."""
        return cls(link, *_effective_share_window(link, now))

    def blur(self, lon: float, lat: float) -> tuple[float, float]:
        meters = self.link.blur_meters
        return _degrade_coordinate(lon, meters, lat=lat), _degrade_coordinate(lat, meters)

    def _shared_places(self) -> list[Place]:
        return self.link.trip.places if self.link.include_all else self.link.selected_places

    def _shared_spots(self) -> list[OvernightSpot]:
        return self.link.trip.overnight_spots if self.link.include_all else self.link.selected_overnight_spots

    def can_serve(self, owner: MediaOwner) -> bool:
        """Shared place, or shared spot whose last stay is not after the window end.

        Shared means selected, or on the Trip with ``include_all``.
        Not the whole rule: media must also pass ``media_visible``, and ``visible_places`` hides Places
        without visible media.
        """
        if isinstance(owner, Place):
            return any(p.id == owner.id for p in self._shared_places())
        if not any(s.id == owner.id for s in self._shared_spots()):
            return False
        return owner.last_stay_at is None or self._not_after_end(owner.last_stay_at)

    def _not_after_end(self, at: datetime) -> bool:
        return align_tz(at, self.end) <= self.end

    def media_visible(self, media: Media) -> bool:
        """Capture time (upload time if unknown) is not after the window end."""
        return self._not_after_end(media.taken_at or media.created_at)

    def places(self) -> list[Place]:
        """Shared Places this link may serve; load their media for :meth:`visible_places`."""
        return [p for p in self._shared_places() if self.can_serve(p)]

    def spots(self) -> list[OvernightSpot]:
        """Shared Overnight spots this link may serve; load their media for :meth:`visible_spots`."""
        return [s for s in self._shared_spots() if self.can_serve(s)]

    def visible_places(self, media_by_place: dict[int, list[Media]]) -> list[tuple[Place, list[Media]]]:
        """Places to show, each with its visible media, from all media per Place id."""
        out = []
        for place in self.places():
            all_media = media_by_place.get(place.id, [])
            shown = [m for m in all_media if self.media_visible(m)]
            # A Place appears with its first visible medium; one without media by its own age.
            if shown if all_media else self._not_after_end(place.created_at):
                out.append((place, shown))
        return out

    def visible_spots(self, media_by_spot: dict[int, list[Media]]) -> list[tuple[OvernightSpot, list[Media]]]:
        """Spots to show, each with its visible media, from all media per spot id."""
        return [(s, [m for m in media_by_spot.get(s.id, []) if self.media_visible(m)]) for s in self.spots()]
