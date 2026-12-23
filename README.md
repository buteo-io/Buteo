<div align="center">

<img src="apps/web/public/buteo-eagle-logo-lg.svg" alt="Buteo" width="200" />

# Buteo

### Know where it is. Remember where it's been.

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](LICENSE)

</div>

---

Buteo is a **privacy-first, self-hosted travel log and live location companion**. It effortlessly transforms your raw GPS tracking data into beautifully organized trips, overnight stays, custom places, and rich media-filled travel memories.

Built specifically for adventurers, road-trippers, and vanlifers—not fleet managers. Buteo is designed to help you **remember the journey**, not just monitor assets.

---

## ✨ Key Highlights

- 🗺️ **Stunning Live Map**: See your vehicle or device's current position instantly on a responsive, high-performance map interface.
- 🛣️ **Trips from Raw GPS**: Define a trip by date range and Buteo builds the track, distance and stats from your raw GPS stream.
- 🏕️ **Automatic Overnight Spot Detection**: Smart algorithms automatically detect, bundle, and merge overnight stays with precise multi-night counters.
- 📍 **Personal Points of Interest (POIs)**: Bookmark your favorite campsites, water sources, viewpoints, and hidden gems with custom categories and rich descriptions.
- 📸 **Visual Travel Journal**: Attach photos, videos, and journal notes directly to your trips, overnight spots, and custom places.
- 📱 **Bring Your Own Device (BYOD)**: Native support for robust hardware GPS trackers (e.g., Teltonika) or free smartphone tracking apps (Traccar Client, OwnTracks).
- 🔒 **Privacy Redacted Sharing**: Create beautiful public share links with customizable real-time delay offsets and location blurring corridors to keep your exact current whereabouts private.
- 🐳 **Self-Hosted Simplicity**: Packaged beautifully with Docker Compose. Zero telemetry, zero subscriptions, and complete ownership of your location history.

---

## 📱 Mobile Experience

Buteo is designed to be mobile-first. Since it is a **Progressive Web App (PWA)**, you can install it directly onto your iOS or Android home screen for a seamless, full-screen mapping experience without needing an app store.

👉 **[View the PWA Installation Guide](docs/pwa_installation.md)**

---

## Why Buteo?

### Built for travelers, not truck fleets.

Most GPS tracking applications are cold, clinical, corporate fleet dashboards designed to spy on delivery drivers. They are bloated, expensive, and require locked-down proprietary hardware that bills you high monthly subscription fees.

**Buteo is a breath of fresh air.**

- **Complete Hardware Freedom:** Use highly durable, industry-standard professional vehicle trackers (like the Teltonika FMC920, available for ~40-60€) or just convert an old smartphone using open-source utilities. No vendor lock-in, ever.
- **Warm & Nostalgic Design:** A clean, adventure-focused design language that feels like an elegant physical travel journal rather than an asset tracking tool.
- **Uncompromising Location Privacy:** Your exact coordinate data remains strictly on your own hardware. Your home base, wild camping spots, and daily patterns are safe from corporate data brokers.
- **Sensible Automation:** No clunky manual logs or over-promised AI. Overnight stops are detected automatically; you stay in control of trips, places and what you share.

---

## 🚀 Quick Start (Up in 5 Minutes)

### 1. Clone Buteo
```bash
git clone https://github.com/buteo-io/Buteo.git
cd Buteo
```

### 2. Configure Environment
Copy the example configuration to kickstart your environment:
```bash
cp .env.example .env
```
Set `JWT_SECRET` (generate with `openssl rand -hex 32`; compose refuses to start without it) and `DATA_DIR` in the `.env` file (SQLite is the supported database).

The compose file attaches to an external Docker network named `proxy` (shared with Traefik). Create it once if it does not exist:
```bash
docker network create proxy
```

### 3. Launch the Stack
```bash
docker compose up -d --build
```
The one-shot `migrate` service sets up the databases before the API and ingest start. Your Buteo instance is now running! Navigate to **http://localhost:5124** (`FRONTEND_PORT`) in your web browser or the domain you've linked it to with your reverse-proxy.

### 4. Provision Your Account
Create your first user account via the CLI manager:
```bash
docker compose run --rm api python -m tracker_core.cli.manage create-user \
  --email you@example.com --password "your-secure-password"
```

### 5. Register Your Tracker
Add your tracking device to your account:
```bash
docker compose run --rm api python -m tracker_core.cli.manage create-device \
  --email you@example.com --imei 123456789012345 --name "Our Camper"
```

### 6. Optional: Name Photo Places After Sights
Places created from uploaded trip photos are named after the nearest Town. To name them after a nearby sight instead (beach, historic site, castle, bridge, fort, church, monastery, museum, park, viewpoint, waterfall, peak…), import the POI data once:
```bash
docker compose run --rm api python -m tracker_core.cli.manage import-pois
```
It downloads the GeoNames world dump (about 400 MB, takes about a minute), keeps only the POIs (about 260,000, 17 MB) in `DATA_DIR/pois.db` and deletes the download. A new Place gets the name of the nearest POI within 1 km, else the nearest Town within 15 km, else "Photo". Re-run the command to refresh the data. Details: [Updating Town and POI Data](docs/deployment.md#updating-town-and-poi-data).

---

## 📸 App Walkthrough

<div align="center">
  <p align="center">
    <b>Interactive Trip Overview</b><br>
    <i>Explore driving tracks, trip statistics, and automatic overnight detection in one responsive interface.</i>
  </p>
  <img src="docs/screenshots/trip_overview.png" alt="Trip Overview" width="90%" style="border-radius: 8px; margin-bottom: 20px; box-shadow: 0 4px 12px rgba(0,0,0,0.15);" />
  
  <br><br>
  
  <p align="center">
    <b>Rich Places & Travel Journal Memories</b><br>
    <i>Save favorite wild camping spots, viewpoints, or resources and link them with photos, media files, and rich travel log notes.</i>
  </p>
  <img src="docs/screenshots/detailed_poi.png" alt="Detailed POI" width="90%" style="border-radius: 8px; box-shadow: 0 4px 12px rgba(0,0,0,0.15);" />
</div>

---

## 🗺️ Roadmap

We are active travelers and engineers building Buteo in the open. 

- [x] Responsive PWA (Progressive Web App) support for seamless mobile mapping ([Installation Guide](docs/pwa_installation.md))
- [x] Multi-night overnight clustering and database cascades
- [x] GPX and CSV trip exports
- [ ] Offline-first maps for remote backcountry exploration
- [ ] Multi-day storytelling logs automatically combining photos and telemetry
- [ ] Native iOS & Android companion applications

[Explore our full interactive roadmap →](https://github.com/orgs/buteo-io/projects)

---

## 🤝 Contributing & Community

Whether you're a developer, designer, copywriter, or outdoor enthusiast, we'd love your help making Buteo the best travel log in the world!

### Local Development Flow
```bash
# Run local developer stack
docker compose up -d --build

# Run tests (needs DATA_DIR and JWT_SECRET, see CONTRIBUTING.md)
pytest apps/api

# Lint
ruff check --config packages/core/pyproject.toml apps/api apps/ingest packages/core
```

### Join Us
* 🐛 **Found a bug?** Open a GitHub Issue.
* 💡 **Have a feature idea?** Jump into GitHub Discussions.
* 🔧 **Want to code?** Check out [CONTRIBUTING.md](CONTRIBUTING.md) and submit a Pull Request!

---

## 📄 License

Buteo is licensed under the **GNU Affero General Public License v3 (AGPL-3.0)**. Check out [LICENSE](LICENSE) for details.

- Self-host completely free for personal use.
- Commercial licensing and custom configurations are available upon request.
- *Buteo is provided with absolutely no warranty. Adventure safely and responsibly.*

---

## 🔗 Project Resources

- 🌐 **Official Website**: [https://getbuteo.com](https://getbuteo.com) *(coming soon)*
- 📖 **Technical Architecture**: [docs/README.md](docs/README.md)

---

<div align="center">

**Built with ❤️ by vanlife travelers, for adventurers everywhere.**

</div>
