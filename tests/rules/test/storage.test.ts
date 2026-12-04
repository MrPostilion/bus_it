/**
 * Storage rules: path-based tenant checks, public logos, never-public parcel evidence,
 * server-only ticket PDFs / exports, upload size and content-type limits.
 * Sessions are checked against Firestore users/{uid} (cross-service rules), so Firestore
 * fixtures are seeded too.
 */
import { afterAll, beforeAll, describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  anon,
  ctxAs,
  createEnv,
  OP_A,
  OP_B,
  OP_DEACTIVATED,
  OP_SUSPENDED,
  personas,
  seed,
  staffOf,
} from '../src/fixtures.js';
import { bytes, readMeta, removeObject, upload } from '../src/helpers.js';

const PNG = { contentType: 'image/png' };
const self = (uid: string) => ({ contentType: 'image/jpeg', customMetadata: { uploadedBy: uid } });

const paths = {
  logo: (op: string) => `operators/${op}/logo/logo_${op}_0001.png`,
  busPhoto: (op: string) => `operators/${op}/busPhotos/bus_${op}_0001.jpg`,
  parcelPhoto: (op: string) => `operators/${op}/parcelPhotos/photo_${op}_0001.jpg`,
  signature: (op: string) => `operators/${op}/parcelSignatures/sig_${op}_0001.png`,
  ticketPdf: (op: string) => `operators/${op}/tickets/tk_${op}.pdf`,
  export: (op: string) => `operators/${op}/exports/sales_2026-12.csv`,
  settlement: (op: string) => `operators/${op}/settlements/st_${op}.csv`,
};

let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await createEnv();
  await seed(env);
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    for (const op of [OP_A, OP_B]) {
      await upload(ctx, paths.logo(op), bytes(100), PNG);
      await upload(ctx, paths.busPhoto(op), bytes(100), { contentType: 'image/jpeg' });
      await upload(ctx, paths.parcelPhoto(op), bytes(100), { contentType: 'image/jpeg' });
      await upload(ctx, paths.signature(op), bytes(100), PNG);
      await upload(ctx, paths.ticketPdf(op), bytes(100), { contentType: 'application/pdf' });
      await upload(ctx, paths.export(op), bytes(100), { contentType: 'text/csv' });
      await upload(ctx, paths.settlement(op), bytes(100), { contentType: 'text/csv' });
    }
    await upload(ctx, 'misc/random.bin', bytes(10), { contentType: 'application/octet-stream' });
  });
});

afterAll(async () => {
  await env.cleanup();
});

// ====================================================================== logos

describe('operator logos', () => {
  const adminA = () => staffOf(OP_A, 'OPERATOR_ADMIN');
  const newLogo = (op: string) => `operators/${op}/logo/logo_${op}_new01.png`;

  it('are public-read', async () => {
    await assertSucceeds(readMeta(anon(env), paths.logo(OP_A)));
    await assertSucceeds(readMeta(ctxAs(env, personas.customer1), paths.logo(OP_B)));
  });

  it('OPERATOR_ADMIN of an ACTIVE operator can upload a small PNG for their own operator', async () => {
    await assertSucceeds(upload(ctxAs(env, adminA()), newLogo(OP_A), bytes(2048), PNG));
  });

  it('PLATFORM_SUPER_ADMIN can upload a logo for any operator', async () => {
    await assertSucceeds(upload(ctxAs(env, personas.superAdmin), newLogo(OP_B), bytes(2048), PNG));
  });

  it('cross-tenant logo upload is denied', async () => {
    await assertFails(
      upload(ctxAs(env, staffOf(OP_B, 'OPERATOR_ADMIN')), newLogo(OP_A), bytes(2048), PNG),
    );
  });

  it('non-admin staff, support, customers and anonymous cannot upload logos', async () => {
    for (const p of [
      staffOf(OP_A, 'OPERATOR_MANAGER'),
      staffOf(OP_A, 'TICKET_AGENT'),
      personas.support,
      personas.customer1,
    ]) {
      await assertFails(upload(ctxAs(env, p), newLogo(OP_A), bytes(2048), PNG));
    }
    await assertFails(upload(anon(env), newLogo(OP_A), bytes(2048), PNG));
  });

  it('rejects SVG, non-images, oversize and empty files', async () => {
    const ctx = ctxAs(env, adminA());
    await assertFails(
      upload(ctx, `operators/${OP_A}/logo/logo_opA_svg01.png`, bytes(100), {
        contentType: 'image/svg+xml',
      }),
    );
    await assertFails(
      upload(ctx, `operators/${OP_A}/logo/logo_opA_html1.png`, bytes(100), {
        contentType: 'text/html',
      }),
    );
    await assertFails(
      upload(ctx, `operators/${OP_A}/logo/logo_opA_big01.png`, bytes(1024 * 1024 + 1), PNG),
    );
    await assertFails(upload(ctx, `operators/${OP_A}/logo/logo_opA_zero1.png`, bytes(0), PNG));
  });

  it('rejects user-controlled or unsafe file names', async () => {
    const ctx = ctxAs(env, adminA());
    await assertFails(upload(ctx, `operators/${OP_A}/logo/a.png`, bytes(100), PNG));
    await assertFails(upload(ctx, `operators/${OP_A}/logo/logo opA 0001.png`, bytes(100), PNG));
    await assertFails(upload(ctx, `operators/${OP_A}/logo/logo_opA_0001.html`, bytes(100), PNG));
  });

  it('admin of a SUSPENDED operator cannot change the logo', async () => {
    await assertFails(
      upload(
        ctxAs(env, staffOf(OP_SUSPENDED, 'OPERATOR_ADMIN')),
        newLogo(OP_SUSPENDED),
        bytes(2048),
        PNG,
      ),
    );
  });

  it('admin without MFA cannot upload', async () => {
    await assertFails(
      upload(ctxAs(env, adminA(), { mfa: false }), newLogo(OP_A), bytes(2048), PNG),
    );
  });

  it('stale or deactivated sessions cannot upload', async () => {
    await assertFails(
      upload(ctxAs(env, personas.noUserDocAdminA), newLogo(OP_A), bytes(2048), PNG),
    );
  });

  it('delete: own admin yes, other tenant no, anonymous no', async () => {
    await assertFails(removeObject(ctxAs(env, staffOf(OP_B, 'OPERATOR_ADMIN')), newLogo(OP_A)));
    await assertFails(removeObject(anon(env), newLogo(OP_A)));
    await assertSucceeds(removeObject(ctxAs(env, adminA()), newLogo(OP_A)));
  });
});

// ====================================================================== bus photos

describe('bus photos', () => {
  it('staff of the operator can read; other tenants and public cannot', async () => {
    await assertSucceeds(readMeta(ctxAs(env, staffOf(OP_A, 'DRIVER')), paths.busPhoto(OP_A)));
    await assertFails(readMeta(ctxAs(env, staffOf(OP_B, 'OPERATOR_ADMIN')), paths.busPhoto(OP_A)));
    await assertFails(readMeta(anon(env), paths.busPhoto(OP_A)));
  });

  it('managers can create with uploadedBy == self; agents cannot', async () => {
    const mgr = staffOf(OP_A, 'OPERATOR_MANAGER');
    await assertSucceeds(
      upload(
        ctxAs(env, mgr),
        `operators/${OP_A}/busPhotos/bus_opA_new001.jpg`,
        bytes(500),
        self(mgr.uid),
      ),
    );
    const agent = staffOf(OP_A, 'TICKET_AGENT');
    await assertFails(
      upload(
        ctxAs(env, agent),
        `operators/${OP_A}/busPhotos/bus_opA_new002.jpg`,
        bytes(500),
        self(agent.uid),
      ),
    );
  });
});

// ====================================================================== parcel evidence

describe.each([
  ['parcel photos', paths.parcelPhoto, 'parcelPhotos', 5 * 1024 * 1024],
  ['proof-of-collection signatures', paths.signature, 'parcelSignatures', 512 * 1024],
] as const)('%s', (_label, existing, folder, limit) => {
  const agentA = () => staffOf(OP_A, 'PARCEL_AGENT');
  const fresh = (op: string, n: number) =>
    `operators/${op}/${folder}/up_${op}_${String(n).padStart(6, '0')}.jpg`;

  it('are NEVER public', async () => {
    await assertFails(readMeta(anon(env), existing(OP_A)));
    await assertFails(readMeta(ctxAs(env, personas.customer1), existing(OP_A)));
  });

  it('parcel roles of the operator and platform can read', async () => {
    for (const p of [
      agentA(),
      staffOf(OP_A, 'OPERATOR_MANAGER'),
      staffOf(OP_A, 'OPERATOR_ADMIN'),
      personas.support,
    ]) {
      await assertSucceeds(readMeta(ctxAs(env, p), existing(OP_A)));
    }
  });

  it('other roles of the same operator cannot read', async () => {
    for (const role of ['TICKET_AGENT', 'DRIVER', 'CONDUCTOR'] as const) {
      await assertFails(readMeta(ctxAs(env, staffOf(OP_A, role)), existing(OP_A)));
    }
  });

  it('staff of another operator cannot read (cross-tenant)', async () => {
    for (const role of ['OPERATOR_ADMIN', 'PARCEL_AGENT'] as const) {
      await assertFails(readMeta(ctxAs(env, staffOf(OP_B, role)), existing(OP_A)));
    }
  });

  it('a parcel agent can create with uploadedBy == self', async () => {
    await assertSucceeds(
      upload(ctxAs(env, agentA()), fresh(OP_A, 1), bytes(1000), self(agentA().uid)),
    );
  });

  it('create is denied without uploadedBy, or with someone else as uploadedBy', async () => {
    await assertFails(
      upload(ctxAs(env, agentA()), fresh(OP_A, 2), bytes(1000), { contentType: 'image/jpeg' }),
    );
    await assertFails(
      upload(ctxAs(env, agentA()), fresh(OP_A, 3), bytes(1000), self('someone_else')),
    );
  });

  it('evidence is create-only: no overwrite, no delete', async () => {
    await assertFails(
      upload(ctxAs(env, agentA()), existing(OP_A), bytes(1000), self(agentA().uid)),
    );
    await assertFails(removeObject(ctxAs(env, agentA()), existing(OP_A)));
    await assertFails(removeObject(ctxAs(env, personas.superAdmin), existing(OP_A)));
  });

  it('cross-tenant upload is denied', async () => {
    const agentB = staffOf(OP_B, 'PARCEL_AGENT');
    await assertFails(upload(ctxAs(env, agentB), fresh(OP_A, 4), bytes(1000), self(agentB.uid)));
  });

  it('size and type limits', async () => {
    await assertFails(
      upload(ctxAs(env, agentA()), fresh(OP_A, 5), bytes(limit + 1), self(agentA().uid)),
    );
    await assertFails(
      upload(ctxAs(env, agentA()), fresh(OP_A, 6), bytes(100), {
        contentType: 'application/pdf',
        customMetadata: { uploadedBy: agentA().uid },
      }),
    );
  });

  it('crew, ticket agents and customers cannot upload', async () => {
    for (const p of [staffOf(OP_A, 'DRIVER'), staffOf(OP_A, 'TICKET_AGENT'), personas.customer1]) {
      await assertFails(upload(ctxAs(env, p), fresh(OP_A, 7), bytes(100), self(p.uid)));
    }
  });

  it('a DEACTIVATED operator cannot upload', async () => {
    const p = staffOf(OP_DEACTIVATED, 'PARCEL_AGENT');
    await assertFails(upload(ctxAs(env, p), fresh(OP_DEACTIVATED, 8), bytes(100), self(p.uid)));
  });
});

describe('suspended operator and evidence', () => {
  it('cannot upload NEW parcel photos (registration blocked) but can upload signatures (collection continues)', async () => {
    const p = staffOf(OP_SUSPENDED, 'PARCEL_AGENT');
    await assertFails(
      upload(
        ctxAs(env, p),
        `operators/${OP_SUSPENDED}/parcelPhotos/up_opS_000001.jpg`,
        bytes(100),
        self(p.uid),
      ),
    );
    await assertSucceeds(
      upload(
        ctxAs(env, p),
        `operators/${OP_SUSPENDED}/parcelSignatures/up_opS_000001.png`,
        bytes(100),
        self(p.uid),
      ),
    );
  });
});

// ====================================================================== server-only

describe('server-only objects (signed URLs only)', () => {
  const serverOnly = [paths.ticketPdf, paths.export, paths.settlement];

  for (const path of serverOnly) {
    it(`${path(OP_A)}: no client read, not even the owner, own staff or platform`, async () => {
      for (const p of [
        personas.customer1,
        staffOf(OP_A, 'OPERATOR_ADMIN'),
        staffOf(OP_A, 'TICKET_AGENT'),
        personas.superAdmin,
      ]) {
        await assertFails(readMeta(ctxAs(env, p), path(OP_A)));
      }
      await assertFails(readMeta(anon(env), path(OP_A)));
    });

    it(`${path(OP_A)}: no client write or delete`, async () => {
      for (const p of [staffOf(OP_A, 'OPERATOR_ADMIN'), personas.superAdmin]) {
        await assertFails(
          upload(ctxAs(env, p), path(OP_A), bytes(10), { contentType: 'application/pdf' }),
        );
        await assertFails(removeObject(ctxAs(env, p), path(OP_A)));
      }
    });
  }

  it('unknown paths are denied', async () => {
    await assertFails(readMeta(ctxAs(env, personas.superAdmin), 'misc/random.bin'));
    await assertFails(
      upload(ctxAs(env, personas.superAdmin), 'misc/new.bin', bytes(10), {
        contentType: 'image/png',
      }),
    );
    await assertFails(
      upload(
        ctxAs(env, staffOf(OP_A, 'OPERATOR_ADMIN')),
        `operators/${OP_A}/other/x_0000001.png`,
        bytes(10),
        PNG,
      ),
    );
  });
});
