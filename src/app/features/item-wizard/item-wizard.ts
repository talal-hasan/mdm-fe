import { Component, computed, effect, ElementRef, inject, resource, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Location } from '@angular/common';
import { CdkScrollable } from '@angular/cdk/scrolling';
import { ECRU_CONFIG, getConfig, SEGMENTS, SegmentOption } from './Ecru.config';
import { getApparelConfig, hasApparelConfig } from './Apparel.config';
import { ApparelFormTypes } from './apparel-form-types';
import { FormTypes, FormTypeOption } from './form-types';
import { ApparelBcps, ApparelItems, ApparelItemRequest, ApparelPreviewResult, ApparelCreateResult } from './apparel-items';
import { ItemPreview, PreviewComponent, PreviewFiber, PreviewRequest } from './item-preview';
import { ItemCreate, CreateItemRequest, CreateItemResult } from './item-create';
import { ApiError } from './api-error';
import { SIMILARITY_AUTO_APPROVE_THRESHOLD } from '../requested-items/similarity';
import { Permission } from '../../core/auth/permission';
import { SourceContext } from '../../core/auth/source-context';
import { Access } from '../../core/auth/access';
import { CmsItemWizard } from '../cms/cms-item-wizard';
import { sourceYarnToComponent } from './Dyed.config';
import { WizardStore } from './wizard-store';
import { DynamicField } from './dynamic-field/dynamic-field';
import { ComponentsStep } from './components-step/components-step';
import { ComponentDialog } from './component-dialog/component-dialog';
import { Inventory } from '../inventory/inventory';
import { Lov } from './lov';
import { Organizations, Organization } from './organizations';
import { ContentComponentSelection, ContentComponentLovs, ContentFibers } from './content-master';
import {
  APPAREL_ATTRIBUTE_UGG_KEYS,
  CompositionRow,
  ComponentRow,
  ContentComponentRow,
  LovOption,
  YarnTypeConfig,
  contentRowLabel,
} from './wizard.types';
import { ItemDetail } from '../inventory/inventory.types';
import { formatHsCode } from '../../core/format/hs-code';
import { parseFilament } from './hs-input';

interface UiStep {
  id: string;
  title: string;
  kind: 'segment' | 'organizations' | 'type' | 'fields' | 'components' | 'review';
}

interface SummaryRow {
  label: string;
  value: string;
  // Set instead of `value` for rows that are genuinely a list — components,
  // today. Rendered one per line; comma-joining them was the UAT complaint.
  items?: string[];
}

@Component({
  selector: 'app-item-wizard',
  // CdkScrollable: the wizard scrolls inside .wz__main (.wz__body on small
  // screens), and field dropdowns can only follow scrolls the CDK knows of.
  imports: [DynamicField, ComponentsStep, ComponentDialog, RouterLink, CmsItemWizard, CdkScrollable],
  providers: [WizardStore],
  host: { '(document:keydown)': 'onCardKey($event); onWizardKey($event)' },
  templateUrl: './item-wizard.html',
  styleUrl: './item-wizard.scss',
})
export class ItemWizard {
  protected readonly threshold = SIMILARITY_AUTO_APPROVE_THRESHOLD;
  protected store = inject(WizardStore);
  protected sourceCtx = inject(SourceContext);
  private access = inject(Access);
  private inventory = inject(Inventory);
  private lov = inject(Lov);
  private organizationsApi = inject(Organizations);
  private contentFibersApi = inject(ContentFibers);
  private contentLovsApi = inject(ContentComponentLovs);
  private formTypesApi = inject(FormTypes);
  private apparelFormTypesApi = inject(ApparelFormTypes);
  private previewApi = inject(ItemPreview);
  private createApi = inject(ItemCreate);
  private apparelItemsApi = inject(ApparelItems);
  private apparelBcpsApi = inject(ApparelBcps);
  private perms = inject(Permission);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private location = inject(Location);

  // The business segments this user may start an item in: a system their
  // roles open AND where they may create (a Datatex approver, say, has no
  // reason to see Apparel here). Users on the older roles keep both, or the
  // one their source role locks them to -- see core/auth/access.ts.
  protected readonly segments = computed(() => {
    const open = new Set(this.sourceCtx.options().map((o) => o.id));
    return SEGMENTS.filter((s) => open.has(s.erpSource) && this.access.canCreateItemFor(s.erpSource));
  });
  protected isApparel = computed(() => this.segment()?.id === 'APPAREL');

  // Hosiery: fetched live from /inventory-items/form-type. Apparel: fetched
  // live from /datatex/yarn/ugg-item-types. Re-runs whenever the segment
  // changes so switching segments swaps the list.
  private formTypesRes = resource<FormTypeOption[], boolean>({
    params: () => this.isApparel(),
    loader: async ({ params: isApparel }) => (isApparel ? this.apparelFormTypesApi.list() : this.formTypesApi.list()),
  });
  protected types = computed<FormTypeOption[]>(() => this.formTypesRes.value() ?? []);
  protected typesLoading = computed(() => this.formTypesRes.isLoading());

  // Live description/item-code preview — debounced 400ms against any change
  // to form values or components, so it doesn't fire on every keystroke.
  private previewBody = signal<PreviewRequest | null>(null);
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  protected previewErrorMessage = signal<string | null>(null);
  protected previewErrorCode = signal<string | null>(null);

  private previewRes = resource<{ description: string; itemCode: string | null } | null, PreviewRequest | null>({
    params: () => this.previewBody(),
    loader: async ({ params }) => {
      if (!params) return null;
      try {
        // Editing: the preview is built for that item (?oidItem=).
        const result = await this.previewApi.preview(params, this.editingOid());
        this.previewErrorMessage.set(null);
        this.previewErrorCode.set(null);
        return result;
      } catch (err) {
        // Description can't update until this is fixed — surface it as a
        // "suggestion" row in the live description card instead of silently
        // falling back to the last-good description.
        if (err instanceof ApiError) {
          this.previewErrorMessage.set(err.detail?.detail || err.message);
          this.previewErrorCode.set(err.detail?.errorCode ?? null);
        } else {
          this.previewErrorMessage.set('Could not refresh the description. Please check your selections.');
          this.previewErrorCode.set(null);
        }
        return null;
      }
    },
  });

  // Apparel counterpart — separate signal/resource since the request and
  // result shapes are unrelated to the yarn preview DTO.
  private apparelPreviewBody = signal<ApparelItemRequest | null>(null);
  private apparelPreviewRes = resource<ApparelPreviewResult | null, ApparelItemRequest | null>({
    params: () => this.apparelPreviewBody(),
    loader: async ({ params }) => {
      if (!params) return null;
      try {
        const result = await this.apparelItemsApi.preview(params, this.editingOid());
        this.previewErrorMessage.set(null);
        this.previewErrorCode.set(null);
        return result;
      } catch (err) {
        if (err instanceof ApiError) {
          this.previewErrorMessage.set(err.detail?.detail || err.message);
          this.previewErrorCode.set(err.detail?.errorCode ?? null);
        } else {
          this.previewErrorMessage.set('Could not refresh the description. Please check your selections.');
          this.previewErrorCode.set(null);
        }
        return null;
      }
    },
  });

  protected liveDescription = computed(() => {
    const preview = this.isApparel() ? this.apparelPreviewRes.value() : this.previewRes.value();
    return preview?.description || this.store.description();
  });
  protected liveItemCode = computed(() => {
    const preview = this.isApparel() ? this.apparelPreviewRes.value() : this.previewRes.value();
    return preview?.itemCode ?? null;
  });

  protected segment = signal<SegmentOption | null>(null);

  // Non-null when the logged-in user's roles leave exactly one segment to
  // start an item in (a source:* role, or a single-system YARN_* requestor)
  // — in that case the Segment step is skipped entirely and this segment is
  // auto-selected. null means a real choice remains (dev mode, an
  // unrestricted user, or a user with several systems) — existing
  // free-choice behavior — or, with no segments at all, nothing to pick.
  protected allowedSegment = computed<SegmentOption | null>(() => {
    const list = this.segments();
    return list.length === 1 ? list[0] : null;
  });
  protected selectedType = signal<string | null>(null);

  /**
   * Set when the wizard was opened to edit an existing DRAFT/REJECTED item
   * (via ?editOid=<oid>) rather than to create a new one. Saving then
   * updates that item in place: PUT /inventory-items/update (Oracle) or
   * PUT /datatex/yarn/items/update (Datatex).
   */
  protected editingOid = signal<number | null>(null);
  /** Dyed edit: the source yarn the item was loaded with (see startEdit and
   *  the source-yarn effect). */
  private sourceYarnSeededForEdit: number | null = null;
  protected editLoading = signal(false);
  protected editError = signal<string | null>(null);
  protected stepIndex = signal(0);
  protected maxReached = signal(0);
  protected componentDialogOpen = signal(false);
  // Dyed's single yarn has no ratio/outer-yarn concept — hide those fields
  // in the generic add dialog whenever the active type's table doesn't use them.
  protected hideRatioAndOuterYarn = computed(() => {
    const cols = this.store.currentConfig()?.componentTable?.columns ?? [];
    return !cols.includes('ratio');
  });
  protected previewOpen = signal(false);
  protected innerDialogOpen = signal(false);
  protected submitting = signal(false);
  protected submitError = signal<string | null>(null);
  protected submitErrorCode = signal<string | null>(null);
  protected submitResult = signal<CreateItemResult | null>(null);

  protected selectedOrgIds = signal<Set<number>>(new Set());

  protected typeLabel = computed(() => this.types().find((t) => t.id === this.selectedType())?.label ?? '');

  // Fetched fresh whenever the chosen segment's erpSource changes
  private orgsRes = resource<Organization[], string | undefined>({
    params: () => this.segment()?.erpSource,
    loader: async ({ params: erpSource }) => {
      if (!erpSource) return [];
      return this.organizationsApi.listByErpSource(erpSource);
    },
  });
  protected organizations = computed<Organization[]>(() => this.orgsRes.value() ?? []);
  protected organizationsLoading = computed(() => this.orgsRes.isLoading());

  // Dyed's Buyer default — see the effect below. Only fetched for Dyed;
  // every other type leaves the key undefined and the resource idle.
  private dyedBuyerOptionsRes = this.lov.options(
    computed(() => (this.selectedType() === 'DYED_YARN' ? 'buyer' : undefined)),
    computed(() => ({})),
  );

  protected selectedOrgs = computed<Organization[]>(() => {
    const ids = this.selectedOrgIds();
    return this.organizations().filter((o) => ids.has(o.organizationId));
  });
  protected orgSummaryLabel = computed(() => {
    const sel = this.selectedOrgs();
    if (!sel.length) return '';
    if (sel.length === 1) return sel[0].organizationName;
    return `${sel.length} organizations`;
  });

  protected steps = computed<UiStep[]>(() => {
    const meta: UiStep[] = [
      ...(this.allowedSegment() ? [] : [{ id: 'segment', title: 'Segment', kind: 'segment' as const }]),
      { id: 'organizations', title: 'Organizations', kind: 'organizations' },
      { id: 'type', title: 'Type', kind: 'type' },
    ];
    const cfg = this.store.currentConfig() ?? ECRU_CONFIG;
    const fieldSteps: UiStep[] = cfg.steps.map((s) => ({
      id: s.id,
      title: s.title,
      kind: s.kind === 'components' ? 'components' : 'fields',
    }));
    return [...meta, ...fieldSteps, { id: 'review', title: 'Review', kind: 'review' }];
  });

  protected currentStep = computed(() => this.steps()[this.stepIndex()]);
  protected fields = computed(() => this.store.fieldsForStep(this.currentStep().id));
  protected isLast = computed(() => this.stepIndex() === this.steps().length - 1);
  protected isCardStep = computed(() => ['segment', 'type'].includes(this.currentStep().kind));

  protected allValid = computed(() =>
    (this.store.currentConfig()?.steps ?? []).every((s) => this.store.isStepValid(s.id)),
  );

  protected canContinue = computed(() => {
    const s = this.currentStep();
    if (s.kind === 'segment') return !!this.segment();
    if (s.kind === 'organizations') return this.selectedOrgIds().size > 0;
    if (s.kind === 'type') return !!this.selectedType();
    if (s.kind === 'review') return this.allValid();
    return this.store.isStepValid(s.id); // covers both 'fields' and 'components' — isStepValid already branches on step kind
  });

  /**
   * What the current step is still waiting on, by name — the same "Still
   * needed" hint the CMS wizard shows next to a disabled Continue. A
   * blocked button says something is wrong but not what, and on a form
   * this long the field still missing is rarely the one just looked at.
   */
  protected missing = computed<string[]>(() => {
    const s = this.currentStep();
    if (s.kind === 'organizations') {
      return this.selectedOrgIds().size > 0 ? [] : ['at least one organization'];
    }
    if (s.kind === 'fields' || s.kind === 'components') {
      return this.store.missingFieldLabels(s.id);
    }
    return [];
  });

  protected summary = computed<SummaryRow[]>(() => {
    const eff = this.store.effective();
    const rows: SummaryRow[] = [
      { label: 'Segment', value: this.segment()?.label ?? '' },
      { label: 'Organizations', value: this.selectedOrgs().map((o) => o.organizationName).join(', ') },
      { label: 'Type', value: this.typeLabel() },
    ];
    for (const f of this.store.currentConfig()?.fields ?? []) {
      if (f.visibleWhen && !f.visibleWhen(eff)) continue;
      const v = eff[f.key];
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
      // HS codes read in the standardised 8-digit form here too, so Review
      // matches the HS Code step. Display only — the submitted value is
      // still whatever came back from the catalog.
      rows.push({ label: f.label, value: f.control === 'hscode' ? formatHsCode(String(v)) : this.format(v) });

      // hsDescription is a companion value HsCodeField writes directly into
      // the store (manual entry, LOV pick, or rule-engine auto-apply) — it
      // has no FieldDef of its own, so without this it never surfaces in
      // Review at all, regardless of how it was set.
      if (f.control === 'hscode') {
        const desc = eff['hsDescription'];
        if (desc != null && desc !== '') {
          rows.push({ label: 'HS Description', value: this.format(desc) });
        }
      }

      // Same idea for the content master: which master (if any) this item
      // references is decided by the Content step, not by a field of its
      // own, and it changes what actually gets submitted.
      if (f.control === 'contentMaster' && eff[`${f.key}Mode`] === 'existing' && eff[`${f.key}MasterOid`]) {
        const oid = String(eff[`${f.key}MasterOid`]);
        const label = eff[`${f.key}MasterLabel`];
        rows.push({
          // Oracle reuses a content master, Apparel a Blend Composition % —
          // same row, named for whichever catalog this form reads.
          label: f.existingSource === 'bcp' ? 'Blend composition' : 'Content master',
          value: `#${oid}${label ? ` — ${label}` : ''}`,
        });
      }
    }
    if (this.store.currentConfig()?.componentTable) {
      const comps = this.store.components();
      if (comps.length) {
        rows.push({
          label: 'Components',
          value: '',
          items: comps.map((c) => `${c.description}${c.ratio != null ? ` (${c.ratio}%)` : ''}`),
        });
      }
    }
    return rows;
  });

  private hostEl: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;

  constructor() {
    effect(() => this.maxReached.update((m) => Math.max(m, this.stepIndex())));

    // Tab order bug fix: with nothing focused yet (fresh page load, or
    // after a step change re-renders the panel and focus is left on
    // nothing), pressing Tab restarts the browser's tab order from the top
    // of the document — the shell header's logo/nav, which all sit before
    // <router-outlet> in the DOM. Auto-focusing the first focusable control
    // in the new step's panel means there's always something focused
    // already, so Tab continues forward from there instead.
    effect(() => {
      this.stepIndex(); // tracked — re-run on every step change
      setTimeout(() => {
        const panel = this.hostEl.querySelector<HTMLElement>('.wz__panel');
        const first = panel?.querySelector<HTMLElement>(
          'input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled), button:not(:disabled), [tabindex]:not([tabindex="-1"])',
        );
        first?.focus();
      }, 0);
    });

    // Edit an existing DRAFT/REJECTED item — see startEdit()'s doc comment.
    // Read once at construction (not a reactive query-param subscription):
    // this route is only ever opened fresh for this purpose, never
    // navigated to itself while already on it.
    const editOid = Number(this.route.snapshot.queryParamMap.get('editOid'));
    if (Number.isFinite(editOid) && editOid > 0) {
      void this.startEdit(editOid);
    }

    // Source-locked users skip the Segment step entirely — this fires once
    // when allowedSegment resolves and segment hasn't been set yet.
    effect(() => {
      const locked = this.allowedSegment();
      if (locked && !this.segment()) {
        this.segment.set(locked);
      }
    });

    // Rebuilds the preview request body whenever form values or components
    // change, debounced 400ms so it doesn't call the API on every keystroke.
    effect(() => {
      if (this.isApparel()) {
        // Gated here (the preview trigger), not inside
        // buildApparelRequestBody() itself — that function is also what
        // submit() calls to build the real create payload, where content
        // can legitimately be optional for some apparel types. Only the
        // preview call should wait on it.
        const body = this.contentPending() ? null : this.buildApparelRequestBody();
        clearTimeout(this.previewTimer);
        this.previewTimer = setTimeout(() => {
          this.apparelPreviewBody.set(body);
          this.previewBody.set(null);
        }, 400);
        return;
      }
      const body = this.buildPreviewBody();
      clearTimeout(this.previewTimer);
      this.previewTimer = setTimeout(() => {
        this.previewBody.set(body);
        this.apparelPreviewBody.set(null);
      }, 400);
    });

    // Dyed: picking a source yarn is the only way to start the item now —
    // it seeds the single locked component row AND fills every copyable
    // field in one step (previously two separate "existing"/"copy" modes;
    // merged since there's no longer a meaningful choice between them).
    //
    // store.value() reads through the whole `effective()` signal, so this
    // effect re-fires on ANY field change — including the ones
    // applySourceYarn itself just wrote. Without tracking what's already
    // been applied, that's an infinite loop (apply → field change → re-run
    // → apply → ...).
    let appliedForOid: number | null = null;

    effect(() => {
      const cfg = this.store.currentConfig();
      if (cfg?.id !== 'DYED_YARN') return;
      const description = this.store.value('sourceYarn') as string | null;
      const oid = this.store.value('sourceYarnOid') as number | null;
      if (!description || !oid) {
        appliedForOid = null;
        this.sourceYarnSeededForEdit = null;
        return;
      }
      if (appliedForOid === oid) return; // already applied for this exact selection — skip
      // The source yarn an edited item was loaded with: its row is seeded
      // by startEdit, and the copy is skipped so the item keeps its own
      // attributes. Picking a different yarn afterwards copies as usual.
      if (this.sourceYarnSeededForEdit === oid) {
        appliedForOid = oid;
        return;
      }

      appliedForOid = oid;
      this.store.setComponents([sourceYarnToComponent(description, oid)]);
      void this.applySourceYarn(oid);
    });

    // Yarn (RAW_WHITE): "Select existing yarn" fills Classification, Content
    // and Attributes from the picked item. Unlike Dyed the yarn is only a
    // starting point -- nothing is locked and the item does not become a
    // sub-assembly of it. Same already-applied guard as the effects around it.
    let yarnCopiedForOid: number | null = null;

    effect(() => {
      if (this.store.currentConfig()?.id !== 'RAW_WHITE' || this.isApparel()) return;
      const oid = this.store.value('sourceYarnOid') as number | null;
      if (!oid) {
        yarnCopiedForOid = null;
        return;
      }
      if (yarnCopiedForOid === oid) return;
      yarnCopiedForOid = oid;
      void this.copyYarn(oid);
    });

    // Apparel's counterpart of the Dyed effect above: picking an existing
    // yarn fills every field the record can answer for. Same
    // already-applied guard and for the same reason -- store.value() reads
    // through effective(), so this re-fires on every field the fill itself
    // writes.
    let apparelAppliedForOid: number | null = null;

    effect(() => {
      if (!this.isApparel()) return;
      const oid = this.store.value('sourceYarnOid') as number | null;
      if (!oid) {
        apparelAppliedForOid = null;
        return;
      }
      if (apparelAppliedForOid === oid) return;
      apparelAppliedForOid = oid;
      void this.applyApparelSourceYarn(oid);
    });

    // Mirror the generated description into the store. HsCodeField needs it
    // for the rule engine and has no path to this component's signals.
    effect(() => {
      this.store.setLiveDescription(this.liveDescription() ?? '');
    });

    // Nature defaults to whatever Group is selected — Group's own label set
    // (Elastomeric Yarn/Filament Yarn/Specialty/Spun Yarn) is also a valid
    // Nature value, per UAT. Only ECRU has a Group field at all, so this is
    // a no-op for every other type. Re-syncs each time Group changes to a
    // new value; if the user then manually overrides Nature, that stands
    // until Group changes again.
    let natureSyncedForGroup: string | null = null;

    effect(() => {
      const group = this.store.value('group') as string | null;
      if (!group) {
        natureSyncedForGroup = null;
        return;
      }
      if (natureSyncedForGroup === group) return;
      natureSyncedForGroup = group;
      this.store.setValue('nature', group);
    });

    // Auto-select defaults when a segment's organization list resolves.
    // - Apparel (Datatex): currently only ever returns a single org, so
    //   auto-select it.
    // - Hosiery (Oracle): default to Hosiery Inventory Org + Yarn Dyeing
    //   Inventory Org, matched by organizationCode (stable identifier —
    //   display names can drift). Per UAT feedback: "IL Texlan Sales Inv
    //   Org" should also default-select, but it isn't present in the
    //   /core/organizations/by-erp-source response at all — that's a
    //   backend/master-data gap, not something this can compensate for
    //   without hardcoding a fake org entry.
    // Keyed by segment id so it fires once per segment, not on every org
    // toggle — otherwise a user manually deselecting a default org would
    // just have it silently reselected on the next tick.
    const HOSIERY_DEFAULT_ORG_CODES = new Set(['IH1', 'IY1']);
    let autoSelectedForSegment: string | null = null;

    effect(() => {
      const orgs = this.organizations();
      const seg = this.segment();
      if (!seg || orgs.length === 0) return;
      if (autoSelectedForSegment === seg.id) return;
      autoSelectedForSegment = seg.id;

      if (seg.erpSource === 'oracle') {
        const defaults = orgs.filter((o) => HOSIERY_DEFAULT_ORG_CODES.has(o.organizationCode));
        if (defaults.length > 0) {
          this.selectedOrgIds.set(new Set(defaults.map((o) => o.organizationId)));
        }
        return;
      }

      if (orgs.length === 1) {
        this.selectedOrgIds.set(new Set([orgs[0].organizationId]));
      }
    });

    // Dyed's Buyer defaults to Muhammad Humayoun Bajwa. Matched by surname
    // rather than a full-name equality check: the business's own documents
    // spell the given name two different ways ("Humayoun" here, "Hamayun"
    // in an earlier UAT note), and Bajwa is the part that will not drift.
    // Keyed by type so it fires once per Dyed selection, not on every
    // buyer-list tick -- a user who clears the default should not have it
    // silently reselected a moment later.
    let buyerDefaultedForType: string | null = null;

    effect(() => {
      const type = this.selectedType();
      if (type !== 'DYED_YARN') {
        buyerDefaultedForType = null;
        return;
      }
      if (buyerDefaultedForType === type) return;
      const options = this.dyedBuyerOptionsRes.value();
      if (!options || options.length === 0) return;
      buyerDefaultedForType = type;

      if (this.store.value('buyer')) return; // already set — don't override
      if (this.editingOid() != null) return; // an edited item keeps its own buyer
      const match = options.find((o) => o.label.toUpperCase().includes('BAJWA'));
      if (match) this.store.setValue('buyer', match.value, match);
    });
  }

  /**
   * Apparel's Content step, resolved onto the Datatex create/preview DTO.
   *
   * An existing Blend Composition % already holds a stored breakdown, so it
   * travels as bcpOid alone and the backend reuses it. A breakdown built in
   * the wizard travels as contentComponents[], which the backend turns into
   * a new BCP. The two are mutually exclusive by contract.
   */
  private buildApparelContent(): { bcpOid?: number; bcpCode?: string; contentComponents?: ContentComponentSelection[] } {
    const eff = this.store.effective();
    const bcpOid = eff['contentBreakdownMasterOid'];

    const bcpCode = String(eff['contentBreakdownMasterCode'] ?? '').trim();
    if (eff['contentBreakdownMode'] === 'existing' && (bcpOid || bcpCode)) {
      // bcpOid OR bcpCode, never both -- the API rejects the pair as
      // DUPLICATE_BCP_SELECTION. The oid is preferred; the code only stands
      // in when no oid could be resolved (e.g. an edited item whose BCP
      // lookup came back empty).
      const n = Number(bcpOid);
      if (bcpOid && !Number.isNaN(n)) return { bcpOid: n };
      return bcpCode ? { bcpCode } : {};
    }

    const contentComponents = toContentSelections(
      (eff['contentBreakdown'] as ContentComponentRow[]) ?? [],
    );
    return contentComponents.length ? { contentComponents } : {};
  }

  /**
   * Resolves the Content step into what both /open/preview and /open take.
   *
   * An existing content master is shown read-only and travels as its oid
   * alone; a breakdown built in the wizard travels as contentComponents[].
   */
  private buildContent(): { contentMasterOid?: string; contentComponents?: ContentComponentSelection[] } {
    const eff = this.store.effective();
    const masterOid = eff['contentMasterOid'];

    if (eff['contentMode'] === 'existing' && masterOid) {
      return { contentMasterOid: String(masterOid) };
    }

    const contentComponents = toContentSelections(this.contentRows());
    return contentComponents.length ? { contentComponents } : {};
  }

  private contentRows(): ContentComponentRow[] {
    // Lists only. An Oracle item's metadata has a `content` key of its own —
    // a display string ("POLYESTER/BCI-MB COTTON") — and an edit used to load
    // it straight into this key; reading that string as rows threw inside
    // the preview effect, so editing never generated a description.
    const v = this.store.effective()['content'];
    return Array.isArray(v) ? (v as ContentComponentRow[]) : [];
  }

  /**
   * True when the active type's config has a Content step (a
   * `control: 'contentMaster'` field — Ecru and Apparel; Dyed/Twisting/
   * Covering have none) and the user hasn't made a content selection yet,
   * either an existing content master or at least one breakdown row.
   *
   * Used to hold back the live-description preview call entirely until
   * Content is selected — previously it fired on every field edit from the
   * very first step, 400ms-debounced, regardless of whether Content (a
   * major driver of the generated description) had anything in it yet.
   */
  private contentPending(): boolean {
    const field = (this.store.currentConfig()?.fields ?? []).find((f) => f.control === 'contentMaster');
    if (!field) return false;
    // Keyed off the field itself: Oracle's content field is `content`, but
    // Datatex's is `contentBreakdown` (its `content` is the separate
    // Composition table). Reading the Oracle keys on a Datatex form made
    // this report "nothing selected" forever, so the description preview
    // was never called once that table stopped being filled.
    // An item being edited already has its content; holding the preview
    // back because a part of it couldn't be re-resolved would leave the
    // edit with no description at all.
    if (this.editingOid() != null) return false;
    const eff = this.store.effective();
    const key = field.key;
    if (eff[`${key}Mode`] === 'existing' && (eff[`${key}MasterOid`] || eff[`${key}MasterCode`])) return false;
    const rows = eff[key];
    return !Array.isArray(rows) || rows.length === 0;
  }

  /**
   * The flat fibre list the create endpoint still takes alongside the
   * structured content. Built from the same Content table in both modes —
   * a picked master's components carry their own fiberOid, so reusing one
   * produces the same fibers[] a hand-built breakdown would.
   */
  private buildFibers(): PreviewFiber[] | undefined {
    const fibers = this.contentRows()
      .filter((r) => r.fiberOid != null && r.ratio > 0)
      .map((r) => ({ fiberOid: r.fiberOid!, percentage: r.ratio }));
    return fibers.length ? fibers : undefined;
  }

  // Maps our internal field/component state onto the /open/preview request
  // shape. Every field is optional server-side ("progressively builds ... as
  // available"), so we just omit whatever hasn't been filled in yet rather
  // than validating completeness here.
  private buildPreviewBody(): PreviewRequest | null {
    const type = this.selectedType();
    if (!type) return null;
    // Apparel's fields don't map onto this yarn-shaped preview DTO (no
    // countOid/colorOid/etc. equivalents), and there's no Apparel preview
    // endpoint yet. liveDescription() falls back to store.description() when
    // this is null, so the sidebar still shows a description built from the
    // config's own describe() fn.
    if (this.isApparel()) return null;
    // Holds the preview call back until Content is selected, on a form that
    // has a Content step at all (see contentPending() doc comment).
    if (this.contentPending()) return null;

    const eff = this.store.effective();
    const num = (v: unknown): number | undefined => (v != null && v !== '' ? Number(v) : undefined);
    const str = (v: unknown): string | undefined => (v != null && v !== '' ? String(v) : undefined);

    // Dyed's single yarn already travels as sourceInventoryItemOid — sending
    // it again in components[] would duplicate it, so components[] is
    // Twisting/Covering only.
    const components: PreviewComponent[] = type === 'DYED_YARN'
      ? []
      : this.store
          .components()
          .filter((c) => c.oid != null && (c.ratio ?? 0) > 0)
          .map((c) => ({ inventoryItemOid: c.oid!, ratio: c.ratio!, outerYarn: !!c.isOuterYarn }));

    return {
      formType: type,
      yarnGroupOid: num(eff['groupCode']),
      // Dyed has no visible finish field — it's always DYED for this type.
      // Color is deliberately excluded from Dyed's payload; it's for
      // display/editing only, not part of what drives the description.
      yarnFinish: type === 'DYED_YARN' ? 'DYED' : str(eff['finish']),
      yarnSource: str(eff['source']),
      countOid: num(eff['countCode']),
      countTypeOid: num(eff['countTypeCode']),
      processOid: num(eff['processCode']),
      // Sent for every form type, Dyed included. It used to be withheld
      // from Dyed on the reasoning that colour is display-only there — but
      // buildCreateBody sends it regardless, so withholding it here only
      // meant the preview was built from a different payload than the item
      // it was previewing. What colour does or does not affect is the
      // endpoint's call to make, on the same input both times.
      colorOid: num(eff['colorCode']),
      shadeOid: num(eff['shadeCode']),
      sourceInventoryItemOid: type === 'DYED_YARN' ? this.store.components()[0]?.oid : undefined,
      ...this.buildContent(),
      // The flat fibre list, alongside the structured content — the preview
      // request documents both, and create has always sent both. Its
      // absence here was the gap: a breakdown entered in the Content step
      // reached /open but not /open/preview, so the previewed description
      // could not reflect content at all.
      fibers: this.buildFibers(),
      components: components.length ? components : undefined,
      tpi: str(eff['tpiDraft']),
      isSpecialItem: (eff['isSpecialItem'] as boolean) || undefined,
    };
  }

  // Applies a picked source yarn's detail record to the form. Two kinds of
  // fields get set, both only when the source value is non-empty:
  //
  // 1. Visible, user-editable fields (whitelist, never a blanket copy):
  //    shadeTag, specialTreatment, claim, nature, uom, isTraceable,
  //    recipeSeries + its OID companions. The user can still change these
  //    after the copy. Color and Shade are excluded on purpose — see the
  //    note at the copy site below.
  //
  // 2. Hidden companion fields the user can never change once a yarn is
  //    picked — count/countType/process — set directly on their *Code keys
  //    (bypassing the normal lovOption-companion mechanism, since there's no
  //    visible dropdown for these in Dyed). buildPreviewBody/buildCreateBody
  //    already read eff['countCode']/['countTypeCode']/['processCode'], so
  //    no changes needed there.
  //
  // OPEN QUESTION (flagged, not yet resolved): Content is NOT reconstructed
  // into fibers[] here — detail.metadata.content is a combined text string
  // (e.g. "LYCRA/TXD POST-RC GRS POLYESTER"), not fiberOid+percentage pairs,
  // and parsing that against the fiber list would be fragile. Content/ratio
  // currently rely entirely on sourceInventoryItemOid (already sent) for the
  // backend to derive server-side. If the live preview doesn't reflect
  // content correctly, this is the spot to revisit once it's confirmed
  // whether the backend does that derivation or the frontend needs real
  // fiber-oid data instead.
  private async applySourceYarn(oid: number): Promise<void> {
    const detail = await this.inventory.getDetailByOid(oid);
    if (!detail) return;

    const m = detail.metadata ?? {};
    const setIfPresent = (key: string, v: unknown) => {
      if (v == null || v === '') return;
      this.store.setValue(key, v);
    };

    // 1. Visible, editable fields
    //
    // Color and Shade are deliberately NOT copied. Per UAT, they must start
    // blank on a Dyed item — carrying the base yarn's (usually RAW WHITE)
    // values forward was misleading, since choosing them is the whole point
    // of dyeing. Side effect, and the intended one: shade's search is scoped
    // by colorCode, so it stays unscoped until the user picks a color.
    //
    // Shade tag is likewise NOT copied, same reasoning — it reads as part of
    // the dye recipe being chosen here, not something to inherit from the
    // base yarn.
    //
    // Special treatment, Claim and Nature follow the sub-assembly — still
    // editable afterward, a starting value not a lock. Resolved against
    // their lists like an edit is, so each shows as the selected option.
    // Nature is the exception: the source yarn has exactly one, so it is
    // fixed (locked by Dyed.config's derive) when the yarn supplies it.
    this.store.setValue('natureFromSource', false);
    this.store.setValue('nature', null);
    await this.setItemAttributes(m as Record<string, unknown>, ['specialTreatment', 'claim', 'nature']);
    this.store.setValue('natureFromSource', !!this.store.value('nature'));
    // UOM is always KG on a Dyed item regardless of the source yarn's own
    // UOM — not copied, forced.
    this.store.setValue('uom', 'KG');
    setIfPresent('isTraceable', detail.isTraceable);
    // HS Code + description carry over from the source yarn so the field
    // (now always in Browse mode — see Dyed.config.ts's hsCode field) opens
    // with the right code/description already selected instead of nothing:
    // the rule-engine Apply flow this field used to default to often had no
    // match for Dyed items at all, which is the bug this replaces.
    setIfPresent('hsCode', detail.hsCode);
    setIfPresent('hsDescription', detail.hsCodeDesc);

    // 2. Hidden, locked-from-source fields — count/countType/process.
    // No visible dropdown exists for these in Dyed (see class comment), but
    // downstream consumers that read plain form values — currently the HS
    // code match request (yarnGroup/count/processingMethod) — need the
    // actual text/number, not just the OID, so both are captured here.
    setIfPresent('count', m['count']);
    if (m['oidCount'] != null) this.store.setValue('countCode', m['oidCount']);
    setIfPresent('countType', m['countType']);
    if (m['oidCountType'] != null) this.store.setValue('countTypeCode', m['oidCountType']);
    setIfPresent('process', m['process']);
    if (m['oidProcess'] != null) this.store.setValue('processCode', m['oidProcess']);

    // Recipe info lives at the top level of the detail record, not metadata
    if (detail.recipeSeries) {
      this.store.setValue('recipeCode', detail.recipeSeries);
      if (detail.oidContentRecipeType != null) {
        this.store.setValue('recipeTypeCode', detail.oidContentRecipeType);
      }
      this.store.setValue('recipeCodeMeta', {
        contentRecipeSeries: detail.contentRecipeSeries,
        oidContentRecipeType: detail.oidContentRecipeType,
        recipeSeriesTempOid: null,
      });
    }
  }

  /**
   * Copies a picked Datatex yarn onto the current form.
   *
   * A stored Apparel item records its UGG selections as CODES in metadata
   * ("YCS": "150", "SPM": "RSCMB") with a companion "<UGG>_DESC", while the
   * wizard's fields are keyed by the lookup row's OID. So each code is
   * resolved back to its row before being set -- in parallel, since a form
   * carries up to nine of them.
   *
   * contentComponents[] (the breakdown, already expanded) comes off the
   * record as is. Colours and compositions need resolving: the colour rows
   * carry a join-row oid and the composition rows the COMP code, not the
   * lookup oids the payload takes.
   *
   * Everything is best-effort per field. A code the lookup no longer
   * resolves leaves that one field blank rather than failing the whole
   * copy -- the user is filling a form, not restoring a backup.
   *
   * Used both for the "start from an existing yarn" copy and to reload a
   * DRAFT/REJECTED item's own values for editing (see startEdit).
   */
  private async applyApparelSourceYarn(oid: number): Promise<void> {
    const cfg = this.store.currentConfig();
    const itemTypeCode = cfg?.id;
    if (!cfg || !itemTypeCode) return;

    const raw = await this.inventory.getApparelItemRaw(oid);
    if (!raw) return;

    const meta = (raw['metadata'] as Record<string, string> | undefined) ?? {};
    const text = (v: unknown): string => (v == null ? '' : String(v).trim());
    // The record isn't consistent about where a value lives: some sit in
    // metadata, some at the top level of the DTO (the same names the create
    // request uses), and the casing varies. First non-empty one wins.
    const first = (...keys: string[]): string => {
      for (const k of keys) {
        const v = text(meta[k]) || text(raw[k]);
        if (v) return v;
      }
      return '';
    };

    // ── UGG attribute fields, resolved code -> row in parallel ──────────
    const COLOR_UGG_KEYS = new Set(['SCL', 'FCL', 'HCL', 'ECL']);
    const codeOf = (ugg: string) => first(ugg, ugg.toLowerCase());
    const descOf = (ugg: string) => first(`${ugg}_DESC`, `${ugg.toLowerCase()}Desc`);
    const resolvable = cfg.fields.filter((f) => {
      const ugg = f.lov?.key;
      return (
        !!ugg &&
        APPAREL_ATTRIBUTE_UGG_KEYS.has(ugg) &&
        ugg !== 'COMP' &&
        !COLOR_UGG_KEYS.has(ugg) &&
        (!!codeOf(ugg) || !!descOf(ugg))
      );
    });

    // Yarn System (and Plant) rows aren't always kept per item type, so a
    // lookup scoped to this form's type can come back empty for a value
    // that exists. Each field tries the narrowest match first and widens:
    // code within this type, code across types, then the same two by the
    // stored description.
    await Promise.all(
      resolvable.map(async (f) => {
        const ugg = f.lov!.key;
        const attempts: [string | null, 'lookupCode' | 'description', string][] = [
          [itemTypeCode, 'lookupCode', codeOf(ugg)],
          [null, 'lookupCode', codeOf(ugg)],
          [itemTypeCode, 'description', descOf(ugg)],
          [null, 'description', descOf(ugg)],
        ];
        for (const [type, by, value] of attempts) {
          if (!value) continue;
          try {
            const row = await this.lov.resolveLookup(type, ugg, by, value);
            if (row) {
              this.store.setValue(f.key, row.value, row);
              return;
            }
          } catch {
            // Try the next, wider match.
          }
        }
        // Nothing matched: the field stays blank for the user to pick.
      }),
    );

    // ── Colors: resolved by colorCode to the colour's own lookup row ────
    // A record's colors[] rows carry the item↔colour JOIN row oid (e.g.
    // 13926), not the colour's lookup oid that colorOids expects — sending
    // it made the preview/create look up the wrong colour, or none. Each
    // colour is resolved through its colorCode (description as fallback)
    // against the form's own colour group, giving the oid the colour
    // dropdown itself would. A colour that doesn't resolve is left out
    // rather than sent under a wrong oid; the user can add it again.
    const colors = (raw['colors'] as Record<string, unknown>[] | undefined) ?? [];
    if (colors.length) {
      for (const f of cfg.fields) {
        if (!f.lov || !COLOR_UGG_KEYS.has(f.lov.key)) continue;
        const ugg = f.lov.key;
        const resolved = await Promise.all(
          colors.map(async (c): Promise<LovOption | null> => {
            const code = text(c['colorCode']);
            const desc = text(c['colorDescription']);
            const attempts: [string | null, 'lookupCode' | 'description', string][] = [
              [itemTypeCode, 'lookupCode', code],
              [null, 'lookupCode', code],
              [itemTypeCode, 'description', desc],
              [null, 'description', desc],
            ];
            for (const [type, by, value] of attempts) {
              if (!value) continue;
              try {
                const row = await this.lov.resolveLookup(type, ugg, by, value);
                if (row?.code) return { ...row, meta: { lookupCode: code || undefined } };
              } catch {
                // try the next, wider match
              }
            }
            return null;
          }),
        );
        const asOptions = resolved.filter((o): o is LovOption => o != null);
        if (!asOptions.length) continue;
        if (f.control === 'multiselect') {
          this.store.setValue(f.key, asOptions);
        } else {
          this.store.setValue(f.key, asOptions[0].value, asOptions[0]);
        }
      }
    }

    // ── Composition table: COMP codes resolved to lookup rows ───────────
    const compositions = (raw['compositions'] as Record<string, unknown>[] | undefined) ?? [];
    if (compositions.length) {
      const rows = await Promise.all(
        compositions.map(async (c): Promise<CompositionRow | null> => {
          const code = text(c['compositionCode']);
          const label = text(c['compositionDescription']) || code;
          // "100%" -> 100. Ratio arrives as a display string on this DTO.
          const ratio = Number.parseFloat(text(c['ratio']).replace('%', '')) || 0;
          try {
            const row = await this.lov.resolveByCode(itemTypeCode, 'COMP', code);
            return row ? { value: row.value, label: row.label, ratio, code: row.code } : null;
          } catch {
            return null;
          }
        }),
      );
      const resolved = rows.filter((r): r is CompositionRow => r != null);
      if (resolved.length) this.store.setValue('content', resolved);
    }

    // ── Content breakdown: reuse the source yarn's own BCP ──────────────
    const bcpCode = text(raw['bcpCode']) || text(meta['BCP']);
    const breakdown = (raw['contentComponents'] as Record<string, unknown>[] | undefined) ?? [];
    if (bcpCode) {
      try {
        // BCP rows aren't always stored per item type, so a lookup scoped
        // to this type can miss one that exists: widen before giving up.
        const bcp =
          (await this.lov.resolveLookup(itemTypeCode, 'BCP', 'lookupCode', bcpCode).catch(() => null)) ??
          (await this.lov.resolveLookup(null, 'BCP', 'lookupCode', bcpCode).catch(() => null));
        if (!bcp?.code) {
          // Still reusing that BCP, referenced by code alone — the API takes
          // bcpCode when no oid is at hand. The record's own breakdown rows
          // stand in for the display.
          this.store.setValue('contentBreakdownMode', 'existing');
          this.store.setValue('contentBreakdownMasterCode', bcpCode);
          this.store.setValue('contentBreakdownMasterLabel', text(meta['BCP_DESC']) || bcpCode);
          this.store.setValue(
            'contentBreakdown',
            [...breakdown]
              .sort((a, b) => Number(a['componentSequence'] ?? 0) - Number(b['componentSequence'] ?? 0))
              .map((c) => ({
                certificateLabel: text(c['certificateOriginal']) || undefined,
                brandLabel: text(c['brandOriginal']) || undefined,
                prefix: text(c['prefixOriginal']),
                fiberLabel: text(c['fiberOriginal']) || undefined,
                postfix: text(c['postfixOriginal']),
                ratio: Number(c['ratio'] ?? 0),
              })),
          );
        }
        if (bcp?.code) {
          this.store.setValue('contentBreakdownMode', 'existing');
          this.store.setValue('contentBreakdownMasterOid', bcp.code);
          this.store.setValue('contentBreakdownMasterLabel', text(meta['BCP_DESC']) || bcp.label);
          this.store.setValue('contentBreakdownMasterCode', bcpCode);
          // Fetched from the BCP endpoint rather than read off the record:
          // only the endpoint's rows carry each component's compositionOid,
          // which the create/update payload needs as compositions[]. The
          // record's own expanded rows remain the fallback.
          let fromBcp: ContentComponentRow[] = [];
          try {
            const comps = await this.apparelBcpsApi.components(Number(bcp.code), bcpCode);
            fromBcp = [...comps]
              .sort((a, b) => (a.componentSequence ?? 0) - (b.componentSequence ?? 0))
              .map((c) => ({
                certificateLabel: text(c.certificateOriginal) || undefined,
                brandLabel: text(c.brandOriginal) || undefined,
                prefix: text(c.prefixOriginal),
                fiberLabel: text(c.fiberOriginal) || undefined,
                postfix: text(c.postfixOriginal),
                ratio: Number(c.ratio ?? 0),
                compositionOid: c.compositionOid ?? undefined,
              }));
          } catch {
            // Fall through to the record's own rows.
          }
          // The item's own ratios win over the BCP's stored ones where both
          // exist (an edited item may have changed them), matched by order.
          const own = [...breakdown].sort(
            (a, b) => Number(a['componentSequence'] ?? 0) - Number(b['componentSequence'] ?? 0),
          );
          if (fromBcp.length) {
            this.store.setValue(
              'contentBreakdown',
              fromBcp.map((r, i) => (own[i]?.['ratio'] != null ? { ...r, ratio: Number(own[i]['ratio']) } : r)),
            );
          } else this.store.setValue(
            'contentBreakdown',
            [...breakdown]
              .sort((a, b) => Number(a['componentSequence'] ?? 0) - Number(b['componentSequence'] ?? 0))
              .map((c) => ({
                certificateLabel: text(c['certificateOriginal']) || undefined,
                brandLabel: text(c['brandOriginal']) || undefined,
                prefix: text(c['prefixOriginal']),
                fiberLabel: text(c['fiberOriginal']) || undefined,
                postfix: text(c['postfixOriginal']),
                ratio: Number(c['ratio'] ?? 0),
              })),
          );
        }
      } catch {
        // Falls through to the empty "create new" table.
      }
    }

    // ── Plain values ────────────────────────────────────────────────────
    const set = (key: string, v: unknown) => {
      if (text(v)) this.store.setValue(key, text(v));
    };
    set('uom', first('primaryUom', 'PRIMARY_UOM', 'primaryUOM') || raw['uom']);
    // Secondary UOM is carried over too (UAT #11). On RSY/MLY the form locks
    // it to BAG regardless; elsewhere the source's own value is kept.
    set('uomSecondary', first('secondaryUom', 'SECONDARY_UOM', 'secondaryUOM', 'uomSecondary'));
    set('specYarnCount', first('yarnCount', 'YARN_COUNT', 'specYarnCount', 'yarnCountValue'));
    set('numberOfPly', first('noOfPly', 'NO_OF_PLY', 'numberOfPly', 'ply'));

    // HS code comes across as plain code + description. The row oid is
    // left for HsCodeField to re-resolve against THIS item type's catalog
    // -- for DSY the code is an RSY/FIL row, which a DSY item can't
    // reference by oid. A previous manual entry is dropped with it, so a
    // new yarn's code shows rather than the hand-typed one.
    this.store.setValue('hsCodeOid', null);
    this.store.setValue('hsCode', text(raw['hsCode']) || null);
    this.store.setValue('hsDescription', text(raw['hsCodeDesc']) || null);
    // DSY locks a code that came from its source yarn; without one, the
    // user picks from the HS list (see HsCodeField.locked).
    this.store.setValue('hsFromSource', !!text(raw['hsCode']));
  }

  /** What is left of 100% across the components already added, floored at
   *  0. Feeds the add dialog so a new component opens on the remainder. */
  protected remainingRatio = computed(() => {
    const used = this.store.components().reduce((sum, c) => sum + (c.ratio ?? 0), 0);
    return Math.max(0, 100 - used);
  });

  // Outer yarn (or generic component) added via the + dialog
  protected onComponentAdd(row: ComponentRow): void {
    // addComponent rebalances row 0 itself — see WizardStore.balanced().
    this.store.addComponent(row);
    this.componentDialogOpen.set(false);
  }

  // Inner yarn (Covering) added via its own dialog — seeds locked row 0 at 100%
  protected onInnerYarnAdd(row: ComponentRow): void {
    const seeded: ComponentRow = {
      itemCode: row.itemCode,
      oid: row.oid,
      description: row.description,
      ratio: 100,
      isOuterYarn: false,
      locked: true,
    };
    // Replace any existing components — inner yarn is always the foundation
    this.store.setComponents([seeded]);
    this.innerDialogOpen.set(false);
  }

  /**
   * Keyboard shortcuts for the card steps (Segment, Type), the same on the
   * Oracle and Datatex forms: 1–9 picks the matching card, arrow keys move
   * focus between cards, and Enter/Space picks the focused one (native
   * button behaviour). Listened for on the document so it works whether or
   * not a card has focus; keys typed into a field, or pressed with a
   * modifier (browser/OS shortcuts), are left alone.
   */
  protected onCardKey(e: KeyboardEvent): void {
    if (this.sourceCtx.active() === 'cms') return;
    const kind = this.currentStep()?.kind;
    if (kind !== 'segment' && kind !== 'type') return;
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;

    if (/^[1-9]$/.test(e.key)) {
      const i = Number(e.key) - 1;
      if (kind === 'segment') {
        const seg = this.segments()[i];
        if (!seg) return;
        e.preventDefault();
        this.chooseSegment(seg);
      } else {
        if (this.typesLoading()) return;
        const t = this.types()[i];
        if (!t) return;
        e.preventDefault();
        this.chooseType(t.id);
      }
      return;
    }

    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    const cards = Array.from(this.hostEl.querySelectorAll<HTMLElement>('.wz__panel .wz__card'));
    if (!cards.length) return;
    e.preventDefault();
    const cur = cards.indexOf(document.activeElement as HTMLElement);
    const next = cur < 0 ? (step > 0 ? 0 : cards.length - 1) : (cur + step + cards.length) % cards.length;
    cards[next].focus();
  }

  /**
   * Ctrl+Enter (⌘+Enter on Mac) anywhere in the wizard: Continue on a form
   * step, Submit / Save on Review — the same button the footer shows, and
   * only when that button would be enabled.
   */
  protected onWizardKey(e: KeyboardEvent): void {
    if (this.sourceCtx.active() === 'cms') return;
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return;
    if (this.submitResult()?.autoApproved) return;
    const kind = this.currentStep()?.kind;
    e.preventDefault();
    if (kind === 'review') {
      if (this.allValid() && !this.submitting()) void this.submit();
      return;
    }
    if (kind === 'fields' || kind === 'components' || kind === 'organizations') this.next();
  }

  protected chooseSegment(s: SegmentOption): void {
    this.segment.set(s);
    this.selectedOrgIds.set(new Set()); // reset — orgs are scoped to the new segment's erpSource
    this.next();
  }

  protected toggleOrg(id: number): void {
    this.selectedOrgIds.update((cur) => {
      const next = new Set(cur);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  protected toggleAllOrgs(): void {
    const all = this.organizations();
    const allSelected = all.length > 0 && all.every((o) => this.selectedOrgIds().has(o.organizationId));
    this.selectedOrgIds.set(allSelected ? new Set() : new Set(all.map((o) => o.organizationId)));
  }

  protected chooseType(id: string): void {
    this.selectedType.set(id);
    this.store.setConfig(this.isApparel() ? getApparelConfig(id) : getConfig(id));
    this.next();
  }

  /**
   * Loads an existing DRAFT/REJECTED item back into the wizard for editing,
   * triggered by ?editOid=<oid> on this route (see the constructor).
   *
   * Saving goes to the update endpoint for the item's source (see
   * submit()/submitApparel()), keyed by this.editingOid().
   *
   * Best-effort, not a faithful re-derivation of every field: it sets the
   * segment/type/organizations the item already has, then spreads the raw
   * `metadata` map straight into the store. This works because the
   * Attributes tab (see item-detail-panel.ts's attributeGroups()) already
   * reads metadata keys that are the SAME keys the various *.config.ts
   * field defs use (count, countType, process, finish, nature, color,
   * shade, claim, ...), so most Details-step fields land correctly without
   * per-type mapping code. Content rows and Twisting/Covering components
   * are rebuilt below; Dyed's locked source-yarn row is not (see there).
   */
  private async startEdit(oid: number): Promise<void> {
    this.editLoading.set(true);
    this.editError.set(null);
    try {
      // A direct link (?editOid=) skips the Edit button's own check, so the
      // same rule is applied here before anything is loaded. The API would
      // refuse the save anyway; this says so up front. CMS has its own wizard.
      const activeSource = this.sourceCtx.active();
      if (activeSource !== 'cms' && !this.access.canCreateItemFor(activeSource)) {
        this.editError.set("Your account can't edit items in this system.");
        return;
      }
      const detail = await this.inventory.getDetailByOid(oid);
      if (!detail) {
        this.editError.set('Could not load this item — it may have been removed.');
        return;
      }
      this.editingOid.set(oid);

      const erpSource = this.sourceCtx.active();
      const seg = SEGMENTS.find((s) => s.erpSource === erpSource) ?? null;
      if (seg) this.segment.set(seg);

      // A Datatex record names its type as itemTypeCode (folded into
      // metadata by mapDatatexDetail); Oracle's as formType.
      const formType = String(detail.metadata?.[this.isApparel() ? 'itemTypeCode' : 'formType'] ?? '');
      const cfg = this.isApparel()
        ? hasApparelConfig(formType) ? getApparelConfig(formType) : null
        : getConfig(formType);
      if (!cfg) {
        this.editError.set(`Unknown item type "${formType}" — can't open this item for editing.`);
        return;
      }
      this.selectedType.set(formType);
      this.store.setConfig(cfg);
      this.selectedOrgIds.set(new Set(detail.organizationOids ?? []));

      if (this.isApparel()) {
        // Datatex metadata is keyed by UGG code, not by the wizard's field
        // keys, so spreading it into the store (as Oracle does below) would
        // fill nothing. The "start from an existing yarn" fill already
        // knows how to turn a Datatex record back into form values -- the
        // item being edited is simply its own source.
        this.store.editMode.set(true);
        await this.applyApparelSourceYarn(oid);
        const firstFieldIndex = this.steps().findIndex((s) => s.kind === 'fields' && s.id !== 'source');
        if (firstFieldIndex >= 0) this.stepIndex.set(firstFieldIndex);
        this.maxReached.set(this.steps().length - 1);
        this.previewNow();
        return;
      }

      // Marks the store as editing an existing item (unlocks the HS code on
      // Dyed so its description can be corrected, relaxes the yarn picker).
      this.store.editMode.set(true);
      await this.populateOracleForm(detail, cfg, 'edit');
      const md = (detail.metadata ?? {}) as Record<string, unknown>;

      // ── Components (Covering, Twisting/Doubling): the item's components
      // come back as its sub-assemblies — the component item's oid, code,
      // description and its ratio as a fraction (0.2 = 20%). Ordered by
      // row oid, i.e. the order they were saved in, which is the order the
      // table had when the item was created.
      //
      // Not recoverable: which rows were marked "outer yarn". Neither
      // subAssemblies nor metadata.componentItems carry that flag, so every
      // row loads unticked and the user re-ticks it before resubmitting.
      //
      // Dyed's single row is its source yarn — handled separately below.
      if (cfg.componentTable && formType !== 'DYED_YARN' && detail.subAssemblies?.length) {
        const rows: ComponentRow[] = [...detail.subAssemblies]
          .sort((a, b) => (a.oid ?? 0) - (b.oid ?? 0))
          .filter((sa) => sa.subInventoryItemOid != null)
          .map((sa) => ({
            oid: sa.subInventoryItemOid,
            itemCode: sa.subInventoryItemCode,
            description: sa.subInventoryItemDescription,
            ratio: Math.round((sa.ratio ?? 0) * 10000) / 100,
            isOuterYarn: false,
          }));
        this.store.setComponents(rows);
      }

      // ── Dyed: the source (base) yarn. It is the item's one sub-assembly
      // (and metadata.sourceInventoryItemOid). Select Yarn is filled with
      // it and its locked component row seeded, so the item's
      // sourceInventoryItemOid is sent again — without running the
      // source-yarn copy, which would overwrite the edited item's own
      // attributes (UOM, nature, claim, HS code…) with the base yarn's.
      if (formType === 'DYED_YARN') {
        const metaSrc = Number(md['sourceInventoryItemOid']);
        const sa =
          detail.subAssemblies?.find((x) => !Number.isNaN(metaSrc) && x.subInventoryItemOid === metaSrc) ??
          detail.subAssemblies?.[0];
        let srcOid: number | null = sa?.subInventoryItemOid ?? (Number.isNaN(metaSrc) ? null : metaSrc);
        let srcCode = sa?.subInventoryItemCode ?? '';
        let srcDesc = sa?.subInventoryItemDescription ?? '';
        if (srcOid != null && !srcDesc) {
          // Only the oid on record: read the yarn itself for its name.
          try {
            const src = await this.inventory.getDetailByOid(srcOid);
            srcDesc = src?.description ?? '';
            srcCode = src?.itemCode ?? srcCode;
          } catch {
            // left without a name below
          }
        }
        if (srcOid != null && srcDesc) {
          this.sourceYarnSeededForEdit = srcOid;
          this.store.setComponents([sourceYarnToComponent(srcDesc, srcOid)]);
          this.store.setValue('sourceYarn', srcDesc);
          this.store.setValue('sourceYarnItemCode', srcCode);
          this.store.setValue('sourceYarnOid', srcOid);
        } else {
          srcOid = null;
        }
      }

      // Jump straight to the first Details/Components step — segment, org
      // and type are already set above, so there's nothing to confirm on
      // those screens for an edit.
      // (Yarn's "Select existing yarn" step has nothing to offer an edit.)
      const firstFieldIndex = this.steps().findIndex((s) => (s.kind === 'fields' && s.id !== 'source') || s.kind === 'components');
      if (firstFieldIndex >= 0) this.stepIndex.set(firstFieldIndex);
      this.maxReached.set(this.steps().length - 1);
      this.previewNow();
    } catch {
      this.editError.set('Could not load this item for editing.');
    } finally {
      this.editLoading.set(false);
    }
  }

  /** Yarn's "Select existing yarn": copies the picked item onto the form. */
  private async copyYarn(oid: number): Promise<void> {
    const cfg = this.store.currentConfig();
    if (!cfg) return;
    try {
      const detail = await this.inventory.getDetailByOid(oid);
      // The pick may have been cleared or changed while this was loading.
      if (!detail || this.store.value('sourceYarnOid') !== oid) return;
      await this.populateOracleForm(detail, cfg, 'copy');
    } catch {
      // Best-effort: whatever could not be copied is left for the user to fill.
    }
  }

  /**
   * Fills the Oracle form from an existing item's detail record: the same
   * work whether the item is being edited ('edit') or used as the starting
   * point of a new one ('copy' -- Yarn's "Select existing yarn"). A copy
   * adds to what is already on the form (the picked yarn itself, the mode
   * choice) instead of replacing it, and leaves out the recipe, which
   * belongs to the item rather than to what it is made of.
   */
  private async populateOracleForm(detail: ItemDetail, cfg: YarnTypeConfig, mode: 'edit' | 'copy'): Promise<void> {
      const md = (detail.metadata ?? {}) as Record<string, unknown>;
      const copy = mode === 'copy';
      // The record names some selections by their OID under an `oid…` key
      // (oidCount, oidProcess…) rather than the `<field>Code` companion the
      // wizard reads. Mapped across where the companion is absent.
      const oidCompanions: Record<string, unknown> = {};
      for (const [field, oidKeys] of Object.entries({
        group: ['oidYarnGroup', 'oidGroup'],
        count: ['oidCount'],
        countType: ['oidCountType'],
        process: ['oidProcess'],
        color: ['oidColor'],
        shade: ['oidShade'],
      })) {
        if (md[`${field}Code`] != null && md[`${field}Code`] !== '') continue;
        const k = oidKeys.find((x) => md[x] != null && md[x] !== '');
        if (k) oidCompanions[`${field}Code`] = md[k];
      }
      this.store.load({
        // A copy keeps what the form already holds (the picked yarn, the
        // Start new / Select existing choice); an edit starts from nothing.
        ...(copy ? this.store.values() : {}),
        ...md,
        ...oidCompanions,
        // metadata.content is a display string; the Content rows are
        // rebuilt from contentComponents below.
        content: [],
        // TPI is stored as `tpi`; the form's field is tpiDraft.
        ...(md['tpi'] != null && md['tpiDraft'] == null ? { tpiDraft: md['tpi'] } : {}),
        uom: detail.uom,
        isTraceable: detail.isTraceable,
        // metadata carries this as the string "false", which the toggle
        // would read as true — the detail record's own boolean wins.
        isSpecialItem: detail.isSpecialItem,
        hsCode: detail.hsCode ?? undefined,
        hsDescription: detail.hsCodeDesc ?? undefined,
        ...(copy ? {} : { recipeCode: detail.recipeSeries ?? undefined }),
      });

      // ── Source: the API records which source variant an item already is
      // as separate booleans rather than one field — resolve them back to
      // whichever exact label the Source LOV uses, so the radio shows it
      // selected rather than blank. Only meaningful where Source is a real
      // choice on this form (Ecru) — Dyed/Twisting/Covering force it to
      // 'Local' via `derive`, which already wins over anything set here.
      const sourceField = cfg.fields.find((f) => f.key === 'source' && !f.derive);
      if (sourceField) {
        const guess = detail.isLocalItem
          ? 'Local'
          : detail.isImportItem || detail.isImported
            ? 'Import'
            : detail.isThirdPartyItem
              ? 'Third Party'
              : null;
        if (guess) {
          try {
            const options = await this.lov.sourceOptions();
            const match = options.find((o) => o.label.trim().toLowerCase() === guess.toLowerCase());
            if (match) this.store.setValue('source', match.value, match);
          } catch {
            // Leave Source unset; the user can pick it.
          }
        }
      }

      // ── Item attributes (Nature, Shade tag, Special treatment, Strength,
      // Claim) — see setItemAttributes.
      await this.setItemAttributes(
        md,
        ['nature', 'shadeTag', 'specialTreatment', 'strength', 'claim'].filter((k) => cfg.fields.some((f) => f.key === k)),
      );

      // ── Shade: only its name is on the record. Looked up within the
      // item's colour so the shade's id (shadeOid) is sent again on save.
      // A composite name (Covering/Twisting: "A/B") matches no single shade
      // and is left as text.
      if (cfg.fields.some((f) => f.key === 'shade') && md['shade']) {
        try {
          const shade = await this.lov.resolveShade(String(md['shade']), (md['colorCode'] as string) ?? null);
          if (shade) this.store.setValue('shade', shade.label, shade);
        } catch {
          // left as the plain name
        }
      }

      // ── Recipe (Dyed): the item's recipe type is selected and its existing
      // recipe code filled in, with the series details the save payload
      // needs. Generate is then only for a new code. The type goes in
      // first: the recipe-code field clears a code whose type doesn't
      // match the selected one.
      if (!copy && cfg.fields.some((f) => f.key === 'recipeType') && detail.oidContentRecipeType != null) {
        try {
          const types = await this.lov.recipeTypeOptions();
          const t = types.find((o) => o.code === String(detail.oidContentRecipeType));
          if (t) this.store.setValue('recipeType', t.value, t);
          else this.store.setValue('recipeTypeCode', String(detail.oidContentRecipeType));
        } catch {
          this.store.setValue('recipeTypeCode', String(detail.oidContentRecipeType));
        }
      }
      if (!copy && detail.recipeSeries) {
        this.store.setValue('recipeCode', detail.recipeSeries);
        const tempOid = md['recipeSeriesTempOid'] != null && md['recipeSeriesTempOid'] !== '' ? Number(md['recipeSeriesTempOid']) : NaN;
        this.store.setValue('recipeCodeMeta', {
          contentRecipeSeries: detail.contentRecipeSeries,
          oidContentRecipeType: detail.oidContentRecipeType,
          recipeSeriesTempOid: Number.isNaN(tempOid) ? null : tempOid,
        });
        // Set last: any later pick of Recipe type clears it (WizardStore).
        this.store.setValue('recipeFromItem', true);
      }

      // ── Buyer: the detail carries buyerId (the buyer's oid) and
      // buyerName. The field stores the buyer's employee code as its value
      // and the oid as its <key>Code companion (what the payload sends as
      // buyerOid), so the option is looked up — by oid, then by name — to
      // show it as selected. If it isn't in the list, the name and oid are
      // set directly: the field shows the name and the payload still
      // carries the right buyerOid.
      const buyerField = cfg.fields.find((f) => f.key === 'buyer');
      const buyerId = detail.buyerId ?? (detail.metadata?.['buyerId'] != null ? Number(detail.metadata['buyerId']) : null);
      const buyerName = (detail.buyerName ?? '').trim();
      if (buyerField && (buyerId != null || buyerName)) {
        try {
          const options = await this.lov.buyerOptions();
          const match =
            (buyerId != null ? options.find((o) => o.code === String(buyerId)) : undefined) ??
            (buyerName ? options.find((o) => o.label.trim().toUpperCase() === buyerName.toUpperCase()) : undefined);
          if (match) {
            this.store.setValue('buyer', match.value, match);
          } else if (buyerName) {
            this.store.setValue('buyer', buyerName, buyerId != null ? { value: buyerName, label: buyerName, code: String(buyerId) } : undefined);
          }
        } catch {
          if (buyerName) {
            this.store.setValue('buyer', buyerName, buyerId != null ? { value: buyerName, label: buyerName, code: String(buyerId) } : undefined);
          }
        }
      }

      // ── Content: the structured breakdown comes back as original display
      // text only (certificateOriginal/brandOriginal/fiberOriginal), not the
      // oids the editable table needs to show a row as actually selected —
      // resolve each back to its catalog row by an exact (case-insensitive)
      // name match, same lookups the Content step itself uses. Best-effort
      // per row/field: anything that doesn't resolve leaves that one cell
      // blank for the user to re-pick, rather than failing the whole load.
      if (cfg.fields.some((f) => f.key === 'content' && f.control === 'contentMaster') && detail.contentComponents?.length) {
        try {
          const rows = await Promise.all(
            [...detail.contentComponents]
              .sort((a, b) => (a.componentSequence ?? 0) - (b.componentSequence ?? 0))
              .map(async (c): Promise<ContentComponentRow> => {
                const row: ContentComponentRow = {
                  prefix: c.prefixOriginal ?? '',
                  postfix: c.postfixOriginal ?? '',
                  ratio: c.ratio ?? 0,
                };
                if (c.fiberOriginal) {
                  const fibers = await this.contentFibersApi.list({ search: c.fiberOriginal, isActive: true });
                  const fiber = fibers.find((f) => f.fiberName.trim().toLowerCase() === c.fiberOriginal!.trim().toLowerCase());
                  if (fiber) {
                    row.fiberOid = fiber.oid;
                    row.fiberLabel = fiber.fiberName;
                  }
                }
                if (c.certificateOriginal) {
                  const certs = await this.contentLovsApi.list('CERTIFICATE', { search: c.certificateOriginal, isActive: true });
                  const cert = certs.find((v) => v.lovCode.trim().toLowerCase() === c.certificateOriginal!.trim().toLowerCase());
                  if (cert) {
                    row.certificateOid = cert.oid;
                    row.certificateLabel = cert.lovCode;
                  }
                }
                if (c.brandOriginal && row.fiberOid != null) {
                  const brands = await this.contentLovsApi.list('BRAND', {
                    search: c.brandOriginal,
                    isActive: true,
                    oidFiber: row.fiberOid,
                  });
                  const brand = brands.find((v) => v.lovCode.trim().toLowerCase() === c.brandOriginal!.trim().toLowerCase());
                  if (brand) {
                    row.brandOid = brand.oid;
                    row.brandLabel = brand.lovCode;
                  }
                }
                return row;
              }),
          );
          this.store.setValue('content', rows);
        } catch {
          // Falls through to an empty "add new" table.
        }
      }
  }

  /**
   * Puts item attributes (Nature, Shade tag, Special treatment, Strength,
   * Claim) from a record's metadata back on the form as selected options.
   * Metadata holds the name, and an id as `<key>TypeCode` (natureTypeCode…).
   *
   * Matched by NAME first. The id is only a fallback, and only when exactly
   * one option carries it: the list's `code` is the attribute's
   * valueTypeId, which is shared across values, so matching on it picked
   * the first option for every item — every edit loaded as COTTON / BLACK
   * whatever the item really had (UAT, Dyed form). A record with no name
   * for an attribute leaves the field empty instead of guessing.
   */
  private async setItemAttributes(md: Record<string, unknown>, keys: string[]): Promise<void> {
    await Promise.all(
      keys.map(async (k) => {
        const name = String(md[k] ?? '').trim().toUpperCase();
        const rawId = md[`${k}TypeCode`] ?? md[`${k}Code`];
        const id = rawId != null && rawId !== '' ? String(rawId) : null;
        if (!name && id == null) return;
        try {
          const opts = await this.lov.itemAttributeOptions(k);
          const byId = id != null ? opts.filter((o) => o.code === id) : [];
          const match =
            (name ? opts.find((o) => o.value.trim().toUpperCase() === name || o.label.trim().toUpperCase() === name) : undefined) ??
            (byId.length === 1 ? byId[0] : undefined);
          if (match) this.store.setValue(k, match.value, match);
          else if (name) this.store.setValue(k, String(md[k]).trim());
        } catch {
          if (name) this.store.setValue(k, String(md[k]).trim());
        }
      }),
    );
  }

  /**
   * Sends the description/item-code preview for the form as it stands,
   * straight away — the effect that normally does this waits 400ms after
   * the last change. Called once an edit has finished loading, so the
   * loaded item shows its description just as a new item would.
   */
  private previewNow(): void {
    clearTimeout(this.previewTimer);
    if (this.isApparel()) {
      this.apparelPreviewBody.set(this.buildApparelRequestBody());
      this.previewBody.set(null);
    } else {
      this.previewBody.set(this.buildPreviewBody());
      this.apparelPreviewBody.set(null);
    }
  }

  /**
   * While editing an existing item, the steps before its form — Segment,
   * Organizations, Type, and Datatex's "Start from" — are fixed: choosing
   * the type again rebuilds the form and throws away everything loaded.
   * This is the index of the first step the user may still visit.
   */
  protected firstEditableStep = computed(() => {
    if (this.editingOid() == null) return 0;
    const i = this.steps().findIndex((s) => (s.kind === 'fields' && s.id !== 'source') || s.kind === 'components');
    return i < 0 ? 0 : i;
  });

  protected isStepLocked(i: number): boolean {
    return i < this.firstEditableStep();
  }

  protected next(): void {
    if (this.canContinue() && !this.isLast()) this.stepIndex.update((i) => i + 1);
  }

  protected back(): void {
    // Editing: Back never steps into the locked Type/Organizations steps —
    // from the first editable step it leaves the wizard instead.
    if (this.editingOid() != null && this.stepIndex() <= this.firstEditableStep()) {
      this.leaveEdit();
      return;
    }
    if (this.stepIndex() > 0) this.stepIndex.update((i) => i - 1);
    else this.router.navigate(['/inventory']);
  }

  /** Back to wherever Edit was opened from (Inventory or Requested Items). */
  private leaveEdit(): void {
    if (window.history.length > 1) this.location.back();
    else this.router.navigate(['/requested']);
  }

  protected goTo(i: number): void {
    if (this.isStepLocked(i)) return;
    if (i <= this.maxReached()) this.stepIndex.set(i);
  }

  // Superset of buildPreviewBody() — same field extraction, plus the extra
  // fields the create endpoint needs that the preview endpoint doesn't
  // (group/uom/buyer/orgs/attribute fields/HS code/recipe series/requester).
  private buildCreateBody(): CreateItemRequest | null {
    const type = this.selectedType();
    if (!type) return null;

    const eff = this.store.effective();
    const num = (v: unknown): number | undefined => (v != null && v !== '' ? Number(v) : undefined);
    const str = (v: unknown): string | undefined => (v != null && v !== '' ? String(v) : undefined);

    // Dyed's single yarn already travels as sourceInventoryItemOid — sending
    // it again in components[] would duplicate it, so components[] is
    // Twisting/Covering only.
    const components: PreviewComponent[] = type === 'DYED_YARN'
      ? []
      : this.store
          .components()
          .filter((c) => c.oid != null && (c.ratio ?? 0) > 0)
          .map((c) => ({ inventoryItemOid: c.oid!, ratio: c.ratio!, outerYarn: !!c.isOuterYarn }));

    const recipeMeta = eff['recipeCodeMeta'] as
      | { contentRecipeSeries: number | null; oidContentRecipeType: number | null; recipeSeriesTempOid: number | null }
      | undefined;

    return {
      formType: type,
      sourceInventoryItemOid: type === 'DYED_YARN' ? this.store.components()[0]?.oid : undefined,
      yarnGroupOid: num(eff['groupCode']),
      yarnFinish: type === 'DYED_YARN' ? 'DYED' : str(eff['finish']),
      processOid: num(eff['processCode']),
      countOid: num(eff['countCode']),
      countTypeOid: num(eff['countTypeCode']),
      // Only the Yarn (RAW_WHITE) form has a visible Count field to read
      // this off of -- see parseFilament.
      filament: type === 'RAW_WHITE' ? parseFilament(eff['count']) : undefined,
      colorOid: num(eff['colorCode']),
      shadeOid: num(eff['shadeCode']),
      uom: str(eff['uom']),
      yarnSource: str(eff['source']),
      buyerOid: num(eff['buyerCode']),
      organizationOids: this.selectedOrgs().map((o) => o.organizationId),
      ...this.buildContent(),
      fibers: this.buildFibers(),
      shadeTag: str(eff['shadeTag']),
      specialTreatment: str(eff['specialTreatment']),
      strength: str(eff['strength']),
      nature: str(eff['nature']),
      claim: str(eff['claim']),
      tpi: str(eff['tpiDraft']),
      hsCode: str(eff['hsCode']),
      hsCodeDesc: str(eff['hsDescription']),
      recipeSeries: str(eff['recipeCode']),
      contentRecipeSeries: recipeMeta?.contentRecipeSeries ?? undefined,
      oidContentRecipeType: recipeMeta?.oidContentRecipeType ?? num(eff['recipeTypeCode']),
      recipeSeriesTempOid: recipeMeta?.recipeSeriesTempOid ?? undefined,
      isTraceable: (eff['isTraceable'] as boolean) || undefined,
      isSpecialItem: (eff['isSpecialItem'] as boolean) || undefined,
      components: components.length ? components : undefined,
      employeeCode: this.perms.username() || undefined,
      employeeName: this.perms.fullName() || undefined,
      comments: undefined,
    };
  }

  // Shared by both the live preview and submit — /items/preview and /items
  // take an identical request body. UGG-keyed attribute fields (excluding
  // colors and COMP/content) become `selections`; the color field's oid(s)
  // become `colorOids`; the Content step's rows become `compositions`.
  private buildApparelRequestBody(): ApparelItemRequest | null {
    const type = this.selectedType();
    const cfg = this.store.currentConfig();
    if (!type || !cfg) return null;

    const eff = this.store.effective();
    const num = (v: unknown): number | undefined => {
      if (v == null || v === '') return undefined;
      const n = Number(v);
      return Number.isNaN(n) ? undefined : n;
    };
    const str = (v: unknown): string | undefined => (v != null && v !== '' ? String(v) : undefined);

    const COLOR_UGG_KEYS = new Set(['SCL', 'FCL', 'HCL', 'ECL']);
    const selections: { uggCode: string; lookupOid: number }[] = [];
    let colorOids: number[] = [];

    for (const f of cfg.fields) {
      const uggCode = f.lov?.key;
      // COMP (Content, its own compositions[] entries) is handled
      // separately below, not as a generic selection.
      if (!uggCode || !APPAREL_ATTRIBUTE_UGG_KEYS.has(uggCode) || uggCode === 'COMP') continue;

      if (COLOR_UGG_KEYS.has(uggCode)) {
        const v = eff[f.key];
        if (Array.isArray(v)) {
          // DSY's/FIL's multiselect stores full LovOption objects, each with its own oid
          colorOids = (v as LovOption[]).map((o) => Number(o.code)).filter((n) => !Number.isNaN(n));
        } else {
          const oid = num(eff[`${f.key}Code`]);
          if (oid != null) colorOids = [oid];
        }
        continue;
      }

      const oid = num(eff[`${f.key}Code`]);
      if (oid != null) selections.push({ uggCode, lookupOid: oid });
    }

    // The Composition table only applies when Content reuses an existing
    // BCP -- building a new content breakdown makes it redundant, so it is
    // hidden on screen (see CONTENT_FIELD.visibleWhen) and, here, dropped
    // from the payload too. Read defensively rather than trusting the
    // hidden field to be empty: switching Content back to "new" after
    // filling this table leaves stale rows sitting in the store, since
    // only Content's own field is cleared on a mode switch.
    //
    // For an existing BCP the API wants compositions[] built from that BCP's
    // own components (GET /bcps/components: compositionOid + ratio) -- those
    // pairs are what it stores as the item's composition. The breakdown
    // rows carry compositionOid once loaded, with the ratio as edited on
    // the Content step. The hand-filled Composition table is only the
    // fallback for a breakdown that came back without composition oids.
    const breakdownPairs = ((eff['contentBreakdown'] as ContentComponentRow[]) ?? [])
      .filter((r) => r.compositionOid != null && r.ratio > 0)
      .map((r) => ({ compositionOid: Number(r.compositionOid), ratio: r.ratio }));
    const compositions =
      eff['contentBreakdownMode'] !== 'existing'
        ? []
        : breakdownPairs.length
          ? breakdownPairs
          : ((eff['content'] as CompositionRow[]) ?? [])
              .filter((r) => r.code && r.ratio > 0)
              .map((r) => ({ compositionOid: Number(r.code), ratio: r.ratio }));

    const hsCode = str(eff['hsCode']);
    const hsCodeDescription = str(eff['hsDescription']);

    return {
      itemTypeCode: type,
      companyCode: '100',
      // Backend DTO requires this explicitly — previously omitted entirely,
      // which is what caused the "erpSource must reference a String" 500.
      // Sourced from the segment config (already the single source of
      // truth for erpSource elsewhere — organizations lookup, segment
      // resolution), not a separate hardcoded literal.
      erpSource: this.segment()?.erpSource ?? '',
      // No field currently captures yarn source for Apparel — 'Local' is
      // the only value the API's own examples show. Revisit if that's
      // meant to vary.
      yarnSource: 'Local',
      selections,
      // Omitted rather than sent empty: no composition rows means the item
      // has none to declare, which is not the same as declaring none.
      compositions: compositions.length ? compositions : undefined,
      ...this.buildApparelContent(),
      colorOids,
      primaryUom: str(eff['uom']) ?? '',
      secondaryUom: str(eff['uomSecondary']),
      // conversionRatio: no field currently captures this — omitted.
      yarnCount: num(eff['specYarnCount']),
      noOfPly: num(eff['numberOfPly']),
      // Ring Spun Yarn only -- the field exists on no other form.
      additionalDescriptionInfoOid: type === 'RSY' ? num(eff['additionalInfoCode']) : undefined,
      // The Datatex HS search returns each row's own oid, and the create
      // API prefers it: given hsCodeOid the service validates the row
      // against the selected item type and derives code, description and
      // info from its own record. The three strings below stay as the
      // documented fallback for when no row oid could be resolved.
      hsCodeOid: num(eff['hsCodeOid']),
      hsCode,
      hsCodeDescription,
      hsCodeInfo: hsCode && hsCodeDescription ? `${hsCode}|${hsCodeDescription}` : undefined,
      // The field was removed from Additional Info; the value is always 1.
      standardProductionBatch: 1,
      userName: this.perms.username() || undefined,
    };
  }

  protected async submit(): Promise<void> {
    if (!this.allValid() || this.submitting()) return;
    if (this.isApparel()) return this.submitApparel();

    const body = this.buildCreateBody();
    if (!body) return;

    this.submitting.set(true);
    this.submitError.set(null);
    this.submitErrorCode.set(null);
    try {
      // Editing a DRAFT/REJECTED item updates that same item in place
      // (PUT /inventory-items/update) — no new item, no similarity check.
      const editOid = this.editingOid();
      if (editOid != null) {
        const updated = await this.createApi.update(editOid, body);
        const label = updated?.description ? `"${updated.description}"` : 'The item';
        const stage = String(updated?.itemStage ?? '').toUpperCase();
        this.router.navigate(['/requested'], {
          state: {
            notice: stage.includes('REJECT')
              ? `${label} was updated. Submit it again from Requested Items to send it for approval.`
              : `${label} was updated.`,
          },
        });
        return;
      }

      const result = await this.createApi.create(body);
      this.submitResult.set(result);

      if (result.autoApproved) {
        // Below the similarity threshold — item is live in Inventory
        // already. Stay right here and show a success state instead of
        // navigating away; the user decides what to do next.
        return;
      }

      // At/above the similarity threshold — routed to manual review.
      // Carry a one-shot notice via router state so Requested Items can
      // show it on arrival without any shared-service plumbing.
      const pct = result.topSimilarityPercentage;
      this.router.navigate(['/requested'], {
        state: {
          notice: `"${result.description}" was submitted for review — a ${pct}% match was found in existing inventory.`,
        },
      });
    } catch (err) {
      if (err instanceof ApiError) {
        this.submitError.set(err.detail?.detail || err.message);
        this.submitErrorCode.set(err.detail?.errorCode ?? null);
      } else {
        this.submitError.set('Something went wrong submitting this item. Please try again.');
        this.submitErrorCode.set(null);
      }
    } finally {
      this.submitting.set(false);
    }
  }

  // Apparel has no similarity-check/auto-approve flow — /items creates the
  // draft directly. On success it goes straight to Requested Items with a
  // one-shot notice, same mechanism the yarn "routed to review" path uses.
  private async submitApparel(): Promise<void> {
    const body = this.buildApparelRequestBody();
    if (!body) return;

    this.submitting.set(true);
    this.submitError.set(null);
    this.submitErrorCode.set(null);
    try {
      // Editing a DRAFT/REJECTED item updates that same item in place; only
      // a brand-new item goes through create.
      const editOid = this.editingOid();
      if (editOid != null) {
        const updated = await this.apparelItemsApi.update(editOid, body);
        const desc = typeof updated['description'] === 'string' ? updated['description'] : '';
        const label = desc ? `"${desc}"` : 'The item';
        const stage = String(updated['itemStage'] ?? '').toUpperCase();
        this.router.navigate(['/requested'], {
          state: {
            notice: stage.includes('REJECT')
              ? `${label} was updated. Submit it again from Requested Items to send it for approval.`
              : `${label} was updated.`,
          },
        });
        return;
      }

      const result = await this.apparelItemsApi.create(body);
      const label = result.description ? `"${result.description}"` : 'The item';
      this.router.navigate(['/requested'], {
        state: { notice: `${label} was created and moved to Requested Items.` },
      });
    } catch (err) {
      if (err instanceof ApiError) {
        this.submitError.set(err.detail?.detail || err.message);
        this.submitErrorCode.set(err.detail?.errorCode ?? null);
      } else {
        this.submitError.set('Something went wrong submitting this item. Please try again.');
        this.submitErrorCode.set(null);
      }
    } finally {
      this.submitting.set(false);
    }
  }

  /** Resets the wizard to a blank Segment step so the user can create
   *  another item without a full page reload, after an auto-approved success. */
  protected startOver(): void {
    this.submitResult.set(null);
    this.segment.set(null);
    this.selectedType.set(null);
    this.selectedOrgIds.set(new Set());
    this.store.reset();
    this.stepIndex.set(0);
    this.maxReached.set(0);
  }

  private format(v: unknown): string {
    if (Array.isArray(v)) {
      // Content rows (Certificate/Brand/Content/Prefix/Postfix) build their
      // label from the parts; every other composition row carries one.
      // Composition/content rows read "60% COTTON". Other lists -- the
      // multi-colour field's chosen options -- have no ratio, and printed
      // as "undefined% RED" until this checked for one.
      return (v as (CompositionRow | ContentComponentRow | LovOption)[])
        .map((r) => {
          const label = 'label' in r ? r.label : contentRowLabel(r);
          return 'ratio' in r && typeof r.ratio === 'number' ? `${r.ratio}% ${label}` : label;
        })
        .join(', ');
    }
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v);
  }
}

/**
 * Content table rows -> ContentComponentSelectionDto. fiberOid is required
 * and ratio has a documented 0.01 minimum, so an incomplete row is dropped
 * rather than sent. Shared by both ERPs: the DTO is the same on each.
 */
function toContentSelections(rows: ContentComponentRow[]): ContentComponentSelection[] {
  return rows
    .filter((r) => r.fiberOid != null && r.ratio > 0)
    .map((r) => ({
      certificateOid: r.certificateOid ?? undefined,
      brandOid: r.brandOid ?? undefined,
      prefix: r.prefix?.trim() || undefined,
      fiberOid: r.fiberOid!,
      postfix: r.postfix?.trim() || undefined,
      ratio: r.ratio,
    }));
}
