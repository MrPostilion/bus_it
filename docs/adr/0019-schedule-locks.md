# ADR 0019: Schedule-conflict prevention with per-resource locks

**Status:** Accepted

## Context

Brief §7: prevent overlapping assignments of the same bus or crew member. Firestore transactions lock documents they read but not "phantom" documents a range query might later match.

## Decision

Any change that assigns a bus or crew member to a trip (create, bulk create, reschedule, reassign) runs in a transaction that first reads and then writes `scheduleLocks/BUS__{busId}` and `scheduleLocks/CREW__{uid}` (version++), serialising all scheduling for that resource. Inside the same transaction it queries non-cancelled trips for that resource with `departureAt` in `[newStart - 48 h, newEnd)` and rejects overlaps of `[departureAt, arrivalEta + turnaround]` (turnaround default 60 min) with BUS_SCHEDULE_CONFLICT / CREW_SCHEDULE_CONFLICT. Indexes: `trips(busId, departureAt)` and `trips(crewUids array-contains, departureAt)`.

## Consequences

- Scheduling for one bus/crew member is serialised (fine: low frequency). Bulk creation checks each date and reports conflicts per date without failing the others.
