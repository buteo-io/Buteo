"""Start all ingest servers: Codec 8 TCP + OsmAnd HTTP.

Run with:
    python -m ingest.ingest
"""

from __future__ import annotations

import asyncio
import logging

import uvicorn
from tracker_core.custom_logger import configure_logging
from tracker_core.internal.appctx.config import AppConfig

from .codec8.codec8 import serve as serve_codec8
from .osmand.api import app as osmand_app

logger = logging.getLogger(__name__)


async def main() -> None:
    logger.info("ingest_servers_starting")
    osmand = uvicorn.Server(
        uvicorn.Config(
            osmand_app,
            host=AppConfig.ingest_host,
            port=AppConfig.ingest_osmand_port,
            # X-Forwarded-For only from FORWARDED_ALLOW_IPS (uvicorn default 127.0.0.1): it keys the per-IP rate limit.
            proxy_headers=True,
            access_log=False,
            log_config=None,
        ),
    )
    logger.info("osmand_listening", extra={"port": AppConfig.ingest_osmand_port})
    logger.info("codec8_listening", extra={"port": AppConfig.ingest_codec8_port})
    await asyncio.gather(serve_codec8(), osmand.serve())


if __name__ == "__main__":
    configure_logging(AppConfig.log_level, debug=AppConfig.debug)
    asyncio.run(main())
