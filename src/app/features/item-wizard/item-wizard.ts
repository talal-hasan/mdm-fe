import { Component, computed, effect, inject, resource, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ECRU_CONFIG, getConfig, SEGMENTS, SegmentOption } from './Ecru.config';
import { getApparelConfig } from './Apparel.config';
import { ApparelFormTypes } from './apparel-form-types';
import { FormTypes, FormTypeOption } from './form-types';
import { ApparelItems, ApparelItemRequest, ApparelPreviewResult, ApparelCreateResult } from './apparel-items';
import { ItemPreview, PreviewComponent, PreviewFiber, PreviewRequest } from './item-preview';
import { ItemCreate, CreateItemRequest, CreateItemResult } from './item-create';
import { ApiError } from './api-error';
import { Permission } from '../../core/auth/permission';
import { sourceYarnToComponent } from './Dyed.config';
import { WizardStore } from './wizard-store';
import { DynamicField } from './dynamic-field/dynamic-field';
import { ComponentsStep } from './components-step/components-step';
import { ComponentDialog } from './component-dialog/component-dialog';
import { Inventory } from '../inventory/inventory';
import { Organizations, Organization } from './organizations';
import { APPAREL_ATTRIBUTE_UGG_KEYS, CompositionRow, ComponentRow, LovOption } from './wizard.types';

interface UiStep {
  id: string;
  title: string;
  kind: 'segment' | 'organizations' | 'type' | 'fields' | 'components' | 'review';
}

interface SummaryRow {
  label: string;
  value: string;
}

@Component({
  selector: 'app-item-wizard',
  imports: [DynamicField, ComponentsStep, ComponentDialog, RouterLink],
  providers: [WizardStore],
  templateUrl: './item-wizard.html',
  styleUrl: './item-wizard.scss',
})
export class ItemWizard {
  protected store = inject(WizardStore);
  private inventory = inject(Inventory);
  private organizationsApi = inject(Organizations);
  private formTypesApi = inject(FormTypes);
  private apparelFormTypesApi = inject(ApparelFormTypes);
  private previewApi = inject(ItemPreview);
  private createApi = inject(ItemCreate);
  private apparelItemsApi = inject(ApparelItems);
  private perms = inject(Permission);
  private router = inject(Router);

  protected readonly segments = SEGMENTS;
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
        const result = await this.previewApi.preview(params);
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
        const result = await this.apparelItemsApi.preview(params);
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

  // Non-null when the logged-in user's Keycloak role locks them to one
  // source (source:oracle / source:datatex-apparel) — in that case the
  // Segment step is skipped entirely and this segment is auto-selected.
  // null means unrestricted (dev mode, or a user without a source role) —
  // existing free-choice behavior.
  protected allowedSegment = computed<SegmentOption | null>(() => {
    const src = this.perms.source();
    if (!src) return null;
    return SEGMENTS.find((s) => s.erpSource === src) ?? null;
  });
  protected selectedType = signal<string | null>(null);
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

  protected componentsStep = viewChild(ComponentsStep);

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
      rows.push({ label: f.label, value: this.format(v) });
    }
    if (this.store.currentConfig()?.componentTable) {
      const comps = this.store.components();
      if (comps.length) {
        rows.push({
          label: 'Components',
          value: comps.map((c) => `${c.description}${c.ratio != null ? ` (${c.ratio}%)` : ''}`).join(', '),
        });
      }
    }
    return rows;
  });

  constructor() {
    effect(() => this.maxReached.update((m) => Math.max(m, this.stepIndex())));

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
        const body = this.buildApparelRequestBody();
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
        return;
      }
      if (appliedForOid === oid) return; // already applied for this exact selection — skip

      appliedForOid = oid;
      this.store.setComponents([sourceYarnToComponent(description, oid)]);
      void this.applySourceYarn(oid);
    });

    // Auto-select when a segment's organization list resolves to exactly
    // one (currently Apparel — Datatex only has a single org). Keyed by
    // segment id so it fires once per segment, not on every org toggle —
    // otherwise a user manually deselecting the lone org would just have it
    // silently reselected on the next tick.
    let autoSelectedForSegment: string | null = null;

    effect(() => {
      const orgs = this.organizations();
      const seg = this.segment()?.id;
      if (!seg || orgs.length !== 1) return;
      if (autoSelectedForSegment === seg) return;
      autoSelectedForSegment = seg;
      this.selectedOrgIds.set(new Set([orgs[0].organizationId]));
    });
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

    const eff = this.store.effective();
    const num = (v: unknown): number | undefined => (v != null && v !== '' ? Number(v) : undefined);
    const str = (v: unknown): string | undefined => (v != null && v !== '' ? String(v) : undefined);

    const fibers: PreviewFiber[] = ((eff['content'] as CompositionRow[]) ?? [])
      .filter((r) => r.code)
      .map((r) => ({ fiberOid: Number(r.code), percentage: r.ratio || 0 }));

    // Dyed's single yarn already travels as sourceInventoryItemOid — sending
    // it again in components[] would duplicate it, so components[] is
    // Twisting/Covering only.
    const components: PreviewComponent[] = type === 'DYED_YARN'
      ? []
      : this.store
          .components()
          .filter((c) => c.oid != null)
          .map((c) => ({ inventoryItemOid: c.oid!, ratio: c.ratio || 0, outerYarn: !!c.isOuterYarn }));

    return {
      formType: type,
      // Dyed has no visible finish field — it's always DYED for this type.
      // Color is deliberately excluded from Dyed's payload; it's for
      // display/editing only, not part of what drives the description.
      yarnFinish: type === 'DYED_YARN' ? 'DYED' : str(eff['finish']),
      yarnSource: str(eff['source']),
      countOid: num(eff['countCode']),
      countTypeOid: num(eff['countTypeCode']),
      processOid: num(eff['processCode']),
      colorOid: type === 'DYED_YARN' ? undefined : num(eff['colorCode']),
      shadeOid: num(eff['shadeCode']),
      sourceInventoryItemOid: type === 'DYED_YARN' ? this.store.components()[0]?.oid : num(eff['sourceYarnOid']),
      fibers: fibers.length ? fibers : undefined,
      components: components.length ? components : undefined,
      tpi: str(eff['tpiDraft']),
      isSpecialItem: (eff['isSpecialItem'] as boolean) || undefined,
    };
  }

  // Applies a picked source yarn's detail record to the form. Two kinds of
  // fields get set, both only when the source value is non-empty:
  //
  // 1. Visible, user-editable fields (whitelist, never a blanket copy):
  //    color/colorCode, shade, shadeTag, specialTreatment, claim, uom,
  //    isTraceable, recipeSeries + its OID companions. The user can still
  //    change these after the copy.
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
    setIfPresent('color', m['color']);
    if (m['oidColor']) this.store.setValue('colorCode', m['oidColor']);
    setIfPresent('shade', m['shade']);
    setIfPresent('shadeTag', m['shadeTag']);
    setIfPresent('specialTreatment', m['specialTreatment']);
    setIfPresent('claim', m['claim']);
    setIfPresent('uom', detail.uom);
    setIfPresent('isTraceable', detail.isTraceable);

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

  // Outer yarn (or generic component) added via the + dialog
  protected onComponentAdd(row: ComponentRow): void {
    this.store.addComponent(row);
    this.componentsStep()?.redistributeInnerYarnRatio();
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

  protected next(): void {
    if (this.canContinue() && !this.isLast()) this.stepIndex.update((i) => i + 1);
  }

  protected back(): void {
    if (this.stepIndex() > 0) this.stepIndex.update((i) => i - 1);
    else this.router.navigate(['/inventory']);
  }

  protected goTo(i: number): void {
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

    const fibers: PreviewFiber[] = ((eff['content'] as CompositionRow[]) ?? [])
      .filter((r) => r.code)
      .map((r) => ({ fiberOid: Number(r.code), percentage: r.ratio || 0 }));

    // Dyed's single yarn already travels as sourceInventoryItemOid — sending
    // it again in components[] would duplicate it, so components[] is
    // Twisting/Covering only.
    const components: PreviewComponent[] = type === 'DYED_YARN'
      ? []
      : this.store
          .components()
          .filter((c) => c.oid != null)
          .map((c) => ({ inventoryItemOid: c.oid!, ratio: c.ratio || 0, outerYarn: !!c.isOuterYarn }));

    const recipeMeta = eff['recipeCodeMeta'] as
      | { contentRecipeSeries: number | null; oidContentRecipeType: number | null; recipeSeriesTempOid: number | null }
      | undefined;

    return {
      formType: type,
      sourceInventoryItemOid: type === 'DYED_YARN' ? this.store.components()[0]?.oid : num(eff['sourceYarnOid']),
      yarnGroupOid: num(eff['groupCode']),
      yarnFinish: type === 'DYED_YARN' ? 'DYED' : str(eff['finish']),
      processOid: num(eff['processCode']),
      countOid: num(eff['countCode']),
      countTypeOid: num(eff['countTypeCode']),
      colorOid: num(eff['colorCode']),
      shadeOid: num(eff['shadeCode']),
      uom: str(eff['uom']),
      yarnSource: str(eff['source']),
      buyerOid: num(eff['buyerCode']),
      organizationOids: this.selectedOrgs().map((o) => o.organizationId),
      fibers: fibers.length ? fibers : undefined,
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
          // DSY's multiselect stores full LovOption objects, each with its own oid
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

    const compositions = ((eff['content'] as CompositionRow[]) ?? [])
      .filter((r) => r.code)
      .map((r) => ({ compositionOid: Number(r.code), ratio: r.ratio || 0 }));

    const hsCode = str(eff['hsCode']);
    const hsCodeDescription = str(eff['hsDescription']);

    return {
      itemTypeCode: type,
      companyCode: '100',
      // No field currently captures yarn source for Apparel — 'Local' is
      // the only value the API's own examples show. Revisit if that's
      // meant to vary.
      yarnSource: 'Local',
      selections,
      compositions,
      colorOids,
      primaryUom: str(eff['uom']) ?? '',
      secondaryUom: str(eff['uomSecondary']),
      // conversionRatio: no field currently captures this — omitted.
      yarnCount: num(eff['specYarnCount']),
      noOfPly: num(eff['numberOfPly']),
      // hsCodeOid: the HS code browse list only returns hsCode/hsCodeDesc,
      // no oid — omitted until that's available.
      hsCode,
      hsCodeDescription,
      hsCodeInfo: hsCode && hsCodeDescription ? `${hsCode}|${hsCodeDescription}` : undefined,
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
      return (v as CompositionRow[]).map((r) => `${r.ratio}% ${r.label}`).join(', ');
    }
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    return String(v);
  }
}
