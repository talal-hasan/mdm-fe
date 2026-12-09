import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { WizardStore, isImportSource } from '../wizard-store';
import { HsCode } from '../hs-code';
import { resolveHsInput } from '../hs-input';
import { Inventory } from '../../inventory/inventory';
import { FieldDef, toCompositionRows } from '../wizard.types';
import { formatHsCode } from '../../../core/format/hs-code';
import { SourceContext } from '../../../core/auth/source-context';

// HS codes are never typed into an item: Oracle's Apply/Browse and
// Datatex's list are the only sources. A Datatex code that isn't in the
// list is added in Master Data → HS codes (POST /datatex/yarn/hs-codes) and
// then picked here.
type Phase = 'idle' | 'applied' | 'browse';

const str = (v: unknown): string | undefined => (v != null && v !== '' ? String(v) : undefined);

@Component({
  selector: 'app-hs-code-field',
  styleUrl: './hs-code-field.scss',
  template: `
    <div class="hs">
      <p class="hs__hint">
        @if (isImport()) { HS code and description are required for import. }
        @else { HS code is optional — but if you set one, a description is required. }
      </p>

      <!-- code | description, side by side -->
      <div class="hs__pair">
        <div class="hs__col">
          <label class="hs__label">HS code</label>
          <div class="hs__coderow">
            @if (locked()) {
              <div class="hs__code">{{ display(codeStr()) || '—' }}</div>
            } @else if (phase() === 'browse') {
              <!-- option VALUE stays the raw catalog code; only its text is
                   formatted, so selectCode() still looks up by the real key. -->
              <select class="hs__input" (change)="selectCode(asSelect($event).value)">
                <option value="" disabled [selected]="!code()">Select HS code…</option>
                @for (c of codes(); track c) { <option [value]="c" [selected]="c === code()">{{ display(c) }}</option> }
              </select>
            } @else {
              <div class="hs__code">{{ display(codeStr()) || '—' }}</div>
            }
            @if (!browseOnly() && !locked()) {
              <button type="button" class="hs__btn hs__btn--primary" [disabled]="loading()" (click)="apply()">
                {{ loading() ? 'Applying…' : 'Apply HS Code' }}
              </button>
            }
          </div>
        </div>

        <div class="hs__col">
          <label class="hs__label">HS description</label>
          @if (!showDesc()) {
            <div class="hs__readonly hs__readonly--empty">Select a code first</div>
          } @else if (locked() || descMode() === 'single') {
            <div class="hs__readonly" [title]="descStr()">{{ descStr() || '—' }}</div>
          } @else if (descMode() === 'multi') {
            <select class="hs__input" (change)="setDesc(asSelect($event).value)">
              <option value="" disabled [selected]="!desc()">Select description…</option>
              @for (d of descriptions(); track d) { <option [value]="d" [selected]="d === desc()">{{ d }}</option> }
            </select>
          } @else {
            <input class="hs__input" [value]="descStr()" placeholder="Enter HS description" (input)="setDesc(asInput($event).value)" />
          }
        </div>
      </div>

      @if (sourceHasNoHs()) {
        <p class="hs__noMatch">The source yarn has no HS code — select one from the list.</p>
      }
      @if (autoPicked()) {
        <p class="hs__hint">Selected automatically for this item — change it if it doesn't fit.</p>
      }

      @if (noMatchReason()) {
        <p class="hs__noMatch">{{ noMatchReason() }} — browse the list below to pick one.</p>
      }

      @if (!locked()) {
        <div class="hs__links">
          @if (!browseOnly() && phase() !== 'browse') {
            <button type="button" class="hs__link" (click)="browse()">Browse all codes</button>
          }
          @if (phase() === 'browse') {
            <button type="button" class="hs__link" [disabled]="loading()" (click)="refreshList()">{{ loading() ? 'Refreshing…' : 'Refresh codes' }}</button>
          }
          @if (phase() !== 'idle') { <button type="button" class="hs__link" (click)="reset()">Reset</button> }
        </div>
        @if (isDatatex()) {
          <p class="hs__hint">HS code not in the list? It can be added in Master Data → HS codes; then click Refresh codes.</p>
        }
      }
    </div>
  `,
})
export class HsCodeField {
  field = input.required<FieldDef>();

  private store = inject(WizardStore);
  private hs = inject(HsCode);
  private inventory = inject(Inventory);
  private sourceCtx = inject(SourceContext);

  protected phase = signal<Phase>('idle');
  protected loading = signal(false);
  protected codes = signal<string[]>([]);
  protected descriptions = signal<string[]>([]);
  protected descMode = signal<'single' | 'multi' | 'manual'>('multi');
  protected noMatchReason = signal<string | null>(null);

  // Populated when the browse list came from the rule engine's scoped
  // matches (apply() found no exact selection) — selectCode() reads
  // descriptions from here instead of the unscoped /core/hs-codes cache,
  // so the description stays scoped to count/process/content too.
  private scopedDescByCode = new Map<string, string[]>();

  // Datatex HS rows have their own oid, and the create API prefers it:
  // given hsCodeOid the service validates the row against the selected
  // item type and derives code, description and info from its own record
  // rather than trusting three strings from the browser. Keyed by
  // code + description because one code can appear with several.
  private datatexOidByRow = new Map<string, number>();

  private static rowKey(code: string, desc: string): string {
    return `${code}||${desc}`;
  }

  /** Resolves the selected code+description back to its Datatex row oid. */
  private syncDatatexOid(): void {
    if (!this.isDatatex()) return;
    const oid = this.datatexOidByRow.get(HsCodeField.rowKey(this.codeStr(), this.descStr()));
    this.store.setValue('hsCodeOid', oid ?? null);
  }

  protected code = computed(() => this.store.value('hsCode'));
  protected desc = computed(() => this.store.value('hsDescription'));
  protected codeStr = computed(() => (this.code() ?? '') + '');
  protected descStr = computed(() => (this.desc() ?? '') + '');
  protected isImport = computed(() => isImportSource(this.store.value('source')));
  // A description is only ever shown for a code that's actually been set.
  // descMode 'manual' (a free-text description box) survives for one case
  // only: a catalog code that has no description on file, where there'd
  // otherwise be nothing to show and nothing to submit.
  protected showDesc = computed(() => !!this.code());
  protected browseOnly = computed(() => !!this.field().browseOnly);
  protected isDatatex = computed(() => this.sourceCtx.active() === 'datatex-apparel');
  // A locked code+description is set once, by a copy-in (Dyed's and DSY's
  // source-yarn pick), and renders as plain text from then on. Oracle's
  // Dyed is always locked. On Datatex (DSY) the lock holds only for a code
  // that actually came from the source yarn (`hsFromSource`, set by the
  // copy) — a source yarn without one leaves the field open, and the user
  // picks from the same HS list the other Datatex forms use. HS codes are
  // never typed into a Datatex item: a missing one is added in Master Data.
  protected locked = computed(() => {
    if (!this.field().lockedValue) return false;
    // Editing a DRAFT/REJECTED Oracle item: the code was only locked to stop
    // it being changed right after the source-yarn copy; a rejected item must
    // be correctable, so the code and description open up again.
    if (this.store.editMode() && !this.isDatatex()) return false;
    if (!this.isDatatex()) return true;
    return this.store.value('hsFromSource') === true && !!this.codeStr();
  });
  /** DSY whose chosen source yarn had no HS code — said once, above the list. */
  protected sourceHasNoHs = computed(
    () =>
      !!this.field().lockedValue &&
      this.isDatatex() &&
      !this.locked() &&
      !this.codeStr() &&
      !!this.store.value('sourceYarnOid'),
  );
  protected autoPicked = signal(false);

  constructor() {
    // No match endpoint to auto-apply against (Apparel) — skip straight to
    // the browse list instead of showing an Apply button with nothing to do.
    //
    // Deliberately NOT browse(): that is the user's "start over from the
    // full list" action and clears the description. This effect also fires
    // every time the user navigates back to the step, because the wizard
    // rebuilds the field and phase starts at 'idle' again — so calling
    // browse() here wiped a description that was already chosen, leaving
    // the code selected with nothing beside it.
    effect(() => {
      // Locked fields never enter the Apply/Browse machinery at all — the
      // store already holds the final hsCode/hsDescription and the template
      // just reads them straight. Checked inside the effect (not before it's
      // registered) so reading the `field` input never races its binding.
      if (this.locked()) return;
      // Every unlocked Datatex HS field — DSY without a source code included
      // — works from the Datatex HS list.
      if (this.isDatatex() && this.phase() === 'idle') {
        void this.enterBrowse();
        return;
      }
      if (this.field().lockedValue && !this.store.editMode()) return;
      if (this.browseOnly() && this.phase() === 'idle') {
        void this.enterBrowse();
        return;
      }
      // The Apply-flow forms (Oracle) have the equivalent problem for a
      // different reason: descriptions()/descMode() are local component
      // state, not store state, so they reset to [] / 'multi' on every
      // remount. The store still has the right hsDescription, but with an
      // empty options list nothing renders as selected — a code chosen a
      // step ago looked to the user like its description had been
      // dropped, even though the value was never actually lost. Reload
      // the option list for the already-set code so the select (or
      // readonly single-value view) shows the saved choice again.
      if (!this.browseOnly() && this.phase() === 'idle' && this.codeStr()) {
        void this.restoreApplied();
      }
    });
  }

  protected asInput = (e: Event) => e.target as HTMLInputElement;
  protected asSelect = (e: Event) => e.target as HTMLSelectElement;

  /** 8-digit display form (5205.2300). Never applied to a stored value. */
  protected display = (c: string | null | undefined) => formatHsCode(c);

  protected async apply(): Promise<void> {
    this.loading.set(true);
    this.noMatchReason.set(null);
    try {
      // Rebuild group / count / process / content off the components before
      // asking. On Dyed, Twisting and Covering none of those live on the
      // form, so without this the rule engine was being handed a body with
      // nothing in it but the description and could never match.
      const resolved = await resolveHsInput(
        this.store.effective(),
        this.store.components(),
        (oid) => this.inventory.getDetailByOid(oid),
      );
      // The generated description, not the local placeholder — itemDescription
      // is one of the rule engine's own variables.
      const res = await this.hs.suggest(this.store.effective(), this.store.bestDescription(), resolved);
      if (res.hsCode) {
        this.store.setValue('hsCode', res.hsCode);
        // Kept in the store, not just here: this component is rebuilt on
        // every return to the step, and the general catalog it would
        // otherwise reload from needn't hold every description the match
        // offered for this code.
        this.store.setValue('hsDescOptions', res.descriptions);
        this.applyDescriptions(res.descriptions);
        this.phase.set('applied');
      } else {
        this.noMatchReason.set(res.reason ?? 'No matching HS code was found');
        await this.loadScopedOrFullList(res.matches);
        this.phase.set('browse');
      }
    } catch {
      // Match endpoint failed (network/validation) — fall back to letting
      // the user browse the full code list rather than leaving the button
      // stuck on "Applying…" with no way forward.
      this.noMatchReason.set('HS code lookup failed');
      await this.loadList();
      this.phase.set('browse');
    } finally {
      this.loading.set(false);
    }
  }

  protected async selectCode(c: string): Promise<void> {
    this.autoPicked.set(false);
    this.store.setValue('hsDescOptions', null);
    this.store.setValue('hsCode', c);
    this.store.setValue('hsDescription', null);
    const scoped = this.scopedDescByCode.get(c);
    if (scoped) {
      this.applyDescriptions(scoped);
      return;
    }
    const res = await this.hs.descriptions(c);
    this.applyDescriptions(res.descriptions);
  }

  protected setDesc(v: string): void {
    this.autoPicked.set(false);
    this.store.setValue('hsDescription', v || null);
    this.syncDatatexOid();
  }

  /** Reloads the code list, for codes added since the step was opened. */
  protected async refreshList(): Promise<void> {
    this.loading.set(true);
    try {
      this.hs.clearCache();
      await this.loadList();
      const code = this.codeStr();
      if (code) {
        const list = this.scopedDescByCode.get(code) ?? (await this.hs.descriptions(code)).descriptions;
        const saved = this.descStr();
        this.descriptions.set(saved && !list.includes(saved) ? [...list, saved] : list);
      }
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * Datatex's equivalent of Oracle's Apply, run on its own: picks the HS
   * code when the form arrives with none. A catalog holding a single code
   * for this item type is simply taken; otherwise the same rule engine
   * Oracle uses is asked, and its answer is only taken if the code is in
   * this item type's Datatex catalog (anything else would fail the create
   * call's hsCodeOid validation). No match leaves the list for the user.
   */
  private async autoPick(): Promise<void> {
    const codes = this.codes();
    if (!codes.length) return;

    let code: string | null = null;
    let preferredDesc: string | undefined;

    if (codes.length === 1) {
      code = codes[0];
    } else {
      try {
        const eff = this.store.effective();
        // The built breakdown when there is one; the composition table
        // when Content reuses an existing BCP.
        const breakdown = toCompositionRows(eff['contentBreakdown']);
        const rows = breakdown.length ? breakdown : toCompositionRows(eff['content']);
        const res = await this.hs.suggest(eff, this.store.bestDescription(), {
          count: str(eff['yarnCount']) ?? str(eff['yarnCountFilament']),
          rows,
        });
        if (res.hsCode && this.scopedDescByCode.has(res.hsCode)) {
          code = res.hsCode;
          preferredDesc = res.descriptions[0];
        }
      } catch {
        // No auto-pick; the list is still there.
      }
    }

    // The user may have picked something while the rule engine was out.
    if (!code || this.codeStr()) return;

    const list = this.scopedDescByCode.get(code) ?? [];
    this.store.setValue('hsCode', code);
    this.descriptions.set(list);
    this.descMode.set(list.length === 1 ? 'single' : list.length > 1 ? 'multi' : 'manual');
    const desc = preferredDesc && list.includes(preferredDesc) ? preferredDesc : list.length === 1 ? list[0] : null;
    this.store.setValue('hsDescription', desc);
    this.syncDatatexOid();
    this.autoPicked.set(true);
  }

  /**
   * Opens the browse list while keeping whatever is already selected.
   *
   * Used on (re)entry to a browse-only form, and it restores as well as
   * preserves: with a code already in the store — chosen earlier, or copied
   * in from an existing yarn — its description options are reloaded so the
   * saved description renders as the selected one, and the Datatex row oid
   * is re-resolved for the payload.
   */
  private async enterBrowse(): Promise<void> {
    await this.loadList();
    this.noMatchReason.set(null);
    this.phase.set('browse');

    const code = this.codeStr();
    if (!code) {
      // DSY's code is the user's pick from the list (its source had none);
      // the other forms get the automatic suggestion.
      if (this.isDatatex() && !this.field().lockedValue) await this.autoPick();
      return;
    }
    // A saved code that isn't in the catalog (e.g. typed by hand before
    // manual entry was retired) still shows as the selected option.
    if (!this.codes().includes(code)) this.codes.update((c) => [...c, code]);

    const saved = this.descStr();
    const list = this.scopedDescByCode.get(code) ?? (await this.hs.descriptions(code)).descriptions;
    this.descriptions.set(list);
    // applyDescriptions() is not reused here: it clears the description
    // whenever a code has more than one, which is exactly what must not
    // happen to an already-made choice.
    this.descMode.set(list.length === 1 ? 'single' : list.length > 1 ? 'multi' : 'manual');

    if (saved) {
      this.syncDatatexOid();
      return;
    }
    // Nothing saved yet and the code admits only one description — take it,
    // same as applyDescriptions would.
    if (list.length === 1) {
      this.store.setValue('hsDescription', list[0]);
      this.syncDatatexOid();
    }
  }

  /**
   * Reloads the description options for a code the store already has,
   * without disturbing the saved selection.
   *
   * The saved description is appended to the fetched list if the endpoint
   * doesn't happen to include it (e.g. it came from a rule-engine match
   * scoped to count/process/content that the general /descriptions lookup
   * doesn't reproduce) — otherwise a legitimate saved choice could vanish
   * from its own dropdown for having no matching option to render.
   */
  private async restoreDescriptionsFor(code: string): Promise<void> {
    const saved = this.descStr();
    // The options Apply returned for this code, when that's where it came
    // from; the catalog lookup otherwise.
    const applied = this.store.value('hsDescOptions') as string[] | null | undefined;
    const fetched = applied?.length ? applied : (await this.hs.descriptions(code)).descriptions;
    const list = saved && !fetched.includes(saved) ? [...fetched, saved] : fetched;
    this.descriptions.set(list);
    this.descMode.set(list.length === 1 ? 'single' : list.length > 1 ? 'multi' : 'manual');
    if (!saved && list.length === 1) {
      this.store.setValue('hsDescription', list[0]);
    }
    this.syncDatatexOid();
  }

  /** Restores an already-applied code+description on remount — the
   *  Apply-flow counterpart of enterBrowse(). See the constructor effect. */
  private async restoreApplied(): Promise<void> {
    await this.restoreDescriptionsFor(this.codeStr());
    this.phase.set('applied');
  }

  protected async browse(): Promise<void> {
    this.store.setValue('hsDescOptions', null);
    this.scopedDescByCode.clear();
    await this.loadList();
    this.store.setValue('hsDescription', null);
    this.noMatchReason.set(null);
    this.phase.set('browse');
  }

  protected async reset(): Promise<void> {
    this.autoPicked.set(false);
    this.store.setValue('hsDescOptions', null);
    this.store.setValue('hsCode', null);
    this.store.setValue('hsDescription', null);
    this.store.setValue('hsCodeOid', null);
    this.descriptions.set([]);
    this.noMatchReason.set(null);
    this.scopedDescByCode.clear();
    if (this.browseOnly() || this.isDatatex()) {
      await this.loadList();
      this.phase.set('browse');
    } else {
      this.phase.set('idle');
    }
  }

  private async loadList(): Promise<void> {
    // browseOnly() alone isn't enough to pick the Datatex-scoped search —
    // it's also true for Dyed (Oracle) now, whose currentConfig().id is
    // 'DYED_YARN', not a real Datatex item-type code. Gate on the active
    // source too, so Dyed falls through to the plain Oracle /core/hs-codes
    // list below instead of querying Datatex with a meaningless type code.
    if (this.isDatatex()) {
      // Apparel/Datatex: locally synced HS-code rows scoped to the current
      // item type (DSY/FIL/MLY/RSY/SPX) — previously this fell through to
      // the Oracle-side /core/hs-codes master list, which was wrong; that
      // list has no relationship to Datatex item types at all.
      const itemTypeCode = this.store.currentConfig()?.id;
      if (itemTypeCode) {
        const rows = await this.hs.searchDatatex(itemTypeCode);
        this.scopedDescByCode.clear();
        this.datatexOidByRow.clear();
        const codes: string[] = [];
        for (const r of rows) {
          // A description is optional when a code is added in Master Data;
          // '' keeps such a row selectable (and its oid resolvable).
          const d = (r.hsCodeDescription ?? '').trim();
          this.datatexOidByRow.set(HsCodeField.rowKey(r.hsCode, d), r.oid);
          if (!this.scopedDescByCode.has(r.hsCode)) {
            codes.push(r.hsCode);
            this.scopedDescByCode.set(r.hsCode, [d]);
          } else {
            const list = this.scopedDescByCode.get(r.hsCode)!;
            if (!list.includes(d)) list.push(d);
          }
        }
        this.codes.set(codes);
        return;
      }
    }
    const res = await this.hs.list();
    this.codes.set(res.codes);
  }

  // Prefer the rule engine's count/process/content-scoped candidates; only
  // fall back to the full unscoped /core/hs-codes list if the rule engine
  // found nothing relevant at all (e.g. genuinely novel attribute combo).
  private async loadScopedOrFullList(matches: { hsCode: string; hsCodeDesc: string }[]): Promise<void> {
    this.scopedDescByCode.clear();
    if (matches.length === 0) {
      await this.loadList();
      return;
    }
    const codes: string[] = [];
    for (const m of matches) {
      if (!this.scopedDescByCode.has(m.hsCode)) {
        codes.push(m.hsCode);
        this.scopedDescByCode.set(m.hsCode, [m.hsCodeDesc]);
      } else {
        const list = this.scopedDescByCode.get(m.hsCode)!;
        if (!list.includes(m.hsCodeDesc)) list.push(m.hsCodeDesc);
      }
    }
    this.codes.set(codes);
  }

  private applyDescriptions(list: string[]): void {
    this.descriptions.set(list);
    if (list.length === 1) {
      this.descMode.set('single');
      this.store.setValue('hsDescription', list[0]);
      this.syncDatatexOid();
    } else if (list.length > 1) {
      this.descMode.set('multi');
      this.store.setValue('hsDescription', null);
    } else {
      this.descMode.set('manual');
      this.store.setValue('hsDescription', null);
    }
  }
}
