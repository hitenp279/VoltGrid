/**
 * Shared PostgreSQL transaction helpers for station bay counters and queue state synchronization.
 */

async function syncStationSlotCounts(client, stationId) {
  const res = await client.query(
    `UPDATE stations
     SET available_slots = (
           SELECT COUNT(*)::int FROM station_slots
           WHERE station_id = $1 AND status = 'AVAILABLE'
         ),
         occupied_slots = (
           SELECT COUNT(*)::int FROM station_slots
           WHERE station_id = $1 AND status = 'OCCUPIED'
         ),
         maintenance_slots = (
           SELECT COUNT(*)::int FROM station_slots
           WHERE station_id = $1 AND status = 'MAINTENANCE'
         ),
         total_slots = (
           SELECT COUNT(*)::int FROM station_slots
           WHERE station_id = $1
         ),
         updated_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [stationId]
  );
  return res.rows[0] || null;
}

function deriveQueueStatus(priority, throttled = false) {
  if (throttled) return 'THROTTLED (GRID RELIEF)';
  return priority === 'URGENT' ? 'FAST CHARGING' : 'CHARGING';
}

module.exports = {
  syncStationSlotCounts,
  deriveQueueStatus
};
