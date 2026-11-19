import { Component, ElementRef, computed, inject, input, output, resource, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import {
  CmsBannedChemicalSearchQuery,
  CmsChemicalDatabase,
  CmsChemicalDatabaseEntry,
  casMatches,
  normalizeCas,
  parseCasList,
} from './cms-chemical-database';
import { cmsErrorMessage } from './cms-error';
import { CmsItemWorkflow, CmsZdhcLevel } from './cms-item-workflow';

type Tab = 'zdhc' | 'verify';
export type CmsVerifyDialogMode = 'verify' | 'decide';

const ZDHC_LEVELS: { value: CmsZdhcLevel; label: string }[] = [
  { value: 'REGISTERED', label: 'Registered' },
  { value: 'UN_REGISTERED', label: 'Un-registered' },
  { value: 'LEVEL_ONE', label: 'Level 1' },
  { value: 'LEVEL_TWO', label: 'Level 2' },
  { value: 'LEVEL_THREE', label: 'Level 3' },
];

interface SearchFilters {
  name: string;
  cas: string;
  casSet: string;
}

const EMPTY_FILTERS: SearchFilters = { name: '', cas: '', casSet: '' };

/** Where a verifier checks an item's ZDHC level before setting it here. */
export const ZDHC_GATEWAY_URL = 'https://gateway.roadmaptozero.com/auth/login';

@Component({
  selector: 'app-cms-verify-dialog',
  imports: [NgTemplateOutlet],
  styleUrl: './cms-verify-dialog.scss',
  template: `
    <div class="vd__backdrop" (click)="close.emit()">
      <div class="vd__panel" (click)="$event.stopPropagation()">
        <header class="vd__head">
          <div>
            <div class="vd__code">{{ itemCode() }}</div>
            <div class="vd__sub">{{ mode() === 'decide' ? 'Approval decision' : 'Verification' }}</div>
          </div>
          <button type="button" class="vd__close" (click)="close.emit()" aria-label="Close">&#10005;</button>
        </header>

        @if (mode() === 'verify') {
          <nav class="vd__tabs">
            <button type="button" class="vd__tab" [class.is-on]="tab() === 'zdhc'" (click)="tab.set('zdhc')">ZDHC Level</button>
            <button type="button" class="vd__tab" [class.is-on]="tab() === 'verify'" (click)="tab.set('verify')">Verify</button>
          </nav>
        }

        <div class="vd__body" #body>
          @if (bannerMsg()) {
            <div class="vd__banner" [class.vd__banner--error]="bannerIsError()">{{ bannerMsg() }}</div>
          }

          @if (mode() === 'decide') {
            <p class="vd__hint">
              This item has been verified and is pending approval. ZDHC level and banned-chemical checks are locked at
              this stage — you can only approve or reject it.
            </p>

            @if (attachedChemicals.isLoading()) {
              <p class="vd__hint">Loading flagged chemicals…</p>
            } @else if (attachedChemicals.value()?.length) {
              <label class="vd__label">Flagged by the verifier ({{ attachedChemicals.value()!.length }})</label>
              <ul class="vd__list vd__list--auto">
                @for (c of attachedChemicals.value()!; track c.oid) {
                  <ng-container *ngTemplateOutlet="card; context: { $implicit: c, selectable: false }" />
                }
              </ul>
            }

            <label class="vd__label">Comments <span class="vd__req">*</span></label>
            <textarea
              class="vd__control vd__textarea"
              rows="3"
              placeholder="Why is this item being approved or rejected?"
              [value]="comments()"
              (input)="comments.set(asTextarea($event))"
            ></textarea>
            @if (!hasComments()) {
              <p class="vd__require">A comment is required before approving or rejecting.</p>
            }

            <button type="button" class="vd__btn vd__btn--primary" [disabled]="submitting() || !hasComments()" (click)="decide('APPROVE')">
              {{ submitting() ? 'Submitting…' : 'Approve item' }}
            </button>
            <button type="button" class="vd__btn vd__btn--danger" [disabled]="submitting() || !hasComments()" (click)="decide('REJECT')">
              {{ submitting() ? 'Submitting…' : 'Reject item' }}
            </button>
          } @else {
            @switch (tab()) {
              @case ('zdhc') {
                <!-- The level is checked on the ZDHC Gateway itself, then
                     set below. It opens in a new tab so this dialog keeps
                     its state. -->
                <a class="vd__btn vd__btn--link" [href]="zdhcGatewayUrl" target="_blank" rel="noopener noreferrer">
                  Verify ZDHC Level &#8599;
                </a>

                <label class="vd__label">ZDHC Level</label>
                <select class="vd__control" (change)="setZdhcLevel(asSelect($event))">
                  <option value="">Select…</option>
                  @for (o of zdhcLevels; track o.value) {
                    <option [value]="o.value" [selected]="zdhcLevel() === o.value">{{ o.label }}</option>
                  }
                </select>
                <button type="button" class="vd__btn vd__btn--primary" [disabled]="!zdhcLevel() || savingZdhc()" (click)="saveZdhc()">
                  {{ savingZdhc() ? 'Saving…' : 'Set ZDHC Level' }}
                </button>
              }

              @case ('verify') {
                @if (selected().size > 0) {
                  <label class="vd__label">Selected ({{ selected().size }})</label>
                  <div class="vd__chipBox">
                    @for (c of selectedChemicals(); track c.oid) {
                      <span class="vd__chip">
                        {{ c.chemicalGroupName || 'CAS ' + c.casSetNumber }}
                        <button type="button" class="vd__chipRemove" (click)="toggle(c)" aria-label="Remove">&#10005;</button>
                      </span>
                    }
                  </div>
                }

                <label class="vd__label">Banned chemicals found (select any that apply)</label>
                <!-- One box per thing the lookup can search. A CAS number
                     belongs to an individual chemical inside an entry; the
                     CAS set # is the entry's own number -- one box used to
                     guess between them and sent real CAS numbers (with
                     dashes) to the name search instead. -->
                <div class="vd__filters">
                  <input
                    class="vd__control vd__search vd__search--name"
                    type="text"
                    placeholder="Chemical or standard name…"
                    aria-label="Chemical or standard name"
                    [value]="filters().name"
                    (input)="onFilterInput({ name: asInput($event) })"
                  />
                  <input
                    class="vd__control vd__search"
                    type="text"
                    placeholder="CAS number(s), e.g. 867-36-7, 50-00-0"
                    aria-label="CAS numbers, separated by commas"
                    title="One or more CAS numbers, separated by commas"
                    [value]="filters().cas"
                    (input)="onFilterInput({ cas: asInput($event) })"
                  />
                  <input
                    class="vd__control vd__search"
                    type="text"
                    inputmode="numeric"
                    placeholder="CAS set #"
                    aria-label="CAS set number"
                    [value]="filters().casSet"
                    (input)="onFilterInput({ casSet: asInput($event) })"
                  />
                </div>
                @if (casSetInvalid()) {
                  <p class="vd__require">CAS set # is a whole number — that filter is ignored until it is one.</p>
                }

                @if (chemicals.isLoading()) {
                  <p class="vd__hint">Loading banned chemical list…</p>
                } @else {
                  <ul class="vd__list">
                    @for (c of chemicals.value() ?? []; track c.oid) {
                      <ng-container *ngTemplateOutlet="card; context: { $implicit: c, selectable: true }" />
                    } @empty {
                      <li class="vd__empty">No matching entries.</li>
                    }
                  </ul>
                }

                <label class="vd__label">Comments</label>
                <textarea
                  class="vd__control vd__textarea"
                  rows="3"
                  placeholder="Required to reject; optional when verifying."
                  [value]="comments()"
                  (input)="comments.set(asTextarea($event))"
                ></textarea>

                <div class="vd__decision">
                  @if (selected().size > 0) {
                    <p class="vd__decisionText vd__decisionText--approve">
                      {{ selected().size }} banned chemical(s) flagged. You can still <strong>verify</strong> the item and pass
                      it to the approver, who will see the flagged chemical(s), or <strong>reject</strong> it now.
                    </p>
                  } @else {
                    <p class="vd__decisionText vd__decisionText--approve">
                      No banned chemicals selected — verifying will mark this item <strong>verified</strong>, pending approval.
                    </p>
                  }
                  @if (!zdhcSet()) {
                    <p class="vd__require">Set the ZDHC level before you can verify this item.</p>
                  }
                </div>

                <div class="vd__actions">
                  <button
                    type="button"
                    class="vd__btn vd__btn--danger"
                    [disabled]="submitting() || !hasComments()"
                    [title]="hasComments() ? '' : 'Add a comment explaining the rejection'"
                    (click)="rejectAsVerifier()"
                  >
                    {{ submitting() ? 'Submitting…' : 'Reject item' }}
                  </button>
                  <button
                    type="button"
                    class="vd__btn vd__btn--primary"
                    [disabled]="submitting() || !zdhcSet()"
                    (click)="submitVerify()"
                  >
                    {{ submitting() ? 'Submitting…' : 'Verify & send to approver' }}
                  </button>
                </div>
                @if (!hasComments()) {
                  <p class="vd__require">A comment is required to reject.</p>
                }
              }
            }
          }
        </div>
      </div>
    </div>

    <!-- One banned-chemical database entry: every field the API returns,
         with the individual chemicals it covers behind an expander. -->
    <ng-template #card let-c let-selectable="selectable">
      <li class="vd__card" [class.vd__card--on]="selectable && selected().has(c.oid)">
        <div class="vd__cardHead">
          @if (selectable) {
            <input
              type="checkbox"
              class="vd__cardCheck"
              [checked]="selected().has(c.oid)"
              (change)="toggle(c)"
              [attr.aria-label]="'Flag ' + (c.chemicalGroupName || 'entry ' + c.oid)"
            />
          }
          <div class="vd__cardMain">
            <!-- Title and the chemicals toggle share one line; the fields
                 below sit four to a row, the three ids folded into one,
                 so an entry takes two short rows rather than three tall
                 ones. -->
            <div class="vd__cardTitle">
              <span class="vd__itemGroup">{{ c.chemicalGroupName || '—' }}</span>
              <button
                type="button"
                class="vd__cardToggle"
                [attr.aria-expanded]="expanded().has(c.oid)"
                [disabled]="!c.chemicals.length"
                (click)="toggleExpanded(c.oid)"
              >
                {{ c.chemicals.length }} chemical(s)
                @if (c.chemicals.length) {
                  <span class="vd__caret" [class.vd__caret--open]="expanded().has(c.oid)">&#9662;</span>
                }
              </button>
            </div>
            <dl class="vd__cardGrid">
              <div><dt>Standard</dt><dd>{{ c.standardName || '—' }}</dd></div>
              <div><dt>Code</dt><dd>{{ c.standardCode || '—' }}</dd></div>
              <div><dt>Version</dt><dd>{{ c.standardVersion || '—' }}</dd></div>
              <div><dt>Applicable area</dt><dd>{{ c.applicableArea || '—' }}</dd></div>
              <div><dt>Max allowed</dt><dd>{{ c.maxAllowedValue ?? '—' }} {{ c.unit || '' }}</dd></div>
              <div><dt>CAS set #</dt><dd>{{ c.casSetNumber ?? '—' }}</dd></div>
              <div title="Database ID · Standard ID · Group ID">
                <dt>DB · Std · Group ID</dt>
                <dd>{{ c.oid }} · {{ c.standardOid ?? '—' }} · {{ c.chemicalGroupOid ?? '—' }}</dd>
              </div>
            </dl>
          </div>
        </div>
        @if (expanded().has(c.oid) && c.chemicals.length) {
          <!-- Same cards as Master data's Banned Chemicals tab. -->
          <ul class="vd__chems">
            @for (x of c.chemicals; track $index) {
              <li class="vd__chem" [class.vd__chem--hit]="casHit(x.casNumber)">
                <span class="vd__chemCas">{{ x.casNumber?.trim() || '—' }}</span>
                <span class="vd__chemName" [title]="x.chemicalName || ''">{{ x.chemicalName || '—' }}</span>
              </li>
            }
          </ul>
        }
      </li>
    </ng-template>
  `,
})
export class CmsVerifyDialog {
  private readonly workflow = inject(CmsItemWorkflow);
  private readonly chemDb = inject(CmsChemicalDatabase);

  oid = input.required<number>();
  itemCode = input<string>('');
  currentZdhcLevel = input<CmsZdhcLevel | null>(null);
  mode = input<CmsVerifyDialogMode>('verify');
  close = output<void>();
  done = output<void>();

  protected zdhcLevels = ZDHC_LEVELS;
  protected zdhcGatewayUrl = ZDHC_GATEWAY_URL;
  protected tab = signal<Tab>('zdhc');
  protected zdhcLevel = signal<CmsZdhcLevel | ''>(this.currentZdhcLevel() ?? '');
  protected savingZdhc = signal(false);

  // What is typed in the three search boxes; filterQuery below is the
  // debounced copy the lookup actually runs on.
  protected filters = signal<SearchFilters>(EMPTY_FILTERS);
  // Chosen entries by oid. The entry itself is kept, not just its oid, so a
  // chip still names its chemical after the search changes and that row is
  // no longer in the list.
  private selectedMap = signal<ReadonlyMap<number, CmsChemicalDatabaseEntry>>(new Map());
  protected selected = computed<ReadonlySet<number>>(() => new Set(this.selectedMap().keys()));
  protected expanded = signal<ReadonlySet<number>>(new Set());
  protected comments = signal('');
  protected submitting = signal(false);

  protected bannerMsg = signal<string | null>(null);
  protected bannerIsError = signal(false);

  // The scrolling region the banner lives at the top of. An error raised
  // from a button at the bottom of a long list was landing above the fold
  // and going unread, so the body is scrolled back to it — see showBanner.
  private bodyEl = viewChild<ElementRef<HTMLElement>>('body');

  protected hasComments = computed(() => this.comments().trim().length > 0);

  /** Verifying without a ZDHC level on record would let an item skip the
   *  check entirely — the level has to be set (this session or already on
   *  the item) before the Verify tab's submit is allowed. */
  protected zdhcSet = computed(() => !!(this.zdhcLevel() || this.currentZdhcLevel()));

  // Debounced so typing does not fire a request per keystroke — filterQuery
  // is what the resource actually keys off, updated 300ms after the boxes
  // settle. The initial (empty-query) load still returns a full page from
  // the lookup endpoint, same as before.
  private filterQuery = signal<SearchFilters>(EMPTY_FILTERS);
  private filterTimer?: ReturnType<typeof setTimeout>;

  protected casSetInvalid = computed(() => {
    const v = this.filters().casSet.trim();
    return !!v && !/^\d+$/.test(v);
  });

  /** The CAS numbers being searched, normalized for comparison. */
  private searchedCas = computed(() => parseCasList(this.filterQuery().cas).map(normalizeCas));

  protected chemicals = resource({
    params: () => this.filterQuery(),
    loader: async ({ params: f }) => {
      const cas = parseCasList(f.cas);
      // A CAS search is matched against the chemicals inside each entry
      // (see CmsChemicalDatabase.searchByCas), not just handed to the
      // server, which missed real matches.
      const items = cas.length
        ? await this.chemDb.searchByCas(this.buildSearchQuery(f), cas)
        : (await this.chemDb.search(this.buildSearchQuery(f), 0, 200)).items;
      // A CAS number matches a chemical inside an entry, which is hidden
      // while the card is collapsed -- so the cards holding a match open
      // up, and the matching rows are highlighted (see casHit).
      if (cas.length) {
        const wanted = cas.map(normalizeCas);
        this.expanded.set(new Set(items.filter((c) => c.chemicals.some((x) => casMatches(x.casNumber, wanted))).map((c) => c.oid)));
      }
      return items;
    },
  });

  private buildSearchQuery(f: SearchFilters): CmsBannedChemicalSearchQuery {
    const q: CmsBannedChemicalSearchQuery = {};
    const name = f.name.trim();
    const cas = f.cas.trim();
    const casSet = f.casSet.trim();
    // The name box is matched against chemical and standard names, as the
    // single box was before.
    if (name) {
      q.chemicalName = name;
      q.standardName = name;
    }
    if (cas) q.casNumber = cas;
    if (/^\d+$/.test(casSet)) q.casSetNumber = Number(casSet);
    return q;
  }

  /** Whether a chemical's CAS number matches one being searched. */
  protected casHit(casNumber: string | null | undefined): boolean {
    return casMatches(casNumber, this.searchedCas());
  }

  // Approver's view (mode === 'decide'): whatever the verifier flagged via
  // attachChemicalDatabases, shown read-only so the approve/reject call is
  // informed by it. Only fetched in that mode — pointless work otherwise.
  protected attachedChemicals = resource({
    params: () => (this.mode() === 'decide' ? this.oid() : null),
    loader: async ({ params: oid }) => (oid == null ? [] : this.workflow.getAttachedChemicalDatabases(oid)),
  });

  protected selectedChemicals = computed<CmsChemicalDatabaseEntry[]>(() => [...this.selectedMap().values()]);

  protected asSelect = (e: Event): string => (e.target as HTMLSelectElement).value;

  protected setZdhcLevel(v: string): void {
    this.zdhcLevel.set(v as CmsZdhcLevel | '');
  }
  protected asInput = (e: Event): string => (e.target as HTMLInputElement).value;
  protected asTextarea = (e: Event): string => (e.target as HTMLTextAreaElement).value;

  protected onFilterInput(patch: Partial<SearchFilters>): void {
    this.filters.update((f) => ({ ...f, ...patch }));
    clearTimeout(this.filterTimer);
    this.filterTimer = setTimeout(() => this.filterQuery.set(this.filters()), 300);
  }

  protected toggle(c: CmsChemicalDatabaseEntry): void {
    this.selectedMap.update((m) => {
      const next = new Map(m);
      if (next.has(c.oid)) next.delete(c.oid);
      else next.set(c.oid, c);
      return next;
    });
  }

  protected toggleExpanded(oid: number): void {
    this.expanded.update((s) => {
      const next = new Set(s);
      if (next.has(oid)) next.delete(oid);
      else next.add(oid);
      return next;
    });
  }

  /**
   * Puts a message in the banner and, when it is an error, brings it back
   * into view. The banner sits at the top of a body that scrolls: a failure
   * raised from the Verify tab's button — several hundred pixels of banned
   * chemicals below it — was being written somewhere the user could not
   * see, which read as the dialog doing nothing at all.
   */
  private showBanner(text: string, isError: boolean): void {
    clearTimeout(this.bannerTimer);
    this.bannerMsg.set(text);
    this.bannerIsError.set(isError);
    if (isError) {
      this.bodyEl()?.nativeElement.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      // A success note ("ZDHC level saved.") only confirms; it clears
      // itself rather than sitting over the Verify tab's list. Errors stay.
      this.bannerTimer = setTimeout(() => this.bannerMsg.set(null), 4000);
    }
  }
  private bannerTimer?: ReturnType<typeof setTimeout>;

  private showError(err: unknown): void {
    this.showBanner(cmsErrorMessage(err), true);
  }

  protected async decide(action: 'APPROVE' | 'REJECT'): Promise<void> {
    if (this.submitting()) return;
    this.submitting.set(true);
    this.bannerMsg.set(null);
    try {
      await this.workflow.performAction(this.oid(), action, this.comments());
      this.done.emit();
      this.close.emit();
    } catch (err) {
      this.showError(err);
    } finally {
      this.submitting.set(false);
    }
  }

  protected async saveZdhc(): Promise<void> {
    if (!this.zdhcLevel() || this.savingZdhc()) return;
    this.savingZdhc.set(true);
    this.bannerMsg.set(null);
    try {
      await this.workflow.setZdhcLevel(this.oid(), this.zdhcLevel() as CmsZdhcLevel);
      this.showBanner('ZDHC level saved.', false);
      this.tab.set('verify');
    } catch (err) {
      this.showError(err);
    } finally {
      this.savingZdhc.set(false);
    }
  }

  /**
   * The verifier turns the item down without passing it on. Any chemicals
   * flagged are attached first, so the record shows what the rejection was
   * about. Unlike verifying, no ZDHC level is needed to reject.
   */
  protected async rejectAsVerifier(): Promise<void> {
    if (this.submitting() || !this.hasComments()) return;
    this.submitting.set(true);
    this.bannerMsg.set(null);
    try {
      const oids = [...this.selected()];
      if (oids.length > 0) {
        await this.workflow.attachChemicalDatabases(this.oid(), oids);
      }
      await this.workflow.performAction(this.oid(), 'REJECT', this.comments());
      this.done.emit();
      this.close.emit();
    } catch (err) {
      this.showError(err);
    } finally {
      this.submitting.set(false);
    }
  }

  /**
   * Flagging a banned chemical no longer auto-rejects the item here — it
   * attaches the chemical(s) to the item (so the approver can see exactly
   * what was flagged) and still moves the item to VERIFY, pending approval.
   * The approver, not the verifier, makes the actual approve/reject call —
   * see the 'decide' mode below, which now surfaces these attached
   * chemicals for that decision.
   */
  protected async submitVerify(): Promise<void> {
    if (this.submitting() || !this.zdhcSet()) return;
    this.submitting.set(true);
    this.bannerMsg.set(null);
    try {
      const oids = [...this.selected()];
      if (oids.length > 0) {
        await this.workflow.attachChemicalDatabases(this.oid(), oids);
      }
      await this.workflow.performAction(this.oid(), 'VERIFY', this.comments());
      this.done.emit();
      this.close.emit();
    } catch (err) {
      this.showError(err);
    } finally {
      this.submitting.set(false);
    }
  }
}
