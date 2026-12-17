import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Access } from './access';
import { AuthService } from './auth';
import { CMS_ROLES, Permission } from './permission';
import { SECTIONS, homeSection } from './sections';
import { SourceContext } from './source-context';

// Role names exactly as Keycloak issues them (mdm-yarn-service client roles).
const ORACLE_REQ = 'YARN_ORACLE_REQUESTOR';
const ORACLE_APP = 'YARN_ORACLE_APPROVER';
const DATATEX_REQ = 'YARN_DATATEX_REQUESTOR';
const DATATEX_APP = 'YARN_DATATEX_APPROVER';
const SUSTAIN = 'YARN_SUSTAINABILITY_MANAGER';
const ADMIN = 'YARN_ADMIN';

const O = 'oracle';
const D = 'datatex-apparel';

function setup(roles: string[]) {
  localStorage.clear();
  TestBed.resetTestingModule();
  const rolesSig = signal(roles);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: AuthService,
        useValue: { roles: rolesSig, username: signal('u'), fullName: signal('U'), isAuthenticated: () => true },
      },
    ],
  });
  return {
    roles: rolesSig,
    access: TestBed.inject(Access),
    perms: TestBed.inject(Permission),
    ctx: TestBed.inject(SourceContext),
  };
}

describe('Access — YARN roles are per system and requestor ≠ approver', () => {
  it('Oracle requestor: creates and submits in Oracle only, cannot approve', () => {
    const { access, perms, ctx } = setup([ORACLE_REQ]);
    expect(perms.sources()).toEqual([O]);
    expect(ctx.canSwitch()).toBe(false);
    expect(ctx.active()).toBe(O);
    expect(access.canCreateItemFor(O)).toBe(true);
    expect(access.canSubmitItemFor(O)).toBe(true);
    expect(access.canReviewItemFor(O)).toBe(false);
    expect(access.canCreateItemFor(D)).toBe(false);
    expect(access.canSubmitItemFor(D)).toBe(false);
    expect(access.canReviewItemFor(D)).toBe(false);
    expect(access.canCreateLovFor(O, 'count')).toBe(true);
    expect(access.canSubmitLovFor(O, 'count')).toBe(true);
    expect(access.canReviewLovFor(O, 'count')).toBe(false);
  });

  it('Oracle approver: approves in Oracle only, cannot create or submit', () => {
    const { access } = setup([ORACLE_APP]);
    expect(access.canReviewItemFor(O)).toBe(true);
    expect(access.canReviewLovFor(O, 'count')).toBe(true);
    expect(access.canCreateItemFor(O)).toBe(false);
    expect(access.canSubmitItemFor(O)).toBe(false);
    expect(access.canCreateLovFor(O, 'count')).toBe(false);
    expect(access.canReviewItemFor(D)).toBe(false);
  });

  it('Datatex requestor / approver never act in Oracle', () => {
    const req = setup([DATATEX_REQ]);
    expect(req.perms.sources()).toEqual([D]);
    expect(req.ctx.active()).toBe(D);
    expect(req.access.canCreateItemFor(D)).toBe(true);
    expect(req.access.canCreateItemFor(O)).toBe(false);
    expect(req.access.canReviewItemFor(D)).toBe(false);

    const app = setup([DATATEX_APP]);
    expect(app.access.canReviewItemFor(D)).toBe(true);
    expect(app.access.canReviewItemFor(O)).toBe(false);
    expect(app.access.canCreateItemFor(D)).toBe(false);
  });

  it('YARN_ADMIN does everything in both systems and may switch', () => {
    const { access, perms, ctx } = setup([ADMIN]);
    expect(perms.sources()).toEqual([O, D]);
    expect(ctx.canSwitch()).toBe(true);
    for (const s of [O, D]) {
      expect(access.canCreateItemFor(s)).toBe(true);
      expect(access.canSubmitItemFor(s)).toBe(true);
      expect(access.canReviewItemFor(s)).toBe(true);
      expect(access.canCreateLovFor(s, 'count')).toBe(true);
      expect(access.canReviewLovFor(s, 'count')).toBe(true);
    }
    expect(access.canCreateLovFor(O, 'fiber')).toBe(true);
  });

  it('a user holding roles in both systems switches between just those', () => {
    const { access, perms, ctx } = setup([ORACLE_REQ, DATATEX_APP]);
    expect(perms.sources()).toEqual([O, D]);
    expect(ctx.options().map((o) => o.id)).toEqual([O, D]);
    expect(access.canCreateItemFor(O)).toBe(true);
    expect(access.canCreateItemFor(D)).toBe(false);
    expect(access.canReviewItemFor(D)).toBe(true);
    expect(access.canReviewItemFor(O)).toBe(false);
  });

  it('the active-source shortcuts follow the source being viewed', () => {
    const { access, ctx } = setup([ORACLE_REQ, DATATEX_APP]);
    ctx.setActive(O);
    expect([access.canCreateItem(), access.canReviewItem()]).toEqual([true, false]);
    ctx.setActive(D);
    expect([access.canCreateItem(), access.canReviewItem()]).toEqual([false, true]);
  });

  it('sustainability manager: fibers, brands, certificates only', () => {
    const { access, perms } = setup([SUSTAIN]);
    expect(perms.sources()).toBeNull(); // opens no system by itself
    for (const k of ['fiber', 'brand', 'certificate']) {
      expect(access.canCreateLovFor(O, k)).toBe(true);
      expect(access.canSubmitLovFor(O, k)).toBe(true);
      expect(access.canReviewLovFor(O, k)).toBe(true);
    }
    expect(access.canCreateLovFor(O, 'count')).toBe(false);
    expect(access.canCreateItemFor(O)).toBe(false);
    expect(access.canReviewItemFor(O)).toBe(false);
  });

  it('requestors and approvers do not manage sustainability entities', () => {
    const { access } = setup([ORACLE_REQ, ORACLE_APP]);
    for (const k of ['fiber', 'brand', 'certificate']) {
      expect(access.canCreateLovFor(O, k)).toBe(false);
      expect(access.canReviewLovFor(O, k)).toBe(false);
    }
    expect(access.canCreateLovFor(O, 'color')).toBe(true);
    expect(access.canReviewLovFor(O, 'color')).toBe(true);
  });

  it('detail-panel edits need a requestor once on YARN roles', () => {
    expect(setup([ORACLE_REQ]).access.canModifyItemFor(O)).toBe(true);
    expect(setup([ORACLE_APP]).access.canModifyItemFor(O)).toBe(false);
    expect(setup([ORACLE_REQ]).access.canModifyItemFor(D)).toBe(false);
  });

  it('a role change on token refresh takes effect without a reload', () => {
    const { access, roles } = setup([ORACLE_REQ]);
    expect(access.canReviewItemFor(O)).toBe(false);
    roles.set([ORACLE_REQ, ORACLE_APP]);
    expect(access.canReviewItemFor(O)).toBe(true);
  });

  it('no roles at all: nothing is offered', () => {
    const { access } = setup([]);
    for (const s of [O, D]) {
      expect(access.canCreateItemFor(s)).toBe(false);
      expect(access.canReviewItemFor(s)).toBe(false);
      expect(access.canCreateLovFor(s, 'count')).toBe(false);
    }
    expect(access.canModifyItemFor(O)).toBe(true); // legacy-neutral: not on YARN roles
  });
});

describe('Access — the older roles behave exactly as before', () => {
  it('item.create.* + source:oracle: locked to Oracle, can create/edit', () => {
    const { access, perms, ctx } = setup(['item.create.ECRU', 'source:oracle']);
    expect(perms.sources()).toEqual([O]);
    expect(ctx.canSwitch()).toBe(false);
    expect(access.canCreateItemFor(O)).toBe(true);
    expect(access.canSubmitItemFor(O)).toBe(false); // never could
    expect(access.canReviewItemFor(O)).toBe(false);
    expect(access.canModifyItemFor(O)).toBe(true);
  });

  it('item.approve.L1 (no source role): unrestricted, submits and reviews in both', () => {
    const { access, perms, ctx } = setup(['item.view', 'item.approve.L1']);
    expect(perms.sources()).toBeNull();
    expect(ctx.canSwitch()).toBe(true);
    expect(ctx.options().map((o) => o.id)).toEqual([O, D]);
    for (const s of [O, D]) {
      expect(access.canSubmitItemFor(s)).toBe(true);
      expect(access.canReviewItemFor(s)).toBe(true);
    }
    expect(access.canModifyItemFor(O)).toBe(true);
  });

  it('masterdata.manage covers every LOV entity, sustainability included', () => {
    const { access } = setup(['masterdata.manage']);
    for (const k of ['count', 'fiber', 'brand', 'certificate']) {
      expect(access.canCreateLovFor(O, k)).toBe(true);
      expect(access.canSubmitLovFor(O, k)).toBe(true);
      expect(access.canReviewLovFor(O, k)).toBe(true);
    }
  });

  it('segregated masterdata.* roles stay segregated', () => {
    const { access } = setup(['masterdata.create']);
    expect(access.canCreateLovFor(O, 'count')).toBe(true);
    expect(access.canSubmitLovFor(O, 'count')).toBe(false);
    expect(access.canReviewLovFor(O, 'count')).toBe(false);
  });

  it('a stale source:oracle role does not narrow a Datatex requestor', () => {
    const { perms, access } = setup(['source:oracle', DATATEX_REQ]);
    expect(perms.sources()).toEqual([D]);
    expect(access.canCreateItemFor(D)).toBe(true);
  });
});

describe('Sources — CMS and stored choices', () => {
  it('CMS-only users stay locked to CMS exactly as before', () => {
    const { perms, ctx } = setup(['CMS_VERIFIER']);
    expect(perms.sources()).toEqual(['cms']);
    expect(perms.source()).toBe('cms');
    expect(ctx.canSwitch()).toBe(false);
    expect(ctx.active()).toBe('cms');
  });

  it('a user with CMS and Yarn roles can reach both', () => {
    const { perms, ctx } = setup(['CMS_ADMIN', ORACLE_REQ]);
    expect(perms.sources()).toEqual([O, 'cms']);
    expect(ctx.canSwitch()).toBe(true);
    ctx.setActive('cms');
    expect(ctx.active()).toBe('cms');
  });

  it('an explicit source:* role still beats CMS inference', () => {
    const { perms } = setup(['source:oracle', 'CMS_ADMIN']);
    expect(perms.sources()).toEqual([O]);
  });

  it('a stored source the user is not allowed is ignored', () => {
    localStorage.setItem('mdm.activeSource', 'cms');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: { roles: signal(['item.view']), username: signal('u'), fullName: signal('U'), isAuthenticated: () => true },
        },
      ],
    });
    const ctx = TestBed.inject(SourceContext);
    expect(ctx.active()).toBe(O);
  });

  it('a locked user ignores whatever another account left in storage', () => {
    localStorage.setItem('mdm.activeSource', D);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuthService,
          useValue: { roles: signal([ORACLE_REQ]), username: signal('u'), fullName: signal('U'), isAuthenticated: () => true },
        },
      ],
    });
    expect(TestBed.inject(SourceContext).active()).toBe(O);
  });

  it('setActive refuses a source outside the user\'s own', () => {
    const { ctx } = setup([ORACLE_REQ, DATATEX_REQ]);
    ctx.setActive('cms');
    expect(ctx.active()).not.toBe('cms');
    ctx.setActive(D);
    expect(ctx.active()).toBe(D);
  });
});

describe('Sections — who sees which screen', () => {
  const opens = (roles: string[], section: { roles: string[] }) => setup(roles).perms.canAny(section.roles);

  it('requestors and approvers open Inventory and Requested items', () => {
    for (const r of [ORACLE_REQ, ORACLE_APP, DATATEX_REQ, DATATEX_APP, ADMIN]) {
      expect(opens([r], SECTIONS.inventory)).toBe(true);
      expect(opens([r], SECTIONS.requested)).toBe(true);
    }
  });

  it('sustainability manager opens only Master data', () => {
    expect(opens([SUSTAIN], SECTIONS.masterData)).toBe(true);
    expect(opens([SUSTAIN], SECTIONS.inventory)).toBe(false);
    expect(opens([SUSTAIN], SECTIONS.requested)).toBe(false);
    expect(opens([SUSTAIN], SECTIONS.approvals)).toBe(false);
    expect(homeSection(setup([SUSTAIN]).perms)?.link).toBe('/master-data');
  });

  it('only approvers (and admin) open Approvals', () => {
    expect(opens([ORACLE_APP], SECTIONS.approvals)).toBe(true);
    expect(opens([DATATEX_APP], SECTIONS.approvals)).toBe(true);
    expect(opens([ADMIN], SECTIONS.approvals)).toBe(true);
    expect(opens([ORACLE_REQ], SECTIONS.approvals)).toBe(false);
  });

  it('a user with no recognised role has no landing screen', () => {
    expect(homeSection(setup(['offline_access', 'default-roles-mdm']).perms)).toBeNull();
  });
});

describe('CMS PPC publisher (cms-ppc-publishers)', () => {
  const PPC = 'CMS_PPC_PUBLISHER';
  const opens = (roles: string[], section: { roles: string[] }) => setup(roles).perms.canAny(section.roles);

  it('views Inventory, Requested items and Master data, but not Approvals', () => {
    expect(opens([PPC], SECTIONS.inventory)).toBe(true);
    expect(opens([PPC], SECTIONS.requested)).toBe(true);
    expect(opens([PPC], SECTIONS.masterData)).toBe(true);
    expect(opens([PPC], SECTIONS.approvals)).toBe(false);
  });

  it('cannot create, verify or approve, but can sync items and LOV values', () => {
    const { perms } = setup([PPC]);
    expect(perms.canAny(CMS_ROLES.create)).toBe(false);
    expect(perms.canAny(CMS_ROLES.verify)).toBe(false);
    expect(perms.canAny(CMS_ROLES.approve)).toBe(false);
    expect(perms.canAny(CMS_ROLES.lovManage)).toBe(false);
    expect(perms.canAny(CMS_ROLES.lovSync)).toBe(true);
  });

  it('is a CMS user: locked to the CMS source on its own', () => {
    const { perms } = setup([PPC]);
    expect(perms.sources()).toEqual(['cms']);
  });

  it('with an Oracle requestor role, gets both the Oracle and CMS views', () => {
    const { perms, ctx, access } = setup([PPC, ORACLE_REQ]);
    expect(perms.sources()).toEqual([O, 'cms']);
    expect(ctx.canSwitch()).toBe(true);
    expect(access.canCreateItemFor(O)).toBe(true);
    ctx.setActive('cms');
    expect(ctx.active()).toBe('cms');
  });
});
