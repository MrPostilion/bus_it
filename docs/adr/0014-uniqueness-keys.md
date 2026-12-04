# ADR 0014: Uniqueness and human references

**Status:** Accepted

## Decision

Firestore has no unique constraints. Uniqueness is enforced with marker documents in one collection, `uniqueKeys/{kind}__{scope}__{normalisedValue}` (`uniqueKeyId()` in shared), created with `tx.create()` in the same transaction as the owning document. A clash aborts the transaction with a specific app code (e.g. DUPLICATE_BUS_REGISTRATION). Changing the value deletes the old key and creates the new one in the same transaction. Deleting/archiving an owner keeps its key unless the value may legitimately be reused.

| kind                                        | scope                                             | Example id                          |
| ------------------------------------------- | ------------------------------------------------- | ----------------------------------- |
| busReg                                      | `global` (a plate cannot belong to two operators) | `busReg__global__ABC1234`           |
| fleetNo                                     | operatorId                                        | `fleetNo__op1__F07`                 |
| operatorSlug, operatorRegNo                 | global                                            | `operatorSlug__global__MAZHANDU`    |
| stationCode                                 | operatorId or `global` (shared termini)           | `stationCode__global__LSKINTERCITY` |
| routeCode                                   | operatorId                                        | `routeCode__op1__LSKNDL`            |
| bookingRef, ticketNo, paymentRef, parcelTrk | global                                            | `bookingRef__global__BK7Q3XM2`      |
| openShift                                   | uid                                               | `openShift__uid123__OPEN`           |
| employeeNo                                  | operatorId                                        | `employeeNo__op1__E042`             |

Human references are random Crockford base32 codes (`lib/ids.ts`), not sequential counters: no hot counter document, no enumeration. On a clash the transaction retries with a new code.

Normalisation: NFKC, upper-case, strip spaces/dashes/underscores/dots/slashes.

## Consequences

- One extra write per unique field. `uniqueKeys` is server-only (rules deny all).
- The brief's example `uniq_busReg/{operatorId_reg}` is refined to a global plate scope.
