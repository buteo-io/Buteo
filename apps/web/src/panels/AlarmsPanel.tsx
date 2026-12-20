export function AlarmsPanel() {
  return (
    <div
      style={{
        padding: "2rem 1.5rem",
        textAlign: "center",
        color: "var(--text-muted, #888)",
      }}
    >
      <p style={{ fontSize: "1.5rem", marginBottom: "0.5rem" }}>🔔</p>
      <p style={{ fontWeight: 600, marginBottom: "0.25rem" }}>
        Alarms — coming soon
      </p>
      <p style={{ fontSize: "0.875rem" }}>
        Geofence, motion, and power alerts will appear here.
      </p>
    </div>
  );
}
