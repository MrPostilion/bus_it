# Bus-It Firestore Schema (MVP 1)

Database: Cloud Firestore Native mode, `(default)`, location `africa-south1`. TypeScript shapes: `packages/shared/src/types/documents.ts` (authoritative; this doc explains ids, access, indexes, uniqueness, immutability and retention). Collection names: `Collections` / `Subcollections` constants.

**Conventions**

- `Timestamp` = Firestore Timestamp, UTC. Display in Africa/Lusaka. `businessDate`/`serviceDate` = `YYYY-MM-DD` in Africa/Lusaka.
- Money: `int` ngwee in `*Minor` fields, `currency: 'ZMW'`.
- Tenant-owned docs carry `operatorId: string` (ADR 0005). "Audited" = `createdAt, createdBy, updatedAt, updatedBy` (uid or `system:<job>`).
- **Writer**: "F" = Cloud Functions (Admin SDK) only. Clients write nothing directly (ADR 0004).
- **Reader** column describes the target security rules (Security Engineer implements them). "staff(op)" = signed-in user whose claim `operatorId` equals the doc's `operatorId` and whose role is listed. "platform" = PLATFORM_SUPER_ADMIN / PLATFORM_SUPPORT.
- TTL = Firestore TTL policy on the named field.

## 1. Mapping of the brief's 40 tables

| #   | Brief table               | Firestore location                                                                       | Notes                                 |
| --- | ------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------- |
| 1   | users                     | `users/{uid}`                                                                            |                                       |
| 2   | roles                     | code: `Role` + `ROLE_PERMISSIONS` (shared)                                               | static, versioned with code           |
| 3   | permissions               | code: `Permission` (shared)                                                              |                                       |
| 4   | user_roles                | custom claims `{role, operatorId, cv}` + `users.role` + `users.permissionGrants/Revokes` | one role per account                  |
| 5   | operators                 | `operators/{operatorId}`                                                                 |                                       |
| 6   | operator_employees        | `operatorEmployees/{uid}`                                                                |                                       |
| 7   | stations                  | `stations/{stationId}`                                                                   |                                       |
| 8   | cities                    | `cities/{cityId}`                                                                        |                                       |
| 9   | buses                     | `buses/{busId}`                                                                          |                                       |
| 10  | bus_seat_layouts          | `seatLayouts/{layoutId}`                                                                 |                                       |
| 11  | bus_seats                 | `seatLayouts.cells[]` (embedded)                                                         | ≤ 420 cells                           |
| 12  | routes                    | `routes/{routeId}`                                                                       |                                       |
| 13  | route_stops               | `routes.stops[]` + `routes.fares[]` (embedded)                                           | ≤ 30 stops                            |
| 14  | trips                     | `trips/{tripId}`                                                                         |                                       |
| 15  | trip_stops                | `trips.stops[]` (embedded snapshot with scheduled times)                                 |                                       |
| 16  | trip_crew                 | `trips.driverUid/conductorUid/crewUids` + `scheduleLocks`                                |                                       |
| 17  | trip_seats                | `trips/{tripId}/seats/{seatLabel}`                                                       | authoritative inventory               |
| 18  | seat_reservations         | `seatHolds/{holdId}`                                                                     |                                       |
| 19  | bookings                  | `bookings/{bookingId}`                                                                   |                                       |
| 20  | passengers                | `bookings.passengers[]` + passenger fields on `tickets`                                  | no reusable passenger entity in MVP 1 |
| 21  | tickets                   | `tickets/{ticketId}`                                                                     |                                       |
| 22  | boarding_events           | `trips/{tripId}/boardingEvents/{eventId}`                                                | collection-group queries for reports  |
| 23  | payments                  | `payments/{paymentId}`                                                                   |                                       |
| 24  | payment_attempts          | `payments/{paymentId}/attempts/{attemptId}`                                              |                                       |
| 25  | payment_webhooks          | `paymentWebhooks/{provider}__{eventId}`                                                  |                                       |
| 26  | refunds                   | `refunds/{refundId}`                                                                     |                                       |
| 27  | cashier_shifts            | `cashierShifts/{shiftId}`                                                                |                                       |
| 28  | gps_devices               | `devices/{deviceId}`                                                                     | crew phones now, trackers later       |
| 29  | gps_locations             | `tripLocations/{tripId}` + `tripLocations/{tripId}/history/{pointId}`                    |                                       |
| 30  | trip_events               | `trips/{tripId}/tripEvents/{eventId}`                                                    |                                       |
| 31  | parcels                   | `parcels/{parcelId}`                                                                     |                                       |
| 32  | parcel_tracking_events    | `parcels/{parcelId}/parcelEvents/{eventId}`                                              |                                       |
| 33  | parcel_collection_records | `parcelCollections/{parcelId}` (+ `parcelOtps/{parcelId}`)                               |                                       |
| 34  | commission_rules          | `commissionRules/{ruleId}`                                                               |                                       |
| 35  | financial_ledger_entries  | `ledgerEntries/{entryId}`                                                                |                                       |
| 36  | settlement_statements     | `settlementStatements/{statementId}`                                                     |                                       |
| 37  | notifications             | `notifications/{notificationId}` (+ `pushTokens`)                                        |                                       |
| 38  | audit_logs                | `auditLogs/{auditId}` (+ Cloud Logging locked bucket)                                    |                                       |
| 39  | idempotency_keys          | `idempotencyKeys/{hash}`                                                                 |                                       |
| 40  | outbox_events             | `outboxEvents/{eventId}`                                                                 |                                       |
| +   | (uniqueness constraints)  | `uniqueKeys/{kind}__{scope}__{value}`                                                    | ADR 0014                              |
| +   | (scheduling locks)        | `scheduleLocks/{BUS                                                                      | CREW}__{id}`                          | ADR 0019 |
| +   | (rate limiting)           | `rateLimits/{bucket}`                                                                    |                                       |
| +   | (aggregates)              | `dailyStats/{operatorId                                                                  | PLATFORM}__{date}`                    | derived  |
| +   | (support)                 | `supportCases/{caseId}`                                                                  | P2                                    |
| +   | (config)                  | `config/qrPublicKeys`, `config/platformSettings`                                         |                                       |

## 2. Collections

### users/{uid}

- **Fields:** uid string; role Role; operatorId string|null; status INVITED|ACTIVE|DEACTIVATED; displayName string; phoneE164 string|null; email string|null; claimsVersion int; permissionGrants Permission[]; permissionRevokes Permission[]; mfaEnrolled bool; lastSeenAt Timestamp|null; Audited.
- **Id:** Firebase Auth uid. Customers' docs are created lazily by `auth-getMyProfile`.
- **Read:** owner (self); platform; staff(op) OPERATOR_ADMIN/MANAGER for users of their operator. **Write:** F.
- **Indexes:** (operatorId ASC, role ASC, displayName ASC).
- **Retention:** account lifetime; on erasure request, anonymise (name → "Deleted user", phone/email null) but keep uid for financial/audit references.

### operators/{operatorId}

- **Fields:** id; name; tradingName|null; slug; registrationNumber (PACRA); tpin|null; roadServicePermitNumber|null; contactEmail; contactPhoneE164; physicalAddress; logoPath|null; status PENDING_APPROVAL|ACTIVE|SUSPENDED|DEACTIVATED; statusReason|null; approvedAt|null; approvedBy|null; activeCommissionRuleId|null; settings {bookingOpenDaysAhead int, onlineBookingCloseMinutes int, counterBookingCloseMinutes int, supportPhoneE164|null}; Audited.
- **Id:** auto-id. **Uniqueness:** `operatorSlug__global__*`, `operatorRegNo__global__*`.
- **Read:** public fields of ACTIVE operators are denormalised onto trips; doc readable by platform and staff(op). **Write:** F.
- **Indexes:** (status ASC, name ASC).
- **Retention:** never deleted (status DEACTIVATED).

### operatorEmployees/{uid}

- **Fields:** uid; operatorId; role; displayName; employeeNumber|null; phoneE164|null; email|null; homeStationId|null; status; deactivatedAt|null; deactivatedBy|null; deactivationReason|null; Audited.
- **Id:** uid (one operator per staff account). **Uniqueness:** `employeeNo__{operatorId}__*`.
- **Read:** platform; staff(op) all roles (crew need names for manifests). **Write:** F.
- **Indexes:** (operatorId ASC, status ASC, displayName ASC); (operatorId ASC, role ASC, status ASC).

### cities/{cityId}

- **Fields:** id (slug); name; province; countryCode; location GeoPoint; geohash; isPopular bool; status ACTIVE|INACTIVE; Audited.
- **Id:** lowercase slug (`lusaka`, `kapiri-mposhi`). **Read:** public. **Write:** F (`city:manage`).
- **Indexes:** (status ASC, name ASC); (isPopular ASC, name ASC).

### stations/{stationId}

- **Fields:** id; code; name; cityId; operatorId string|null (null = shared terminus); address; location GeoPoint; geohash; isBoardingPoint; isParcelCounter; status; Audited.
- **Id:** auto-id. **Uniqueness:** `stationCode__{operatorId|global}__{code}`.
- **Read:** public (names/locations appear on tickets). **Write:** F.
- **Indexes:** (cityId ASC, status ASC, name ASC); (operatorId ASC, status ASC, name ASC); (geohash ASC) single-field default.

### seatLayouts/{layoutId}

- **Fields:** id; operatorId; name; version int; previousLayoutId|null; decks 1–2; rows; columns; cells [{row, col, deck, type SEAT|AISLE|DRIVER|DOOR|TOILET|STAIRS|EMPTY, seatLabel|null, isEmergencyExit, isWindow}]; seatLabels string[]; seatCount int; inUse bool; status; Audited.
- **Id:** auto-id. **Immutability:** once `inUse` (set when a trip using it is published) the doc never changes; edits create a new doc with version+1.
- **Read:** staff(op); platform. (Public seat maps use trip seat docs, which carry row/col/deck.) **Write:** F.
- **Indexes:** (operatorId ASC, status ASC, name ASC).

### buses/{busId}

- **Fields:** id; operatorId; registrationNumber; fleetNumber; make; model; year|null; seatingCapacity (derived from layout); seatLayoutId; busType; amenities Amenity[]; status ACTIVE|MAINTENANCE|OUT_OF_SERVICE|RETIRED; defaultDriverUid|null; defaultConductorUid|null; photoPath|null; Audited.
- **Id:** auto-id. **Uniqueness:** `busReg__global__{plate}` (a plate is national), `fleetNo__{operatorId}__{fleetNo}`.
- **Read:** staff(op); platform. **Write:** F. **Indexes:** (operatorId ASC, status ASC, fleetNumber ASC).

### routes/{routeId}

- **Fields:** id; operatorId; code; name; originCityId; destinationCityId; stationIds string[] (denormalised distinct stop stations, for `array-contains`); stops [{stopId, seq, stationId, cityId, arrivalOffsetMinutes, departureOffsetMinutes, distanceFromOriginKm, allowBoarding, allowAlighting}]; distanceKm; durationMinutes; fares [{fromStopId, toStopId, amountMinor}]; currency; status; Audited.
- **Id:** auto-id. **Uniqueness:** `routeCode__{operatorId}__{code}`.
- **Read:** staff(op); platform. **Write:** F. **Indexes:** (operatorId ASC, status ASC, code ASC); (originCityId ASC, destinationCityId ASC, status ASC).

### trips/{tripId}

- **Fields:** id; operatorId; operatorName; operatorLogoPath|null; routeId; routeCode; originCityId; destinationCityId; busId|null; busRegistration|null; busType|null; amenities[]; seatLayoutId; seatCapacity; departureAt; arrivalEta; serviceDate; stops [RouteStop + stationName, cityName, scheduledArrivalAt, scheduledDepartureAt]; fares[] (snapshot); fromFareMinor; currency; driverUid|null; conductorUid|null; crewUids string[]; status TripStatus; isPublic bool; bookingOpensAt; bookingClosesAt; seatsAvailable int (approx.); seatsBooked int; searchKeys string[] (`{fromCityId}__{toCityId}__{serviceDate}` per bookable pair); offlineScanner {deviceId, uid, designatedAt, manifestVersion, manifestIssuedAt}|null; delayMinutes; departedAt|null; arrivedAt|null; completedAt|null; cancelledAt|null; cancelReason|null; Audited.
- **Id:** auto-id.
- **Read:** public when `isPublic` (SCHEDULED..ARRIVED) — contains no PII; staff(op) always; platform. **Write:** F.
- **Indexes (composite):**
  - (searchKeys ARRAY_CONTAINS, departureAt ASC) — customer search.
  - (operatorId ASC, serviceDate ASC, departureAt ASC) — dashboards, day view.
  - (operatorId ASC, status ASC, departureAt ASC).
  - (busId ASC, departureAt ASC) — overlap check (ADR 0019).
  - (crewUids ARRAY_CONTAINS, departureAt ASC) — crew trips + overlap check.
  - (status ASC, departureAt ASC) — platform trip monitoring, reminders.
- **Retention:** permanent.

### trips/{tripId}/seats/{seatLabel}

- **Fields:** tripId; operatorId; seatLabel; row; col; deck; status AVAILABLE|HELD|BOOKED|BLOCKED; holdId|null; holdExpiresAt|null; bookingId|null; ticketId|null; blockedReason|null; version int; updatedAt.
- **Id:** seat label (`12A`). Created in one batch on publish (≤ 100).
- **Read:** public if parent trip `isPublic` (rules `get()` the trip) — no PII; staff(op). **Write:** F, only inside inventory transactions.
- **Indexes:** (status ASC, holdExpiresAt ASC) collection-group — expired-hold sweeper. Single-field default otherwise.
- **Retention:** permanent with trip.

### trips/{tripId}/tripEvents/{eventId}

- **Fields:** tripId; operatorId; type STATUS_CHANGED|CREW_ASSIGNED|BUS_ASSIGNED|DELAY_REPORTED|OFFLINE_DEVICE_DESIGNATED|MANIFEST_DOWNLOADED|NOTE; fromStatus|null; toStatus|null; actorUid; deviceId|null; notes|null; data map; at.
- **Id:** auto-id. **Immutable.** **Read:** staff(op); platform. **Write:** F. **Indexes:** (at ASC) default.

### trips/{tripId}/boardingEvents/{eventId}

- **Fields:** id; tripId; operatorId; ticketId|null; result GREEN|AMBER|RED; reason BoardingReason; mode ONLINE|OFFLINE|MANUAL; scannedByUid; deviceId; stopId|null; scannedAt (device clock); receivedAt; deviceSeq int|null; syncConflict bool; conflictReason|null; note|null.
- **Id:** online: auto-id; offline: `{deviceId}_{deviceSeq}` (idempotent sync).
- **Immutable.** **Read:** staff(op) CONDUCTOR/DRIVER of the trip, managers; platform. **Write:** F.
- **Indexes:** (ticketId ASC, receivedAt ASC); collection-group (operatorId ASC, receivedAt DESC); (syncConflict ASC, receivedAt DESC).
- **Retention:** 2 years, then export to cold storage (configurable).

### scheduleLocks/{BUS|CREW}__{resourceId}

- **Fields:** resourceType; resourceId; operatorId; version; updatedAt. **Read/Write:** F only. Purpose: serialise scheduling per resource (ADR 0019).

### seatHolds/{holdId}

- **Fields:** id; operatorId; tripId; holderUid; channel ONLINE|COUNTER; seatLabels[]; boardingStopId; alightingStopId; status ACTIVE|CONVERTED|RELEASED|EXPIRED; createdAt; expiresAt; maxExpiresAt; extended bool; bookingId|null; releasedAt|null; releaseReason USER|EXPIRED|CONVERTED|TRIP_CANCELLED|null; ttlAt Timestamp (createdAt + 30 days).
- **Id:** auto-id (random, unguessable).
- **Read:** owner (`holderUid == auth.uid`); staff(op). **Write:** F.
- **Indexes:** (holderUid ASC, status ASC, expiresAt ASC) — active-hold limit; (status ASC, expiresAt ASC) — sweeper.
- **Retention:** TTL on `ttlAt` (30 days); bookings keep the holdId reference.

### bookings/{bookingId}

- **Fields:** id; operatorId; bookingReference; tripId; holdId; channel; customerUid|null; agentUid|null; cashierShiftId|null; contact {name, phoneE164, email|null}; passengers [{seatLabel, fullName, phoneE164|null, isChild}]; boardingStopId; alightingStopId; fromCityId; toCityId; departureAt; fareMinorPerSeat; subtotalMinor; bookingFeeMinor; totalMinor; currency; status PENDING_PAYMENT|CONFIRMED|PAYMENT_EXCEPTION|EXPIRED|CANCELLED|REFUNDED; paymentId|null; ticketIds[]; commissionRuleId|null; expiresAt; confirmedAt|null; cancelledAt|null; cancelReason|null; Audited.
- **Id:** auto-id. **Uniqueness:** `bookingRef__global__{ref}`.
- **Read:** owner (`customerUid == auth.uid`); staff(op) with booking:read roles; platform. **Write:** F.
- **Indexes:** (customerUid ASC, departureAt DESC); (operatorId ASC, tripId ASC, status ASC); (operatorId ASC, status ASC, createdAt DESC); (status ASC, expiresAt ASC) — expiry sweep; (cashierShiftId ASC, createdAt ASC).
- **Immutability:** amounts, passengers and trip fixed after creation; only status fields change.
- **Retention:** permanent (financial). PII anonymisation on lawful erasure after statutory period (open question).

### tickets/{ticketId}

- **Fields:** id; operatorId; ticketNumber; bookingId; bookingReference; operatorName; tripId; customerUid|null; contactPhoneE164; passengerName; seatLabel; fromCityName; toCityName; boardingStopId; boardingStationName; alightingStopId; departureAt; busRegistration|null; amountPaidMinor; currency; status ISSUED|BOARDED|USED|CANCELLED|REFUNDED|EXPIRED; qrToken; qrKid; boardedAt|null; boardingEventId|null; reprintCount; lastPrintedAt|null; Audited.
- **Id:** auto-id. **Uniqueness:** `ticketNo__global__{ticketNumber}`.
- **Read:** owner (`customerUid == auth.uid`); staff(op); platform. Retrieval by booking reference + verified phone goes through a callable. **Write:** F.
- **Indexes:** (customerUid ASC, departureAt DESC); (tripId ASC, status ASC, seatLabel ASC) — manifest; (operatorId ASC, departureAt DESC); (bookingId ASC).
- **Retention:** permanent.

### payments/{paymentId}

- **Fields:** id; operatorId; paymentReference; purpose BOOKING|PARCEL; bookingId|null; parcelId|null; method MOBILE_MONEY|CARD|CASH; provider; channel; amountMinor; currency; status INITIATED|PENDING|SUCCESSFUL|FAILED|EXPIRED|REFUND_PENDING|REFUNDED; payerMsisdn|null; initiatedByUid; cashierShiftId|null; providerTransactionId|null; failureReason|null; expiresAt; confirmedAt|null; confirmedVia WEBHOOK|STATUS_QUERY|COUNTER_CASH|null; refundedMinor; providerFeeMinor; isMock bool; refundReservedMinor? (amount of REQUESTED/APPROVED/PROCESSING refunds not yet completed; absent = 0); receivedAmountMinor?|null (amount the provider reported on verified success; refunds are capped at `receivedAmountMinor ?? amountMinor`); exceptionReason? SEATS_LOST|NOT_PAYABLE|DUPLICATE_PAYMENT|AMOUNT_MISMATCH|AMOUNT_UNVERIFIED|CURRENCY_MISMATCH; exceptionStatus? OPEN|RESOLVED; chargeRequestedAt?|null (last provider charge request; at most one per `CHARGE_RETRY_AFTER_MS`); Audited. All new fields are optional, so existing documents stay valid (ADR 0020).
- **Transitions (ADR 0020):** FAILED → SUCCESSFUL is allowed for a verified late success; EXPIRED → SUCCESSFUL as before. A verified success is never dropped: when it cannot confirm its booking/parcel it is recorded SUCCESSFUL with a GROSS_RECEIPT and an OPEN exception. `bookings.paymentId` / `parcels.paymentId` point at the live payment (one live payment per booking/parcel).
- **Id:** auto-id. **Uniqueness:** `paymentRef__global__{ref}`.
- **Read:** payer (`initiatedByUid == auth.uid`, limited fields via callable preferred); staff(op) payment:read roles; platform. **Write:** F.
- **Indexes:** (status ASC, createdAt ASC) — reconciliation; (operatorId ASC, status ASC, createdAt DESC); (bookingId ASC, createdAt DESC); (cashierShiftId ASC, createdAt ASC); (providerTransactionId ASC).
- **Immutability:** amount, currency, reference, purpose immutable; status only via `PAYMENT_TRANSITIONS`. **Retention:** permanent.

### payments/{paymentId}/attempts/{attemptId}

- **Fields:** paymentId; operatorId; action INITIATE|STATUS_QUERY|REFUND; provider; requestedAt; respondedAt|null; providerRequestId|null; outcome; httpStatus|null; errorCode|null; responseRedacted map|null; correlationId.
- **Immutable.** **Read:** platform, staff(op) OPERATOR_ADMIN. **Write:** F. **Retention:** permanent.

### paymentWebhooks/{provider}__{providerEventId}

- **Fields:** provider; providerEventId; paymentReference|null; receivedAt; signatureValid; payloadSha256; payloadRedacted map; processingStatus RECEIVED|PROCESSED|IGNORED|FAILED; processedAt|null; error|null; correlationId.
- **Id:** provider + provider event id → `create()` fails on duplicates (dedupe). Invalid-signature deliveries are logged, not stored.
- **Read:** platform. **Write:** F. **Indexes:** (processingStatus ASC, receivedAt ASC). **Retention:** permanent (financial evidence).

### refunds/{refundId}

- **Fields:** id; operatorId; paymentId; bookingId|null; parcelId|null; amountMinor; currency; reason; status REQUESTED|APPROVED|REJECTED|PROCESSING|COMPLETED|FAILED; requestedBy; approvedBy|null; approvedAt|null; providerRefundId|null; completedAt|null; failureReason|null; cashierShiftId?|null (shift drawer that paid a cash refund); Audited.
- **Transitions:** `REFUND_TRANSITIONS` — REQUESTED → APPROVED|REJECTED; APPROVED → PROCESSING|COMPLETED|FAILED; PROCESSING → COMPLETED|FAILED; COMPLETED, REJECTED, FAILED terminal.
- **Read:** staff(op) refund roles; platform. **Write:** F. **Indexes:** (operatorId ASC, status ASC, createdAt DESC); (status ASC, createdAt ASC). **Rule:** the amount is reserved on the payment (`refundReservedMinor`) when the refund is requested, in the same transaction; `refundedMinor + refundReservedMinor ≤ received amount` is checked on request and again at approval and completion. REJECTED/FAILED release the reservation; COMPLETED moves it to `refundedMinor`. **Retention:** permanent.

### cashierShifts/{shiftId}

- **Fields:** id; operatorId; agentUid; stationId; status OPEN|CLOSED|RECONCILED; openedAt; closedAt|null; openingFloatMinor; cashSalesMinor; mobileMoneySalesMinor; ticketsSold; parcelsRegistered; cashRefundsMinor? (cash refunds paid from this drawer; absent = 0; expected cash at close = float + cash sales − cash refunds); declaredCashMinor|null; varianceMinor|null; reconciledBy|null; reconciledAt|null; notes|null; Audited.
- **Uniqueness:** `openShift__{uid}__OPEN` created on open, deleted on close (one open shift per agent).
- **Read:** the agent (own); staff(op) managers; platform. **Write:** F (counters via `FieldValue.increment` inside sale transactions).
- **Indexes:** (operatorId ASC, openedAt DESC); (agentUid ASC, openedAt DESC). **Retention:** permanent.

### devices/{deviceId}

- **Fields:** id; operatorId; kind CREW_PHONE|COUNTER_TERMINAL|GPS_TRACKER; assignedUid|null; platform; appVersion; status; lastSeenAt|null; lastBatteryPct|null; Audited.
- **Id:** app-generated install UUID. **Read:** staff(op) managers; platform. **Write:** F. **Indexes:** (operatorId ASC, status ASC).

### tripLocations/{tripId} (latest fix)

- **Fields:** tripId; operatorId; deviceId; position GeoPoint; geohash; speedKph|null; headingDeg|null; accuracyM|null; batteryPct|null; recordedAt; receivedAt; tripStatus; isPublic; distanceRemainingKm|null; etaAt|null.
- **Id:** = tripId. **Read:** public when `isPublic`; staff(op); platform. **Write:** F.

### tripLocations/{tripId}/history/{deviceId}_{recordedAtMs}

- **Fields:** LocationFix fields + tripId; operatorId; deviceId; receivedAt; buffered bool; expiresAt.
- **Id:** deterministic → offline re-uploads dedupe. **Immutable.** **Read:** staff(op); platform. **Write:** F.
- **Indexes:** (recordedAt ASC) default; collection-group (operatorId ASC, recordedAt DESC).
- **Retention:** TTL `expiresAt` = recordedAt + 90 days (configurable).

### parcels/{parcelId}

- **Fields:** id; operatorId; trackingNumber; sender {name, phoneE164}; recipient {name, phoneE164}; originStationId; destinationStationId; originCityId; destinationCityId; description; weightGrams; dimensionsCm {length,width,height}|null; declaredValueMinor; chargeMinor; currency; paymentStatus UNPAID|PENDING|PAID|REFUNDED; paymentId|null; tripId|null; status ParcelStatus; handlingInstructions|null; photoPath|null; externalMerchantReference|null; labelToken; registeredByUid; registeredAtStationId; cashierShiftId|null; lastEventAt; lastStationId|null; collectedAt|null; Audited.
- **Id:** auto-id. **Uniqueness:** `parcelTrk__global__{trackingNumber}`.
- **Read:** staff(op) parcel roles and crew of `tripId`; platform. Public tracking only via `parcels-trackParcel`. **Write:** F; status only via `PARCEL_TRANSITIONS`.
- **Indexes:** (operatorId ASC, status ASC, lastEventAt DESC); (tripId ASC, status ASC); (operatorId ASC, destinationStationId ASC, status ASC); (externalMerchantReference ASC). **Retention:** permanent.

### parcels/{parcelId}/parcelEvents/{eventId}

- **Fields:** parcelId; operatorId; fromStatus|null; toStatus; action; at; stationId|null; location GeoPoint|null; employeeUid; tripId|null; deviceId|null; notes|null.
- **Immutable.** **Read:** staff(op); platform. **Write:** F. **Indexes:** (at ASC); collection-group (operatorId ASC, at DESC), (employeeUid ASC, at DESC).

### parcelCollections/{parcelId}

- **Fields:** parcelId; operatorId; collectorName; collectorIdType|null; collectorIdLast4|null; signaturePath|null; otpVerifiedAt; confirmedByUid; stationId; collectedAt.
- **Id:** = parcelId; `create()` makes a second collection impossible. **Immutable.** **Read:** staff(op); platform. **Write:** F. **Retention:** permanent.

### parcelOtps/{parcelId}

- **Fields:** parcelId; operatorId; otpHash (HMAC-SHA256 with secret pepper); issuedAt; expiresAt; attempts; lockedAt|null; consumedAt|null; sentToMasked; ttlAt.
- **Read/Write:** F only (never readable by any client). **Retention:** TTL on `expiresAt` + 7 days (field `ttlAt`).

### commissionRules/{ruleId}

- **Fields:** id; operatorId; version; ticketPercentBp; bookingFeeMinor; bookingFeeBorneBy CUSTOMER|OPERATOR; parcelPercentBp; parcelFixedFeeMinor; exempt; exemptRouteIds[]; effectiveFrom; effectiveTo|null; supersededBy|null; createdAt; createdBy; reason.
- **Immutable** except `effectiveTo`/`supersededBy` set once when superseded. **Resolution:** a sale uses the operator's rule effective at sale time (highest `version` with `effectiveFrom ≤ t` and no `effectiveTo` ≤ t); `operators.activeCommissionRuleId` is set when a rule takes effect and is only a fallback when the operator has no rule documents. No rule = no commission, the operator net is the whole fare. **Read:** platform; staff(op) OPERATOR_ADMIN/MANAGER. **Write:** F. **Indexes:** (operatorId ASC, effectiveFrom DESC). **Retention:** permanent.

### ledgerEntries/{entryId}

- **Fields:** id; operatorId; entryType GROSS_RECEIPT|PLATFORM_COMMISSION|BOOKING_FEE|PROVIDER_FEE|OPERATOR_NET|REFUND|COMMISSION_REVERSAL|ADJUSTMENT|SETTLEMENT; direction CREDIT|DEBIT; amountMinor (≥ 0); currency; sourceType PAYMENT|REFUND|ADJUSTMENT|SETTLEMENT; sourceId; paymentId|null; bookingId|null; parcelId|null; commissionRuleId|null; channel|null; paymentMethod|null; businessDate; reversesEntryId|null; occurredAt; createdAt; createdBy; correlationId.
- **Per payment (ADR 0020):** GROSS_RECEIPT CREDIT when money is verified received (also for exceptions); on a confirmed sale BOOKING_FEE CREDIT, PLATFORM_COMMISSION DEBIT and OPERATOR_NET CREDIT (OPERATOR_NET is written even without a rule; parcels use the parcel commission terms). A refund writes REFUND DEBIT (`sourceType REFUND`, `sourceId` = refund id) plus pro-rata reversals of the original split — BOOKING_FEE DEBIT, COMMISSION_REVERSAL CREDIT, OPERATOR_NET DEBIT, each with `reversesEntryId` — computed on the cumulative refunded amount so partial refunds reverse each component exactly once (a 1-ngwee rounding correction may appear in the opposite direction).
- **Append-only:** created with `create()`, never updated/deleted; corrections are reversing entries. **Read:** platform; staff(op) OPERATOR_ADMIN (via reports). **Write:** F.
- **Indexes:** (operatorId ASC, businessDate ASC, entryType ASC); (sourceType ASC, sourceId ASC); (businessDate ASC, entryType ASC). **Retention:** permanent, never TTL.

### settlementStatements/{statementId}

- **Fields:** id; operatorId; periodStart; periodEnd (dates); grossMinor; commissionMinor; bookingFeesMinor; providerFeesMinor; refundsMinor; netPayableMinor; currency; entryCount; status DRAFT|ISSUED|CONFIRMED|DISPUTED; confirmedBy|null; confirmedAt|null; externalPaymentReference|null; csvPath|null; notes|null; Audited.
- **Id:** `{operatorId}__{periodStart}__{periodEnd}` (one per operator per period). Figures immutable after ISSUED. Figures are signed ledger totals (credits positive, debits negative, so `commissionMinor`, `refundsMinor` and `providerFeesMinor` are ≤ 0); `commissionMinor` is net of COMMISSION_REVERSAL. `netPayableMinor = grossMinor − bookingFeesMinor + commissionMinor + refundsMinor + providerFeesMinor`, i.e. received minus fees, commission, refunds and provider fees (ADR 0020). A period must end before today (Africa/Lusaka) and may not overlap another ISSUED/CONFIRMED statement of the operator; confirmation recomputes the totals and refuses a stale statement. **Read:** platform; staff(op) OPERATOR_ADMIN. **Write:** F. **Retention:** permanent.

### notifications/{notificationId}

- **Fields:** id; operatorId|null; template; channel PUSH|SMS|WHATSAPP|EMAIL; recipientUid|null; recipientPhoneE164|null; variables map<string,string>; status PENDING|SENT|DELIVERED|FAILED|CANCELLED; attempts; nextAttemptAt|null; lastAttemptAt|null; providerMessageId|null; error|null; sourceEventId; createdAt; expiresAt.
- **Id:** `{sourceEventId}__{channel}__{recipientKey}` (idempotent dispatch). **Read:** platform; recipient (own, PUSH/inbox). **Write:** F. **Indexes:** (status ASC, nextAttemptAt ASC); (recipientUid ASC, createdAt DESC). **Retention:** TTL `expiresAt` = 180 days.

### pushTokens/{sha256(token)}

- **Fields:** uid; token; platform; deviceId|null; updatedAt; ttlAt. **Read/Write:** F. **Indexes:** (uid ASC). **Retention:** delete on FCM `unregistered` error; TTL 270 days since update.

### auditLogs/{auditId}

- **Fields:** id; at; actorUid; actorRole (Role|'SYSTEM'); actorOperatorId|null; operatorId|null; crossTenant bool; action (`<module>.<verb>`); resourceType; resourceId; before map|null (redacted); after map|null (redacted); reason|null; correlationId; appCheckVerified.
- **Append-only** (`create()`), mirrored to Cloud Logging locked bucket. **Read:** platform (AUDIT_READ); OPERATOR_ADMIN for own operator via `audit-queryAuditLogs`. **Write:** F.
- **Indexes:** (operatorId ASC, at DESC); (actorUid ASC, at DESC); (resourceType ASC, resourceId ASC, at DESC); (crossTenant ASC, at DESC); (action ASC, at DESC). **Retention:** permanent in Firestore (min. 7 years target); log bucket lock per Security.

### idempotencyKeys/{sha256(uid|scope|key)}

- **Fields:** scope; uid; requestSha256; status IN_PROGRESS|COMPLETED|FAILED; response any; errorCode|null; createdAt; completedAt|null; expiresAt. **Read/Write:** F only. **Retention:** TTL `expiresAt` (24 h).

### outboxEvents/{eventId}

- **Fields:** id; type OutboxEventType; operatorId|null; aggregateType; aggregateId; payload map; status PENDING|PROCESSED|FAILED; attempts; createdAt; processedAt|null; lastError|null; correlationId; expiresAt.
- **Read/Write:** F only. **Indexes:** (status ASC, createdAt ASC). **Retention:** TTL `expiresAt` = 30 days after processing (FAILED events have expiresAt null → kept).

### uniqueKeys/{kind}**{scope}**{value}

- **Fields:** kind; scope; value; ownerCollection; ownerId; operatorId|null; createdAt. **Read/Write:** F only. ADR 0014.

### rateLimits/{bucketKey}

- **Fields:** windowStart; count; expiresAt. Keys e.g. `trackParcel__ip__{hash}`, `otp__{parcelId}`. **Read/Write:** F only. **Retention:** TTL `expiresAt`.

### dailyStats/{operatorId|PLATFORM}__{businessDate}

- **Fields:** operatorId; businessDate; ticketsSold; ticketRevenueMinor; parcelRevenueMinor; cashMinor; digitalMinor; commissionMinor; refundsMinor; onlineBookings; counterBookings; parcelsRegistered; paymentsSuccessful; paymentsFailed; updatedAt.
- **Derived** (outbox increments; nightly rebuild from ledger corrects drift). **Read:** staff(op) report roles; platform. **Write:** F. **Indexes:** (operatorId ASC, businessDate ASC).

### supportCases/{caseId} (P2)

- **Fields:** id; operatorId|null; subject; status OPEN|IN_PROGRESS|RESOLVED|CLOSED; relatedType; relatedId|null; assignedTo|null; notes [{at, by, text}]; Audited. **Read/Write:** platform via callables.

### config/qrPublicKeys, config/platformSettings

- `qrPublicKeys`: activeKid; keys [{kid, algorithm 'Ed25519', publicKey, status ACTIVE|VERIFY_ONLY|REVOKED, activatedAt}]; updatedAt. **Read:** any signed-in staff. **Write:** F / ops key-rotation script.
- `platformSettings`: appName (default "Bus-It"); seatHoldMinutes (10); maxSeatsPerBooking (6); maxActiveHoldsPerUser (2); enabledPaymentProviders[]; updatedAt; updatedBy. **Read:** public. **Write:** F (platform).

## 3. Index file

`firestore.indexes.json` is intentionally empty in the skeleton. Each module owner adds the composite indexes listed above for their collections in the same change that introduces the query, and runs the query against the emulator (which logs missing indexes).

## 4. TTL policies to enable (DevOps)

`seatHolds.ttlAt`, `idempotencyKeys.expiresAt`, `outboxEvents.expiresAt`, `history.expiresAt` (collection group), `parcelOtps.ttlAt`, `rateLimits.expiresAt`, `notifications.expiresAt`, `pushTokens.ttlAt`. Never on financial, audit, booking, ticket or parcel collections.

## 5. Field-level rules worth repeating

- Every `Audited` document carries `schemaVersion` (int, 1 at launch) for future migrations.

- No PII in: trip seat docs, `tripLocations`, QR payloads, `paymentWebhooks.payloadRedacted`, logs, public tracking responses.
- Snapshots: trips copy route stops/fares and bus data; tickets copy names/stations/amounts so later edits never change issued tickets.
- `seatHolds` uses `ttlAt` (not `expiresAt`) for TTL because `expiresAt` is the 10-minute business expiry.
