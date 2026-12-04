/** Generator: three FICTIONAL operators, their commission rules and platform settings. */
import {
  Collections,
  ConfigDocs,
  GLOBAL_SCOPE,
  UniqueKeyKind,
  type CommissionRuleDoc,
  type OperatorDoc,
  type PlatformSettingsDoc,
} from '@bus-it/shared';
import {
  SEED_ACTOR,
  SEED_TS,
  audited,
  fakePhone,
  putTop,
  DEMO_EMAIL_DOMAIN,
  type SeedContext,
} from '../support.js';
import { putUniqueKey } from './unique-keys.js';

export interface OperatorSpec {
  key: string;
  id: string;
  name: string;
  tradingName: string;
  slug: string;
  registrationNumber: string;
  permit: string;
  homeCityId: string;
  /** Per-km fare rate in ngwee. */
  ratePerKmMinor: number;
  phoneSeq: number;
}

/**
 * CHECK NOTE: these names were invented for the demo and deliberately avoid the names of
 * Zambian operators known to the authors (e.g. Mazhandu, Power Tools, Shalom, Juldan,
 * Likili, CR Carriers). They have NOT been checked against the PACRA register or RTSA
 * licence lists. Before showing this data outside the team, search PACRA and RTSA for
 * accidental matches and rename if one exists. Registration/permit numbers are fake (DEMO-*).
 */
export const OPERATOR_SPECS: readonly OperatorSpec[] = [
  {
    key: 'sunrise',
    id: 'op-sunrise',
    name: 'Sunrise Mosi Coaches (Demo) Limited',
    tradingName: 'Sunrise Mosi Coaches',
    slug: 'sunrise-mosi',
    registrationNumber: 'DEMO-PACRA-000101',
    permit: 'DEMO-RSP-0101',
    homeCityId: 'lusaka',
    ratePerKmMinor: 75,
    phoneSeq: 1,
  },
  {
    key: 'lynx',
    id: 'op-lynx',
    name: 'Copperbelt Lynx Express (Demo) Limited',
    tradingName: 'Copperbelt Lynx Express',
    slug: 'copperbelt-lynx',
    registrationNumber: 'DEMO-PACRA-000102',
    permit: 'DEMO-RSP-0102',
    homeCityId: 'kitwe',
    ratePerKmMinor: 80,
    phoneSeq: 2,
  },
  {
    key: 'meridian',
    id: 'op-meridian',
    name: 'Luangwa Meridian Travel (Demo) Limited',
    tradingName: 'Luangwa Meridian Travel',
    slug: 'luangwa-meridian',
    registrationNumber: 'DEMO-PACRA-000103',
    permit: 'DEMO-RSP-0103',
    homeCityId: 'lusaka',
    ratePerKmMinor: 70,
    phoneSeq: 3,
  },
];

export const commissionRuleId = (opId: string): string => `cr-${opId}-v1`;

export function generateOperators(ctx: SeedContext): void {
  for (const o of OPERATOR_SPECS) {
    const op: OperatorDoc = {
      id: o.id,
      name: o.name,
      tradingName: o.tradingName,
      slug: o.slug,
      registrationNumber: o.registrationNumber,
      tpin: null,
      roadServicePermitNumber: o.permit,
      contactEmail: `office.${o.key}@${DEMO_EMAIL_DOMAIN}`,
      contactPhoneE164: fakePhone(o.phoneSeq),
      physicalAddress: 'DEMO ADDRESS - fictional operator, no real premises',
      logoPath: null,
      status: 'ACTIVE',
      statusReason: null,
      approvedAt: SEED_TS,
      approvedBy: SEED_ACTOR,
      activeCommissionRuleId: commissionRuleId(o.id),
      settings: {
        bookingOpenDaysAhead: 30,
        onlineBookingCloseMinutes: 60,
        counterBookingCloseMinutes: 15,
        supportPhoneE164: fakePhone(o.phoneSeq),
      },
      ...audited(),
    };
    putTop(ctx, Collections.OPERATORS, o.id, op);
    putUniqueKey(
      ctx,
      UniqueKeyKind.OPERATOR_SLUG,
      GLOBAL_SCOPE,
      o.slug,
      Collections.OPERATORS,
      o.id,
      null,
    );
    putUniqueKey(
      ctx,
      UniqueKeyKind.OPERATOR_REGISTRATION_NUMBER,
      GLOBAL_SCOPE,
      o.registrationNumber,
      Collections.OPERATORS,
      o.id,
      null,
    );

    const rule: CommissionRuleDoc = {
      id: commissionRuleId(o.id),
      operatorId: o.id,
      version: 1,
      ticketPercentBp: 300, // 3 % (brief example)
      bookingFeeMinor: 500, // K5.00, borne by the customer
      bookingFeeBorneBy: 'CUSTOMER',
      parcelPercentBp: 500,
      parcelFixedFeeMinor: 0,
      exempt: false,
      exemptRouteIds: [],
      effectiveFrom: SEED_TS,
      effectiveTo: null,
      supersededBy: null,
      createdAt: SEED_TS,
      createdBy: SEED_ACTOR,
      reason: 'Demo seed default commission',
    };
    putTop(ctx, Collections.COMMISSION_RULES, rule.id, rule);
  }

  const settings: PlatformSettingsDoc = {
    appName: 'Bus-It',
    seatHoldMinutes: 10,
    maxSeatsPerBooking: 6,
    maxActiveHoldsPerUser: 2,
    enabledPaymentProviders: ['MOCK', 'CASH_COUNTER'],
    updatedAt: SEED_TS,
    updatedBy: SEED_ACTOR,
  };
  putTop(ctx, Collections.CONFIG, ConfigDocs.PLATFORM_SETTINGS, settings);
}
