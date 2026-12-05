/**
 * Allowed status transitions. Services MUST call assertTransition before changing a status;
 * same-status "transitions" are treated as idempotent no-ops by callers, not as valid moves.
 */
import {
  BookingStatus,
  BusStatus,
  CashierShiftStatus,
  OperatorStatus,
  ParcelStatus,
  PaymentStatus,
  RefundStatus,
  SeatHoldStatus,
  TicketStatus,
  TripStatus,
  UserStatus,
} from './enums.js';

export type TransitionTable<S extends string> = Readonly<Record<S, readonly S[]>>;

export function canTransition<S extends string>(
  table: TransitionTable<S>,
  from: S,
  to: S,
): boolean {
  return table[from]?.includes(to) ?? false;
}

export class InvalidTransitionError extends Error {
  constructor(
    public readonly entity: string,
    public readonly from: string,
    public readonly to: string,
  ) {
    super(`Invalid ${entity} transition ${from} -> ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export function assertTransition<S extends string>(
  entity: string,
  table: TransitionTable<S>,
  from: S,
  to: S,
): void {
  if (!canTransition(table, from, to)) throw new InvalidTransitionError(entity, from, to);
}

export function isTerminal<S extends string>(table: TransitionTable<S>, status: S): boolean {
  return (table[status]?.length ?? 0) === 0;
}

const PS = ParcelStatus;
/** Parcel lifecycle (brief section 14). Every applied transition writes a parcel event. */
export const PARCEL_TRANSITIONS: TransitionTable<ParcelStatus> = {
  [PS.REGISTERED]: [PS.PAYMENT_PENDING, PS.ACCEPTED, PS.CANCELLED],
  [PS.PAYMENT_PENDING]: [PS.ACCEPTED, PS.CANCELLED],
  [PS.ACCEPTED]: [PS.AWAITING_DISPATCH, PS.EXCEPTION, PS.CANCELLED],
  [PS.AWAITING_DISPATCH]: [PS.LOADED, PS.EXCEPTION, PS.CANCELLED],
  // LOADED -> AWAITING_DISPATCH = offloaded before departure.
  [PS.LOADED]: [PS.IN_TRANSIT, PS.AWAITING_DISPATCH, PS.EXCEPTION],
  [PS.IN_TRANSIT]: [PS.ARRIVED, PS.EXCEPTION],
  [PS.ARRIVED]: [PS.READY_FOR_COLLECTION, PS.EXCEPTION],
  // DELIVERED reserved for future doorstep delivery; RETURNED = returned to sender.
  [PS.READY_FOR_COLLECTION]: [PS.COLLECTED, PS.DELIVERED, PS.RETURNED, PS.EXCEPTION],
  [PS.EXCEPTION]: [PS.AWAITING_DISPATCH, PS.READY_FOR_COLLECTION, PS.RETURNED, PS.CANCELLED],
  [PS.COLLECTED]: [],
  [PS.DELIVERED]: [],
  [PS.RETURNED]: [],
  [PS.CANCELLED]: [],
};

export const canParcelTransition = (from: ParcelStatus, to: ParcelStatus): boolean =>
  canTransition(PARCEL_TRANSITIONS, from, to);

const TS = TripStatus;
export const TRIP_TRANSITIONS: TransitionTable<TripStatus> = {
  [TS.DRAFT]: [TS.SCHEDULED, TS.CANCELLED],
  [TS.SCHEDULED]: [TS.BOARDING, TS.CANCELLED],
  [TS.BOARDING]: [TS.DEPARTED, TS.CANCELLED],
  [TS.DEPARTED]: [TS.IN_TRANSIT, TS.ARRIVED],
  [TS.IN_TRANSIT]: [TS.ARRIVED],
  [TS.ARRIVED]: [TS.COMPLETED],
  [TS.COMPLETED]: [],
  [TS.CANCELLED]: [],
};
export const canTripTransition = (from: TripStatus, to: TripStatus): boolean =>
  canTransition(TRIP_TRANSITIONS, from, to);

/** Trip statuses in which seats may be held/sold (subject to the booking window). */
export const BOOKABLE_TRIP_STATUSES: readonly TripStatus[] = [TS.SCHEDULED, TS.BOARDING];
/** Trip statuses in which GPS publishing is accepted. */
export const TRACKABLE_TRIP_STATUSES: readonly TripStatus[] = [
  TS.BOARDING,
  TS.DEPARTED,
  TS.IN_TRANSIT,
  TS.ARRIVED,
];

const PY = PaymentStatus;
export const PAYMENT_TRANSITIONS: TransitionTable<PaymentStatus> = {
  [PY.INITIATED]: [PY.PENDING, PY.SUCCESSFUL, PY.FAILED, PY.EXPIRED],
  [PY.PENDING]: [PY.SUCCESSFUL, PY.FAILED, PY.EXPIRED],
  // A verified success after our local expiry is accepted (money moved) and routed to the
  // late-payment exception/refund workflow by the booking service.
  [PY.EXPIRED]: [PY.SUCCESSFUL],
  // A verified success after a local or provider failure (e.g. a charge timeout that the
  // provider actually accepted) is accepted: money moved, so it is recorded and routed to the
  // payment-exception workflow (docs/adr/0020). Never dropped.
  [PY.FAILED]: [PY.SUCCESSFUL],
  [PY.SUCCESSFUL]: [PY.REFUND_PENDING],
  // REFUND_PENDING -> SUCCESSFUL when a refund request is rejected.
  [PY.REFUND_PENDING]: [PY.REFUNDED, PY.SUCCESSFUL],
  [PY.REFUNDED]: [],
};
export const canPaymentTransition = (from: PaymentStatus, to: PaymentStatus): boolean =>
  canTransition(PAYMENT_TRANSITIONS, from, to);

const RF = RefundStatus;
/**
 * Refund lifecycle (docs/adr/0020). APPROVED reserves the amount on the payment before the
 * provider is called; PROCESSING = provider accepted but has not completed; FAILED releases the
 * reservation. COMPLETED, REJECTED and FAILED are terminal.
 */
export const REFUND_TRANSITIONS: TransitionTable<RefundStatus> = {
  [RF.REQUESTED]: [RF.APPROVED, RF.REJECTED],
  [RF.APPROVED]: [RF.PROCESSING, RF.COMPLETED, RF.FAILED],
  [RF.PROCESSING]: [RF.COMPLETED, RF.FAILED],
  [RF.COMPLETED]: [],
  [RF.REJECTED]: [],
  [RF.FAILED]: [],
};
export const canRefundTransition = (from: RefundStatus, to: RefundStatus): boolean =>
  canTransition(REFUND_TRANSITIONS, from, to);

const TK = TicketStatus;
export const TICKET_TRANSITIONS: TransitionTable<TicketStatus> = {
  [TK.ISSUED]: [TK.BOARDED, TK.CANCELLED, TK.EXPIRED],
  [TK.BOARDED]: [TK.USED],
  [TK.CANCELLED]: [TK.REFUNDED],
  [TK.USED]: [],
  [TK.REFUNDED]: [],
  [TK.EXPIRED]: [],
};
export const canTicketTransition = (from: TicketStatus, to: TicketStatus): boolean =>
  canTransition(TICKET_TRANSITIONS, from, to);

/**
 * Boarding moves ISSUED -> BOARDED only. Every other ticket status is a scan rejection, so the
 * boarding pipeline uses this narrower table rather than the full ticket lifecycle.
 */
export const BOARDING_TRANSITIONS: TransitionTable<TicketStatus> = {
  [TK.ISSUED]: [TK.BOARDED],
  [TK.BOARDED]: [],
  [TK.CANCELLED]: [],
  [TK.USED]: [],
  [TK.REFUNDED]: [],
  [TK.EXPIRED]: [],
};
export const canBoardTicket = (from: TicketStatus, to: TicketStatus): boolean =>
  canTransition(BOARDING_TRANSITIONS, from, to);

const BK = BookingStatus;
export const BOOKING_TRANSITIONS: TransitionTable<BookingStatus> = {
  [BK.PENDING_PAYMENT]: [BK.CONFIRMED, BK.EXPIRED, BK.CANCELLED, BK.PAYMENT_EXCEPTION],
  [BK.EXPIRED]: [BK.PAYMENT_EXCEPTION],
  [BK.PAYMENT_EXCEPTION]: [BK.CONFIRMED, BK.REFUNDED],
  [BK.CONFIRMED]: [BK.CANCELLED],
  [BK.CANCELLED]: [BK.REFUNDED],
  [BK.REFUNDED]: [],
};
export const canBookingTransition = (from: BookingStatus, to: BookingStatus): boolean =>
  canTransition(BOOKING_TRANSITIONS, from, to);

const OS = OperatorStatus;
/** Operator lifecycle. Approve = PENDING_APPROVAL->ACTIVE; suspend/reactivate toggle ACTIVE<->SUSPENDED. */
export const OPERATOR_TRANSITIONS: TransitionTable<OperatorStatus> = {
  [OS.PENDING_APPROVAL]: [OS.ACTIVE, OS.DEACTIVATED],
  [OS.ACTIVE]: [OS.SUSPENDED, OS.DEACTIVATED],
  [OS.SUSPENDED]: [OS.ACTIVE, OS.DEACTIVATED],
  [OS.DEACTIVATED]: [],
};
export const canOperatorTransition = (from: OperatorStatus, to: OperatorStatus): boolean =>
  canTransition(OPERATOR_TRANSITIONS, from, to);

const US = UserStatus;
/** Staff/user account status. */
export const USER_TRANSITIONS: TransitionTable<UserStatus> = {
  [US.INVITED]: [US.ACTIVE, US.DEACTIVATED],
  [US.ACTIVE]: [US.DEACTIVATED],
  [US.DEACTIVATED]: [US.ACTIVE],
};
export const canUserTransition = (from: UserStatus, to: UserStatus): boolean =>
  canTransition(USER_TRANSITIONS, from, to);

const BS = BusStatus;
/** Bus status. RETIRED is terminal. */
export const BUS_TRANSITIONS: TransitionTable<BusStatus> = {
  [BS.ACTIVE]: [BS.MAINTENANCE, BS.OUT_OF_SERVICE, BS.RETIRED],
  [BS.MAINTENANCE]: [BS.ACTIVE, BS.OUT_OF_SERVICE, BS.RETIRED],
  [BS.OUT_OF_SERVICE]: [BS.ACTIVE, BS.MAINTENANCE, BS.RETIRED],
  [BS.RETIRED]: [],
};
export const canBusTransition = (from: BusStatus, to: BusStatus): boolean =>
  canTransition(BUS_TRANSITIONS, from, to);

const SH = SeatHoldStatus;
/** Seat hold lifecycle (docs/adr/0003). CONVERTED/RELEASED/EXPIRED are terminal. */
export const SEAT_HOLD_TRANSITIONS: TransitionTable<SeatHoldStatus> = {
  [SH.ACTIVE]: [SH.CONVERTED, SH.RELEASED, SH.EXPIRED],
  [SH.CONVERTED]: [],
  [SH.RELEASED]: [],
  [SH.EXPIRED]: [],
};
export const canSeatHoldTransition = (from: SeatHoldStatus, to: SeatHoldStatus): boolean =>
  canTransition(SEAT_HOLD_TRANSITIONS, from, to);

const CS = CashierShiftStatus;
/** Cashier shift lifecycle: OPEN -> CLOSED (agent) -> RECONCILED (manager). */
export const CASHIER_SHIFT_TRANSITIONS: TransitionTable<CashierShiftStatus> = {
  [CS.OPEN]: [CS.CLOSED],
  [CS.CLOSED]: [CS.RECONCILED],
  [CS.RECONCILED]: [],
};
export const canCashierShiftTransition = (
  from: CashierShiftStatus,
  to: CashierShiftStatus,
): boolean => canTransition(CASHIER_SHIFT_TRANSITIONS, from, to);
