import { Component, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { RequestedItemsStore } from './requested-items.store';
import { ItemDetailPanel } from '../item-detail-panel/item-detail-panel';
import { Inventory } from '../inventory/inventory';
import { Permission } from '../../core/auth/permission';
import { Access } from '../../core/auth/access';
import { SourceContext } from '../../core/auth/source-context';
import { Similarity, SimilarityResult, SIMILARITY_AUTO_APPROVE_THRESHOLD } from './similarity';
import { Item, ItemSort } from '../inventory/inventory.types';
import { CmsInventoryList } from '../cms/cms-inventory-list';
import { ErpSync } from '../system/erp-sync';
import { exportItemsToExcel } from '../inventory/item-list-tools';

type WorkflowKind = 'submit' | 'approve' | 'reject';

@Component({
  selector: 'app-requested-items',
  imports: [DecimalPipe, RouterLink, ItemDetailPanel, CmsInventoryList],
  providers: [RequestedItemsStore],
  templateUrl: './requested-items.html',
  styleUrl: './requested-items.scss',
})
export class RequestedItems {
  protected store = inject(RequestedItemsStore);
  protected readonly pageSizes = [25, 50, 100];

  protected sortMark(field: ItemSort['field']): string {
    const s = this.store.query().sort;
    return s.field !== field ? '⇅' : s.dir === 'asc' ? '↑' : '↓';
  }
  protected perms = inject(Permission);
  private access = inject(Access);
  protected sourceCtx = inject(SourceContext);
  private inventory = inject(Inventory);
  private similarityApi = inject(Similarity);
  private erp = inject(ErpSync);

  // Approval already pushes an item to Oracle. This is the retry for the
  // ones that did not land -- the endpoint syncs every approved item still
  // waiting to be sent. It reaches ERP, so it arms on the first click and
  // only fires on the second.
  protected pushArmed = signal(false);
  protected pushing = signal(false);
  private pushTimer: ReturnType<typeof setTimeout> | undefined;

  protected async pushToOracle(): Promise<void> {
    if (this.pushing()) return;

    if (!this.pushArmed()) {
      this.pushArmed.set(true);
      clearTimeout(this.pushTimer);
      this.pushTimer = setTimeout(() => this.pushArmed.set(false), 4000);
      return;
    }

    clearTimeout(this.pushTimer);
    this.pushArmed.set(false);
    this.pushing.set(true);
    try {
      const msg = await this.erp.pushApprovedItems();
      this.notice.set(msg);
      await this.store.reload();
    } catch (err) {
      this.notice.set(err instanceof Error ? err.message : 'Could not reach Oracle.');
    } finally {
      this.pushing.set(false);
    }
  }

  constructor() {
    // One-shot notice from ItemWizard.submit() when an item was routed here
    // for review — read once from navigation state, never persisted, so a
    // page refresh won't keep re-showing it. getCurrentNavigation() isn't
    // reliable by the time this lazy-loaded component's constructor runs,
    // so history.state (which Router.navigate's `state` option writes to)
    // is the robust way to read it here.
    const state = history.state as Record<string, unknown> | undefined;
    const incoming = state?.['notice'];
    if (typeof incoming === 'string') {
      this.showNotice(incoming);
      // One-shot: the browser keeps history.state across a page refresh,
      // so without removing it the same notice came back on every reload.
      // The rest of the state (the router's own navigationId) is kept.
      const { notice: _consumed, ...rest } = state ?? {};
      history.replaceState(rest, '');
    }
  }

  protected readonly threshold = SIMILARITY_AUTO_APPROVE_THRESHOLD;
  protected selectedOid = signal<number | null>(null);
  // Per system: a requestor submits, an approver approves/rejects, and
  // neither right carries over to the other system (core/auth/access.ts).
  protected canReview = () => this.access.canReviewItem();
  protected canSubmit = () => this.access.canSubmitItem();

  // itemStage naming isn't fully confirmed across every possible value, so
  // this checks loosely rather than against one exact string per stage.
  protected canSubmitRow(item: Item): boolean {
    const s = (item.itemStage || '').toUpperCase();
    return (s.includes('DRAFT') || s.includes('REJECT')) && this.canSubmit();
  }

  protected canReviewRow(item: Item): boolean {
    const s = (item.itemStage || '').toUpperCase();
    return !s.includes('DRAFT') && !s.includes('REJECT') && !s.includes('APPROV') && this.canReview();
  }

  private timer: ReturnType<typeof setTimeout> | undefined;

  // ── Workflow confirm dialog ─────────────────────────────────────────
  protected workflowTarget = signal<{ row: Item; kind: WorkflowKind } | null>(null);
  protected workflowComments = signal('');
  protected workflowError = signal<string | null>(null);
  protected notice = signal<string | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  // ── Similarity report ────────────────────────────────────────────────
  protected similarityTarget = signal<Item | null>(null);
  protected similarityResult = signal<SimilarityResult | null>(null);
  protected similarityLoading = signal(false);
  protected similarityError = signal<string | null>(null);

  protected onText(key: 'itemCode' | 'description', value: string): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.store.patchFilters({ [key]: value || undefined }), 300);
  }

  protected clearFilter(key: 'itemCode' | 'description', input: HTMLInputElement): void {
    clearTimeout(this.timer);
    input.value = '';
    this.store.patchFilters({ [key]: undefined });
  }

  protected exporting = signal(false);

  /** Downloads every item matching the filters, not just the rows loaded. */
  protected async exportExcel(): Promise<void> {
    if (this.exporting()) return;
    this.exporting.set(true);
    try {
      const datatex = this.sourceCtx.active() === 'datatex-apparel';
      const name = await exportItemsToExcel(await this.store.exportRows(), {
        datatex,
        baseName: datatex ? 'datatex-requested-items' : 'oracle-requested-items',
      });
      this.showNotice(`Exported ${name}.`);
    } catch {
      this.showNotice('Could not create the Excel file.');
    } finally {
      this.exporting.set(false);
    }
  }

  protected openDetail(oid: number): void {
    this.selectedOid.set(oid);
  }

  // ── Similarity report ────────────────────────────────────────────────
  protected async openSimilarity(item: Item): Promise<void> {
    this.similarityTarget.set(item);
    this.similarityResult.set(null);
    this.similarityError.set(null);
    this.similarityLoading.set(true);
    try {
      const detail = await this.inventory.getDetailByOid(item.oid);
      if (!detail) throw new Error('Could not load item details.');
      const body = this.similarityApi.buildRequestFrom(detail);
      const result = await this.similarityApi.check(body);
      this.similarityResult.set(result);
    } catch (err) {
      this.similarityError.set(err instanceof Error ? err.message : 'Could not run the similarity check.');
    } finally {
      this.similarityLoading.set(false);
    }
  }

  protected closeSimilarity(): void {
    this.similarityTarget.set(null);
  }

  protected topScore(): number | null {
    const matches = this.similarityResult()?.ai_top_similarity_matches ?? [];
    return matches.length ? Math.max(...matches.map((m) => m.similarity_score_percent)) : null;
  }

  // ── Approve / reject workflow ────────────────────────────────────────
  protected openWorkflow(row: Item, kind: WorkflowKind): void {
    this.workflowTarget.set({ row, kind });
    this.workflowComments.set('');
    this.workflowError.set(null);
  }

  protected closeWorkflow(): void {
    this.workflowTarget.set(null);
  }

  protected async confirmWorkflow(): Promise<void> {
    const target = this.workflowTarget();
    if (!target) return;
    const body = {
      employeeCode: this.perms.username() || 'unknown',
      employeeName: this.perms.fullName() || this.perms.username() || 'Unknown',
      comments: this.workflowComments() || undefined,
    };

    this.workflowError.set(null);
    const res =
      target.kind === 'submit'
        ? await this.store.submit(target.row.oid, body)
        : target.kind === 'approve'
          ? await this.store.approve(target.row.oid, body)
          : await this.store.reject(target.row.oid, body);

    if (res.ok) {
      this.workflowTarget.set(null);
      const verb = target.kind === 'submit' ? 'submitted for review' : target.kind === 'approve' ? 'approved and synced to ERP' : 'rejected';
      this.showNotice(`"${target.row.itemCode || target.row.description}" was ${verb}.`);
    } else {
      this.workflowError.set(res.error ?? 'Action failed. Please try again.');
    }
  }

  protected showNotice(msg: string): void {
    clearTimeout(this.noticeTimer);
    this.notice.set(msg);
    this.noticeTimer = setTimeout(() => this.notice.set(null), 3500);
  }
}
