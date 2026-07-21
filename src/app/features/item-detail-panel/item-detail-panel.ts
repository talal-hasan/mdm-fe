import { Component, computed, inject, input, output, resource, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { Inventory } from '../inventory/inventory';
import { ItemDetail } from '../inventory/inventory.types';
import { InventoryApproval, HistoryEntry } from '../requested-items/similarity';

type Tab = 'overview' | 'attributes' | 'organizations' | 'subassemblies' | 'audit' | 'history';

interface KV { label: string; value: string }

@Component({
  selector: 'app-item-detail-panel',
  imports: [DatePipe, DecimalPipe],
  styleUrl: './item-detail-panel.scss',
  template: `
    <div class="dp__backdrop" (click)="close.emit()">
      <aside class="dp__panel" (click)="$event.stopPropagation()">
        @if (loading()) {
          <div class="dp__loading">Loading item…</div>
        } @else if (!detail()) {
          <div class="dp__loading">Item not found.</div>
        } @else {
          @let d = detail()!;
          <header class="dp__head">
            <div>
              <div class="dp__code">{{ d.itemCode }}</div>
              <div class="dp__desc">{{ d.description }}</div>
            </div>
            <button type="button" class="dp__close" (click)="close.emit()" aria-label="Close">&#10005;</button>
          </header>

          <div class="dp__badges">
            <span class="dp__badge" [class]="'dp__badge--' + stageClass(d.itemStage)">{{ d.itemStage }}</span>
            <span class="dp__badge dp__badge--muted">{{ d.itemType }}</span>
            @if (!d.isActive) { <span class="dp__badge dp__badge--off">Inactive</span> }
          </div>

          <nav class="dp__tabs">
            <button type="button" class="dp__tab" [class.is-on]="tab() === 'overview'" (click)="tab.set('overview')">Overview</button>
            <button type="button" class="dp__tab" [class.is-on]="tab() === 'attributes'" (click)="tab.set('attributes')">Attributes</button>
            <button type="button" class="dp__tab" [class.is-on]="tab() === 'organizations'" (click)="tab.set('organizations')">Organizations</button>
            @if (d.subAssemblies.length) {
              <button type="button" class="dp__tab" [class.is-on]="tab() === 'subassemblies'" (click)="tab.set('subassemblies')">Sub-assemblies</button>
            }
            <button type="button" class="dp__tab" [class.is-on]="tab() === 'audit'" (click)="tab.set('audit')">Audit</button>
            @if (hasHistory()) {
              <button type="button" class="dp__tab" [class.is-on]="tab() === 'history'" (click)="tab.set('history')">History</button>
            }
          </nav>

          <div class="dp__body">
            @switch (tab()) {
              @case ('overview') {
                <dl class="dp__kv">
                  @for (row of overviewRows(); track row.label) {
                    <div class="dp__row"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
                  }
                </dl>
              }
              @case ('attributes') {
                @if (attributeRows().length) {
                  <dl class="dp__kv">
                    @for (row of attributeRows(); track row.label) {
                      <div class="dp__row"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
                    }
                  </dl>
                } @else {
                  <p class="dp__empty">No attribute data.</p>
                }
              }
              @case ('organizations') {
                @if (d.assignedOrganizations.length) {
                  <ul class="dp__orgList">
                    @for (o of d.assignedOrganizations; track o.organizationId) {
                      <li class="dp__orgItem">
                        <span class="dp__orgName">{{ o.organizationName }}</span>
                        <span class="dp__orgCode">{{ o.organizationCode }}</span>
                      </li>
                    }
                  </ul>
                } @else {
                  <p class="dp__empty">No organizations assigned.</p>
                }
              }
              @case ('subassemblies') {
                <table class="dp__satable">
                  <thead>
                    <tr>
                      <th>Item code</th>
                      <th>Description</th>
                      <th class="dp__saratio">Ratio</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (sa of d.subAssemblies; track sa.oid) {
                      <tr>
                        <td class="dp__sacode">{{ sa.subInventoryItemCode }}</td>
                        <td class="dp__sadesc" [title]="sa.subInventoryItemDescription">{{ sa.subInventoryItemDescription }}</td>
                        <td class="dp__saratio">{{ sa.ratio * 100 | number: '1.0-2' }}%</td>
                      </tr>
                    }
                  </tbody>
                </table>
              }
              @case ('audit') {
                <dl class="dp__kv">
                  @for (row of auditRows(); track row.label) {
                    <div class="dp__row"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
                  }
                </dl>
              }
              @case ('history') {
                @if (historyLoading()) {
                  <p class="dp__empty">Loading history…</p>
                } @else if (historyError()) {
                  <p class="dp__empty">{{ historyError() }}</p>
                } @else if (!historyEntries().length) {
                  <p class="dp__empty">No history recorded yet.</p>
                } @else {
                  <ol class="dp__history">
                    @for (entry of historyEntries(); track entry.oid) {
                      <li class="dp__historyItem">
                        <div class="dp__historyHead">
                          <span class="dp__historyAction">{{ entry.actionType }}</span>
                          <span class="dp__historyWhen">{{ entry.performedAt | date: 'medium' }}</span>
                        </div>
                        <p class="dp__historyWho">{{ entry.employeeName ?? entry.employeeCode ?? 'Unknown' }}</p>
                        @if (entry.fromStage && entry.fromStage !== entry.toStage) {
                          <p class="dp__historyTransition">{{ entry.fromStage }} &#8594; {{ entry.toStage }}</p>
                        }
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
  `,
})
export class ItemDetailPanel {
  oid = input.required<number>();
  close = output<void>();

  private inventory = inject(Inventory);
  private approvalApi = inject(InventoryApproval);
  protected tab = signal<Tab>('overview');
  protected hasHistory = computed(() => this.approvalApi.hasHistory);

  private detailRes = resource<ItemDetail | null, number>({
    params: () => this.oid(),
    loader: async ({ params }) => this.inventory.getDetailByOid(params),
  });
  protected detail = computed(() => this.detailRes.value() ?? null);
  protected loading = computed(() => this.detailRes.isLoading());

  private historyRes = resource<HistoryEntry[], number | null>({
    params: () => (this.hasHistory() ? this.oid() : null),
    loader: async ({ params }) => {
      if (params == null) return [];
      const entries = await this.approvalApi.history(params);
      return [...entries].sort((a, b) => b.performedAt.localeCompare(a.performedAt));
    },
  });
  protected historyEntries = computed(() => this.historyRes.value() ?? []);
  protected historyLoading = computed(() => this.historyRes.isLoading());
  protected historyError = computed(() => (this.historyRes.error() ? 'Could not load history for this item.' : null));

  protected stageClass(stage: string): string {
    const s = stage?.toUpperCase();
    if (s === 'APPROVED' || s === 'ACTIVE') return 'ok';
    if (s === 'DRAFT') return 'muted';
    if (s?.startsWith('PENDING')) return 'warn';
    if (s === 'REJECTED') return 'bad';
    return 'muted';
  }

  protected overviewRows = computed<KV[]>(() => {
    const d = this.detail();
    if (!d) return [];
    return this.rows([
      ['UOM', d.uom],
      ['HS code', d.hsCode],
      ['HS description', d.hsCodeDesc],
      ['Is traceable', bool(d.isTraceable)],
      ['Is special item', bool(d.isSpecialItem)],
      ['Is imported', bool(d.isImported)],
      ['Recipe series', d.recipeSeries],
      ['Lead time (days)', d.leadTime],
      ['MOQ', d.moq],
      ['EOQ', d.eoq],
      ['Reorder level', d.reorderLevel],
      ['Safety stock (days)', d.safetyStockDays],
    ]);
  });

  protected attributeRows = computed<KV[]>(() => {
    const d = this.detail();
    if (!d?.metadata) return [];
    return Object.entries(d.metadata)
      .filter(([, v]) => v != null && v !== '')
      .map(([k, v]) => ({ label: humanize(k), value: String(v) }));
  });

  protected auditRows = computed<KV[]>(() => {
    const d = this.detail();
    if (!d) return [];
    return this.rows([
      ['Created', d.createdAtDisplay],
      ['Modified', d.dateModifiedDisplay],
      ['Updated', d.updatedAtDisplay],
      ['ERP source', d.erpSourceName],
      ['ERP item OID', d.oidErpItem],
      ['Synced', bool(d.isSync)],
      ['Content ratio pushed to ERP', bool(d.isContentRatioPushToErp)],
    ]);
  });

  private rows(pairs: [string, unknown][]): KV[] {
    return pairs
      .filter(([, v]) => v != null && v !== '')
      .map(([label, v]) => ({ label, value: String(v) }));
  }
}

function bool(v: boolean): string {
  return v ? 'Yes' : 'No';
}

function humanize(key: string): string {
  // oidColor -> OID Color, shadeTag -> Shade Tag
  const spaced = key.replace(/([A-Z])/g, ' $1').trim();
  const withOid = spaced.replace(/^oid /i, 'OID ');
  return withOid.charAt(0).toUpperCase() + withOid.slice(1);
}
