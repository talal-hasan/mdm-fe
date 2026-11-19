import { Component, computed, inject, input, output, resource, signal } from '@angular/core';
import { cmsErrorMessage } from './cms-error';
import { CmsInventory, CmsInventoryDocument, CmsInventoryHistoryEntry, CmsInventoryItem, CmsItemOrganization, isOrgSettled } from './cms-inventory';
import { DatePipe } from '@angular/common';
import { CmsDocPreviewDialog } from './cms-doc-preview-dialog';
import { CmsLov, CmsTargetSystem } from './cms-lov';
import { CMS_DOC_ACCEPT, CMS_DOC_EXTENSIONS, CmsItemCreate, cmsDocTypeLabel } from './cms-item-create';
import { CMS_ROLES, Permission } from '../../core/auth/permission';
import { CmsVerifyDialog } from './cms-verify-dialog';

type Tab = 'overview' | 'attributes' | 'organizations' | 'documents' | 'history';

// `wide` makes a row span both grid columns -- set for values too long to
// sit legibly in half the panel width (see WIDE_VALUE_CHARS).
interface KV {
  label: string;
  value: string;
  wide?: boolean;
}

// Roughly the point at which a value stops fitting one grid column at the
// panel's width without wrapping to three or more lines.
const WIDE_VALUE_CHARS = 34;

// The workflow attaches banned-chemical-database matches to an item as a
// single JSON-stringified attribute rather than a proper field, keyed
// something like "bannedChemicalSelection" (case varies by source — the
// backend has sent it back in at least one all-caps form). Parsed and
// rendered as its own table below instead of dumped as raw JSON text.
const BANNED_CHEMICAL_ATTR_KEY = 'bannedchemicalselection';

interface BannedChemicalMatch {
  chemicalOid: number;
  chemicalName: string;
  casNumber: string;
}

interface BannedChemicalDatabaseMatch {
  cmsDatabaseOid: number;
  maxAllowedValue: number;
  unit: string;
  applicableArea: string;
  standardName: string;
  standardVersion: string;
  chemicalGroupName: string;
  chemicals: BannedChemicalMatch[];
}

interface BannedChemicalSelection {
  selectedBy?: string;
  selectedAt?: string;
  databases?: BannedChemicalDatabaseMatch[];
}

// The attributes in display order. The first four follow the item code
// itself -- DC.<functional use>-<item name>-<manufacturer>.<source>, e.g.
// DC.75-2820-302.LC -- so the attributes read in the same order as the
// code. A pair is a value and its oid side by side (value left, oid
// right), so the two always share a line instead of landing wherever the
// backend's key order put them. A single key has no partner and takes
// the full width, which keeps every pair after it aligned.
const ATTRIBUTE_LAYOUT: ([string, string] | string)[] = [
  ['itemType', 'oidItemType'],
  ['itemName', 'oidItemName'],
  ['make', 'oidMake'],
  'chemicalSource',
  ['area', 'oidArea'],
  ['itemBuyer', 'oidItemBuyer'],
  ['group', 'oidGroup'],
  ['hsCode', 'hsDesc'],
];

const ATTRIBUTE_LABELS: Record<string, string> = {
  group: 'Group',
  oidGroup: 'Group (oid)',
  oidArea: 'Area (oid)',
  area: 'Area',
  oidMake: 'Manufacturer (oid)',
  make: 'Manufacturer',
  oidItemType: 'Functional Use (oid)',
  itemType: 'Functional Use',
  oidItemName: 'Item Name (oid)',
  itemName: 'Item Name',
  oidItemBuyer: 'Item Buyer (oid)',
  itemBuyer: 'Item Buyer',
  hsCode: 'HS Code',
  hsDesc: 'HS Code Description',
  chemicalSource: 'Chemical Source',
};

@Component({
  selector: 'app-cms-item-detail-panel',
  // The first sheet is the Oracle/Datatex panel's own, deliberately shared
  // rather than copied: the two panels are meant to be indistinguishable,
  // and a second copy is what let them drift apart in the first place. The
  // second holds only what is unique to the CMS organizations tab.
  styleUrls: ['../item-detail-panel/item-detail-panel.scss', './cms-item-detail-panel.scss'],
  imports: [DatePipe, CmsDocPreviewDialog, CmsVerifyDialog],
  template: `
    <div class="dp__backdrop" (click)="close.emit()">
      <aside class="dp__panel" (click)="$event.stopPropagation()">
        @if (detail.isLoading()) {
          <div class="dp__loading">Loading item…</div>
        } @else if (!detail.value()) {
          <div class="dp__loading">Item not found.</div>
        } @else {
          @let d = detail.value()!;
          <header class="dp__head">
            <div>
              <div class="dp__code">{{ d.itemCode }}</div>
              <div class="dp__desc">{{ d.description }}</div>
            </div>
            <span class="dp__headActions">
              <!-- Verifying from here opens the same dialog as the
                   Requested list's Verify button. Offered on the
                   Attributes tab only: that is the tab a verifier checks
                   before passing the item on. -->
              @if (tab() === 'attributes' && canVerify(d)) {
                <button type="button" class="dp__verifyBtn" (click)="verifying.set(true)">Verify</button>
              }
              <button type="button" class="dp__close" (click)="close.emit()" aria-label="Close">&#10005;</button>
            </span>
          </header>

          <div class="dp__badges">
            @for (m of d.externalMappings; track m.targetSystem) {
              <span class="dp__badge" [class]="'dp__badge--' + syncBadgeClass(m.syncStatus)">{{ m.targetSystem }}: {{ m.syncStatus }}</span>
            }
            @if (d.externalMappings.length === 0) {
              <span class="dp__badge dp__badge--muted">Not synced</span>
            }
            @if (d.zdhcLevel) {
              <span class="dp__badge dp__badge--muted">ZDHC {{ d.zdhcLevel }}</span>
            }
            @if (!d.active) {
              <span class="dp__badge dp__badge--off">Inactive</span>
            }
          </div>

          <nav class="dp__tabs">
            <button type="button" class="dp__tab" [class.is-on]="tab() === 'overview'" (click)="tab.set('overview')">Overview</button>
            <button type="button" class="dp__tab" [class.is-on]="tab() === 'attributes'" (click)="tab.set('attributes')">Attributes</button>
            <button type="button" class="dp__tab" [class.is-on]="tab() === 'organizations'" (click)="tab.set('organizations')">
              Organizations
              @if (attached().length) { <span class="dp__tabCount">{{ attached().length }}</span> }
            </button>
            <button type="button" class="dp__tab" [class.is-on]="tab() === 'documents'" (click)="tab.set('documents')">
              Documents
              @if (documentsRes.value()?.length) { <span class="dp__tabCount">{{ documentsRes.value()!.length }}</span> }
            </button>
            <button type="button" class="dp__tab" [class.is-on]="tab() === 'history'" (click)="tab.set('history')">History</button>
          </nav>

          <div class="dp__body">
            @switch (tab()) {
              @case ('overview') {
                <dl class="dp__kv">
                  @for (row of overviewRows(d); track row.label) {
                    <div class="dp__row" [class.dp__row--wide]="row.wide"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
                  }
                </dl>
              }
              @case ('attributes') {
                @let banned = bannedChemicals(d);
                @if (!attributeRows(d).length && !banned) {
                  <p class="dp__empty">No attribute data.</p>
                } @else {
                  @if (attributeRows(d).length) {
                    <dl class="dp__kv">
                      @for (row of attributeRows(d); track row.label) {
                        <div class="dp__row" [class.dp__row--wide]="row.wide"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
                      }
                    </dl>
                  }
                  @if (banned) {
                    <div class="dp__banned">
                      <h4 class="dp__bannedTitle">Banned chemicals flagged during verification</h4>
                      <table class="dp__bannedTable">
                        <thead>
                          <tr>
                            <th>Standard</th>
                            <th>Chemical group</th>
                            <th>Area</th>
                            <th>Max allowed</th>
                            <th>Chemicals (CAS)</th>
                          </tr>
                        </thead>
                        <tbody>
                          @for (db of banned; track db.cmsDatabaseOid) {
                            <tr>
                              <td>{{ db.standardName }} <span class="dp__bannedMuted">{{ db.standardVersion }}</span></td>
                              <td>{{ db.chemicalGroupName }}</td>
                              <td>{{ db.applicableArea }}</td>
                              <td>{{ db.maxAllowedValue }} {{ db.unit }}</td>
                              <td>
                                @for (c of db.chemicals; track c.chemicalOid) {
                                  <div class="dp__bannedChem">{{ c.chemicalName }} <span class="dp__bannedMuted">({{ c.casNumber }})</span></div>
                                }
                              </td>
                            </tr>
                          }
                        </tbody>
                      </table>
                    </div>
                  }
                }
              }

              @case ('organizations') {
                @if (notice(); as n) {
                  <div class="org__notice" [class.org__notice--bad]="n.kind === 'bad'">
                    <span>{{ n.text }}</span>
                    <button type="button" class="org__noticeClose" (click)="notice.set(null)" aria-label="Dismiss">&#10005;</button>
                  </div>
                }

                <div class="org__bar">
                  <span class="org__barCount">
                    {{ attached().length }} attached
                    @if (unsyncedCount()) { <span class="org__barPending">· {{ unsyncedCount() }} awaiting sync</span> }
                  </span>
                  <span class="org__barActions">
                    <!-- Item-level pushes that no single row owns: Datatex
                         readiness is per business unit, not per
                         organization; and Oracle lands here only when the
                         backend allows a push while every row already
                         reads settled, so it is never unreachable. -->
                    @if (canSync(d, 'ORACLE') && !unsyncedCount()) {
                      <button type="button" class="org__btn" [disabled]="syncingTarget() !== null" (click)="syncOrg('ORACLE')">
                        {{ syncingTarget() === 'ORACLE' ? 'Syncing…' : 'Sync Oracle' }}
                      </button>
                    }
                    @if (canSync(d, 'DATATEX')) {
                      <button
                        type="button"
                        class="org__btn"
                        title="Send this item to Datatex"
                        [disabled]="syncingTarget() !== null"
                        (click)="syncOrg('DATATEX')"
                      >
                        {{ syncingTarget() === 'DATATEX' ? 'Syncing…' : 'Sync Datatex' }}
                      </button>
                    }
                    @if (!picking()) {
                      <button type="button" class="org__btn org__btn--primary" [disabled]="!addable().length" (click)="openPicker()">
                        + Add organization
                      </button>
                    }
                  </span>
                </div>

                <!-- ── Picker ────────────────────────────────────────── -->
                @if (picking()) {
                  <div class="org__picker">
                    <div class="org__pickerHead">
                      <strong>Add organizations</strong>
                      <button type="button" class="org__linkBtn" (click)="closePicker()">Cancel</button>
                    </div>

                    @if (allOrgs.isLoading()) {
                      <p class="dp__empty">Loading organizations…</p>
                    } @else if (!addable().length) {
                      <p class="dp__empty">Every organization is already attached.</p>
                    } @else {
                      <input
                        class="org__search"
                        type="text"
                        placeholder="Filter organizations…"
                        [value]="pickerFilter()"
                        (input)="pickerFilter.set(asInput($event))"
                      />
                      <ul class="org__pickList">
                        @for (o of pickerRows(); track o.oid) {
                          <li>
                            <label class="org__pickItem">
                              <input type="checkbox" [checked]="chosen().has(o.oid)" (change)="toggleChoice(o.oid)" />
                              <span class="org__pickName">{{ o.name || 'Organization ' + o.oid }}</span>
                              <span class="dp__orgCode">{{ o.code || o.oid }}</span>
                            </label>
                          </li>
                        } @empty {
                          <li class="dp__empty">No match.</li>
                        }
                      </ul>
                      <button
                        type="button"
                        class="org__btn org__btn--primary org__btn--block"
                        [disabled]="!chosen().size || saving()"
                        (click)="addChosen()"
                      >
                        {{ saving() ? 'Adding…' : 'Add ' + chosen().size + ' organization(s)' }}
                      </button>
                    }
                  </div>
                }

                <!-- ── Attached ──────────────────────────────────────── -->
                @if (orgRows.isLoading() && !attached().length) {
                  <p class="dp__empty">Loading organizations…</p>
                } @else if (attached().length) {
                  <ul class="dp__orgList">
                    @for (o of attached(); track o.organizationOid) {
                      <!-- A row still waiting on Oracle is outlined and is
                           the only kind that carries the Sync button;
                           settled rows show their badge alone. The push
                           itself is item-level, so one press sends every
                           pending organization at once. -->
                      <li class="dp__orgItem org__item" [class.org__item--pending]="!settled(o)">
                        <span class="org__itemMain">
                          <span class="dp__orgName">{{ o.organizationName || orgName(o.organizationOid) }}</span>
                          <span class="dp__orgCode">{{ o.organizationCode || orgCode(o.organizationOid) }}</span>
                          @if (o.errorMessage) {
                            <span class="org__error" [title]="o.errorMessage">{{ o.errorMessage }}</span>
                          }
                        </span>
                        <span class="org__itemRight">
                          <span class="dp__badge" [class]="'dp__badge--' + syncBadgeClass(o.syncStatus ?? '')">
                            {{ o.syncStatus || 'PENDING' }}
                          </span>
                          @if (!settled(o) && canSync(d, 'ORACLE')) {
                            <button
                              type="button"
                              class="org__btn org__btn--sm org__btn--accent"
                              [title]="unsyncedCount() > 1 ? 'Sends every pending organization (' + unsyncedCount() + ') to Oracle' : 'Send to Oracle'"
                              [disabled]="syncingTarget() !== null"
                              (click)="syncOrg('ORACLE')"
                            >
                              {{ syncingTarget() === 'ORACLE' ? 'Syncing…' : 'Sync Oracle' }}
                            </button>
                          }
                        </span>
                      </li>
                    }
                  </ul>
                } @else {
                  <p class="dp__empty">No organizations assigned.</p>
                }
              }

              @case ('documents') {
                @if (notice(); as n) {
                  <div class="org__notice" [class.org__notice--bad]="n.kind === 'bad'">
                    <span>{{ n.text }}</span>
                    <button type="button" class="org__noticeClose" (click)="notice.set(null)" aria-label="Dismiss">&#10005;</button>
                  </div>
                }

                <!-- Requestors, verifiers and approvers can all add a
                     document to an item after it was created. -->
                @if (canUpload()) {
                  <div class="org__bar doc__upload">
                    <select class="doc__type" aria-label="Document category" (change)="uploadType.set(asSelectValue($event))">
                      @for (t of uploadTypes(); track t) {
                        <option [value]="t" [selected]="uploadType() === t">{{ docTypeLabel(t) }}</option>
                      }
                    </select>
                    <input #docInput type="file" [attr.accept]="ACCEPT" multiple hidden (change)="uploadFiles(asFiles($event)); docInput.value = ''" />
                    <button type="button" class="org__btn org__btn--primary" [disabled]="uploading()" (click)="docInput.click()">
                      {{ uploading() ? 'Uploading…' : '+ Upload document' }}
                    </button>
                  </div>
                }

                @if (documentsRes.isLoading()) {
                  <p class="dp__empty">Loading documents…</p>
                } @else if (!(documentsRes.value() ?? []).length) {
                  <p class="dp__empty">No documents attached.</p>
                } @else {
                  <ul class="dp__orgList">
                    @for (doc of documentsRes.value()!; track doc.oid) {
                      <li class="dp__orgItem">
                        <span class="org__itemMain">
                          <span class="dp__orgName">{{ doc.documentName }}</span>
                          <span class="dp__orgCode">
                            {{ docTypeLabel(doc.documentType) }}
                            @if (doc.fileSize != null) { · {{ formatSize(doc.fileSize) }} }
                            @if (doc.expiryDate) { · expires {{ doc.expiryDate }} }
                          </span>
                        </span>
                        <button
                          type="button"
                          class="org__btn org__btn--sm"
                          [disabled]="loadingDocOid() === doc.oid"
                          (click)="openDocPreview(doc)"
                        >
                          {{ loadingDocOid() === doc.oid ? 'Loading…' : 'Preview' }}
                        </button>
                      </li>
                    }
                  </ul>
                }
              }

              @case ('history') {
                @if (historyRes.isLoading()) {
                  <p class="dp__empty">Loading history…</p>
                } @else if (!historyEntries().length) {
                  <p class="dp__empty">No history recorded yet.</p>
                } @else {
                  <ol class="dp__history">
                    @for (entry of historyEntries(); track entry.oid + '_' + (entry.performedAt ?? '')) {
                      <li class="dp__historyItem">
                        <div class="dp__historyHead">
                          <span class="dp__historyAction">{{ entry.status ?? '—' }}</span>
                          <span class="dp__historyWhen">{{ entry.performedAt | date: 'medium' }}</span>
                        </div>
                        <p class="dp__historyWho">{{ entry.performedByName || entry.performedBy || 'Unknown' }}</p>
                        @if (entry.comments) {
                          <p class="dp__historyComments">&quot;{{ entry.comments }}&quot;</p>
                        }
                      </li>
                    }
                  </ol>
                }
              }
            }
          </div>
        }
      </aside>
    </div>

    @if (previewDoc(); as p) {
      <app-cms-doc-preview-dialog [fileName]="p.name" [blob]="p.blob" (close)="previewDoc.set(null)" />
    }

    @if (verifying() && detail.value(); as d) {
      <app-cms-verify-dialog
        [oid]="d.oid"
        [itemCode]="d.itemCode"
        [currentZdhcLevel]="d.zdhcLevel"
        mode="verify"
        (close)="verifying.set(false)"
        (done)="onVerified()"
      />
    }
  `,
})
export class CmsItemDetailPanel {
  private readonly api = inject(CmsInventory);
  private readonly lov = inject(CmsLov);

  oid = input.required<number>();
  close = output<void>();
  /** The item's workflow status changed here (it was verified or
   *  rejected), so the list behind the panel is out of date. */
  changed = output<void>();

  protected verifying = signal(false);

  /** Same rule as the Requested list's Verify action: anything not yet
   *  past verification, for someone holding a verify role. */
  protected canVerify(d: CmsInventoryItem): boolean {
    const s = d.currentStatus;
    return s !== 'PENDING_APPROVAL' && s !== 'APPROVED' && s !== 'REJECTED' && this.perms.canAny(CMS_ROLES.verify);
  }

  protected onVerified(): void {
    this.detail.reload();
    this.historyRes.reload();
    this.changed.emit();
  }

  protected tab = signal<Tab>('overview');

  protected documentsRes = resource({
    params: () => this.oid(),
    loader: async ({ params: oid }) => this.api.listDocuments(oid),
  });

  // ── Upload ───────────────────────────────────────────────────────────
  private readonly perms = inject(Permission);
  private readonly createApi = inject(CmsItemCreate);
  protected readonly ACCEPT = CMS_DOC_ACCEPT;
  protected docTypeLabel = cmsDocTypeLabel;
  protected canUpload = computed(() =>
    this.perms.canAny(CMS_ROLES.items),
  );
  private documentTypesRes = resource({ loader: async () => this.createApi.documentTypes() });
  protected uploadTypes = computed(() => {
    const types = this.documentTypesRes.value() ?? [];
    return types.length ? types : ['SUPPORTING'];
  });
  protected uploadType = signal('SUPPORTING');
  protected uploading = signal(false);

  protected asSelectValue = (e: Event): string => (e.target as HTMLSelectElement).value;
  protected asFiles = (e: Event): File[] => Array.from((e.target as HTMLInputElement).files ?? []);

  /** Uploads each chosen file under the selected category, one at a time,
   *  then reports what went through and what did not. */
  protected async uploadFiles(files: File[]): Promise<void> {
    if (!files.length || this.uploading()) return;
    const ok = files.filter((f) => CMS_DOC_EXTENSIONS.includes(this.extOf(f.name)));
    const skipped = files.filter((f) => !ok.includes(f));
    const type = this.uploadType();

    this.uploading.set(true);
    this.notice.set(null);
    const failed: string[] = [];
    let lastError = '';
    for (const f of ok) {
      try {
        await this.api.uploadDocument(this.oid(), f, type);
      } catch (err) {
        failed.push(f.name);
        lastError = cmsErrorMessage(err);
      }
    }
    this.uploading.set(false);
    if (ok.length > failed.length) this.documentsRes.reload();

    const parts: string[] = [];
    const sent = ok.length - failed.length;
    if (sent) parts.push(`${sent} document(s) uploaded as ${cmsDocTypeLabel(type)}.`);
    if (failed.length) parts.push(`Could not upload ${failed.join(', ')} — ${lastError}`);
    if (skipped.length) parts.push(`Only PDF, CSV, XLSX and EML files are allowed — skipped ${skipped.map((f) => f.name).join(', ')}.`);
    this.notice.set({ text: parts.join(' '), kind: failed.length || skipped.length ? 'bad' : 'ok' });
  }

  private extOf(name: string): string {
    const i = name.lastIndexOf('.');
    return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
  }

  protected loadingDocOid = signal<number | null>(null);
  protected previewDoc = signal<{ name: string; blob: Blob } | null>(null);

  protected formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  protected async openDocPreview(doc: CmsInventoryDocument): Promise<void> {
    if (this.loadingDocOid() != null) return;
    this.loadingDocOid.set(doc.oid);
    try {
      const blob = await this.api.getDocumentContent(this.oid(), doc.oid);
      this.previewDoc.set({ name: doc.documentName, blob });
    } catch (err) {
      this.notice.set({ text: `Could not load document — ${cmsErrorMessage(err)}`, kind: 'bad' });
    } finally {
      this.loadingDocOid.set(null);
    }
  }

  protected detail = resource({
    params: () => this.oid(),
    loader: async ({ params: oid }) => this.api.getByOid(oid),
  });

  // The item's own `organizationOids` carries oids only. This endpoint
  // returns the same set with names, codes and — the reason it is used
  // here — each organization's own sync state.
  protected orgRows = resource({
    params: () => this.oid(),
    loader: async ({ params: oid }) => this.api.listOrganizations(oid),
  });

  // The full catalog, for the picker. One page covers all 27 orgs.
  protected allOrgs = resource({ loader: async () => this.lov.listOrganizations() });

  protected historyRes = resource({
    params: () => this.oid(),
    loader: async ({ params: oid }) => this.api.history(oid),
  });
  protected historyEntries = computed<CmsInventoryHistoryEntry[]>(() => this.historyRes.value() ?? []);

  protected attached = computed<CmsItemOrganization[]>(() => this.orgRows.value() ?? []);

  /** Attached but not yet accepted by the ERP — what the Sync buttons act on. */
  protected unsyncedCount = computed(() => this.attached().filter((o) => !this.settled(o)).length);

  /** The catalog minus what is already attached; adding a duplicate is not
   *  a thing the user can usefully ask for. */
  protected addable = computed(() => {
    const have = new Set(this.attached().map((o) => o.organizationOid));
    return (this.allOrgs.value() ?? []).filter((o) => !have.has(o.oid));
  });

  protected picking = signal(false);
  protected pickerFilter = signal('');
  protected chosen = signal<ReadonlySet<number>>(new Set<number>());
  protected saving = signal(false);
  protected syncingTarget = signal<CmsTargetSystem | null>(null);
  protected notice = signal<{ text: string; kind: 'ok' | 'bad' } | null>(null);

  protected asInput = (e: Event): string => (e.target as HTMLInputElement).value;

  protected pickerRows = computed(() => {
    const q = this.pickerFilter().trim().toLowerCase();
    const rows = this.addable();
    if (!q) return rows;
    return rows.filter((o) => `${o.name} ${o.code}`.toLowerCase().includes(q));
  });

  protected settled(o: CmsItemOrganization): boolean {
    return isOrgSettled(o.syncStatus);
  }

  /** Whether the Sync-to-<target> button should show, item-wide. Prefers
   *  the backend's own interfaceActions flags (see the interface doc
   *  comment in cms-inventory.ts for why); falls back to "any attached org
   *  isn't settled yet" only for older responses without that field. */
  protected canSync(d: CmsInventoryItem, target: CmsTargetSystem): boolean {
    const action = target === 'ORACLE' ? d.interfaceActions?.oracle : d.interfaceActions?.datatex;
    if (action) return action.visible && action.enabled;
    return this.attached().some((o) => !this.settled(o));
  }

  protected openPicker(): void {
    this.chosen.set(new Set());
    this.pickerFilter.set('');
    this.picking.set(true);
  }

  protected closePicker(): void {
    this.picking.set(false);
  }

  protected toggleChoice(oid: number): void {
    this.chosen.update((cur) => {
      const next = new Set(cur);
      if (next.has(oid)) next.delete(oid);
      else next.add(oid);
      return next;
    });
  }

  /**
   * Attaches the chosen organizations. The POST answers with the item's
   * full organization list, but the list is reloaded from the GET anyway:
   * it is the one source the rest of the tab already reads, so refreshing
   * it keeps the two from disagreeing if the POST's view is narrower.
   */
  protected async addChosen(): Promise<void> {
    const oids = [...this.chosen()];
    if (!oids.length || this.saving()) return;

    this.saving.set(true);
    this.notice.set(null);
    try {
      await this.api.addOrganizations(this.oid(), oids);
      this.picking.set(false);
      this.chosen.set(new Set());
      this.orgRows.reload();
      this.detail.reload();
      this.notice.set({ text: `${oids.length} organization(s) added.`, kind: 'ok' });
    } catch (err) {
      this.notice.set({ text: `Could not add — ${cmsErrorMessage(err)}`, kind: 'bad' });
    } finally {
      this.saving.set(false);
    }
  }

  /**
   * Pushes the item to the given ERP. Item-level, not organization-level:
   * there is no per-organization interface route for either target, so one
   * press hands over the whole item and every attached organization's
   * status can move. The list is reloaded afterwards for exactly that
   * reason, rather than patching the one row that was clicked.
   */
  protected async syncOrg(target: CmsTargetSystem): Promise<void> {
    if (this.syncingTarget() !== null) return;

    this.syncingTarget.set(target);
    this.notice.set(null);
    try {
      if (target === 'ORACLE') await this.api.syncToOracle(this.oid());
      else await this.api.syncToDatatex(this.oid());
      this.orgRows.reload();
      this.detail.reload();
      this.notice.set({ text: `Sent to ${target === 'ORACLE' ? 'Oracle' : 'Datatex'}.`, kind: 'ok' });
    } catch (err) {
      const text = cmsErrorMessage(err, (s) =>
        s === 409 ? 'this item has already been sent, or is not in a state that allows syncing.' : null,
      );
      this.notice.set({ text: `${target === 'ORACLE' ? 'Oracle' : 'Datatex'} sync failed — ${text}`, kind: 'bad' });
    } finally {
      this.syncingTarget.set(null);
    }
  }


  protected orgName(oid: number): string {
    return this.allOrgs.value()?.find((o) => o.oid === oid)?.name || `Organization ${oid}`;
  }

  protected orgCode(oid: number): string {
    return this.allOrgs.value()?.find((o) => o.oid === oid)?.code || String(oid);
  }

  protected syncBadgeClass(status: string): 'ok' | 'warn' | 'muted' {
    if (status === 'SYNCED') return 'ok';
    if (status === 'FAILED') return 'warn';
    return 'muted';
  }

  protected overviewRows(d: CmsInventoryItem): KV[] {
    return [
      toKv('UOM', d.uom),
      toKv('Group type', d.groupType),
      toKv('Source system', d.sourceSystem),
      toKv('Status', d.currentStatus ?? '—'),
      toKv('Supplier', d.supplierName ?? '—'),
      toKv('Requestor', d.requestorName ?? '—'),
      toKv('ZDHC level', d.zdhcLevel ?? '—'),
      toKv('Created', d.createdAt?.slice(0, 10) ?? '—'),
      toKv('Updated', d.updatedAt?.slice(0, 10) ?? '—'),
    ];
  }

  protected attributeRows(d: CmsInventoryItem): KV[] {
    const attrs = d.attributes ?? {};
    const rows: KV[] = [];
    const used = new Set<string>();

    // Paired rows never span both columns, or the pair would split across
    // lines; a long value wraps inside its own half instead. A pair with
    // one side missing keeps a dash in that cell to hold the alignment.
    for (const entry of ATTRIBUTE_LAYOUT) {
      if (typeof entry === 'string') {
        if (!(entry in attrs)) continue;
        used.add(entry);
        rows.push({ label: ATTRIBUTE_LABELS[entry] ?? entry, value: attrs[entry] || '—', wide: true });
        continue;
      }
      const [nameKey, oidKey] = entry;
      if (!(nameKey in attrs) && !(oidKey in attrs)) continue;
      used.add(nameKey).add(oidKey);
      rows.push({ label: ATTRIBUTE_LABELS[nameKey] ?? nameKey, value: attrs[nameKey] || '—' });
      rows.push({ label: ATTRIBUTE_LABELS[oidKey] ?? oidKey, value: attrs[oidKey] || '—' });
    }

    // Anything not laid out above follows, in the order the API sent it.

    for (const [key, value] of Object.entries(attrs)) {
      if (used.has(key) || key.toLowerCase() === BANNED_CHEMICAL_ATTR_KEY) continue;
      rows.push(toKv(ATTRIBUTE_LABELS[key] ?? key, value));
    }
    return rows;
  }

  /** Parses the banned-chemical-selection attribute (see
   *  BANNED_CHEMICAL_ATTR_KEY above) into its `databases` list, or null if
   *  the item has none / it doesn't parse. */
  protected bannedChemicals(d: CmsInventoryItem): BannedChemicalDatabaseMatch[] | null {
    const raw = Object.entries(d.attributes ?? {}).find(
      ([key]) => key.toLowerCase() === BANNED_CHEMICAL_ATTR_KEY,
    )?.[1];
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as BannedChemicalSelection;
      return parsed.databases?.length ? parsed.databases : null;
    } catch {
      return null;
    }
  }
}

function toKv(label: string, value: string): KV {
  return { label, value, wide: value.length > WIDE_VALUE_CHARS };
}
