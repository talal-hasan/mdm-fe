import { Component, computed, effect, inject, input, output, resource, signal } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { Router } from '@angular/router';
import { Inventory, SourceVariant } from '../inventory/inventory';
import { ItemDetail, YarnSearchResult } from '../inventory/inventory.types';
import { InventoryApproval, HistoryEntry } from '../requested-items/similarity';
import { formatHsCode } from '../../core/format/hs-code';
import { ApiError } from '../item-wizard/api-error';
import { ApparelItems } from '../item-wizard/apparel-items';
import { Lov } from '../item-wizard/lov';
import { LovOption } from '../item-wizard/wizard.types';
import { Permission } from '../../core/auth/permission';
import { Access } from '../../core/auth/access';
import { SourceContext } from '../../core/auth/source-context';
import { Organizations, Organization } from '../item-wizard/organizations';

type Tab = 'overview' | 'content' | 'attributes' | 'organizations' | 'subassemblies' | 'audit' | 'history' | 'colors';

/** One color already linked to the item, read off the raw Datatex record
 *  (the mapped ItemDetail folds colors down into display strings and loses
 *  the structure a picker needs). */
interface LinkedColor {
  code: string;
  description: string;
}

// Only these two item types take multiple colors per the mapping sheet —
// every other Apparel type's color field is single-select on the wizard
// itself, and Oracle items have no Datatex color concept at all.
const MULTI_COLOR_ITEM_TYPES = new Set(['DSY', 'FIL']);

// `wide` makes a row span both grid columns — set for values too long
// to sit legibly in half the panel width (see WIDE_VALUE_CHARS).
interface KV { label: string; value: string; wide?: boolean }

/** A titled run of KV rows. The overview and attribute dumps were long flat
 *  lists in which nothing related sat next to anything else. */
interface KVGroup { title: string; rows: KV[] }

// Roughly the point at which a value stops fitting one grid column at
// the panel's width without wrapping to three or more lines.
const WIDE_VALUE_CHARS = 34;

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
            <div class="dp__headActions">
              @if (canEdit(d)) {
                <button type="button" class="dp__edit" (click)="openEdit()">Edit</button>
              }
              <button type="button" class="dp__close" (click)="close.emit()" aria-label="Close">&#10005;</button>
            </div>
          </header>

          <div class="dp__badges">
            <span class="dp__badge" [class]="'dp__badge--' + stageClass(d.itemStage)">{{ d.itemStage }}</span>
            @if (!d.isActive) { <span class="dp__badge dp__badge--off">Inactive</span> }
          </div>

          <nav class="dp__tabs">
            <button type="button" class="dp__tab" [class.is-on]="tab() === 'overview'" (click)="tab.set('overview')">Overview</button>
            @if (d.contentComponents.length) {
              <button type="button" class="dp__tab" [class.is-on]="tab() === 'content'" (click)="tab.set('content')">Content</button>
            }
            <button type="button" class="dp__tab" [class.is-on]="tab() === 'attributes'" (click)="tab.set('attributes')">Attributes</button>
            @if (orgTabVisible()) {
              <button type="button" class="dp__tab" [class.is-on]="tab() === 'organizations'" (click)="tab.set('organizations')">Organizations</button>
            }
            @if (colorsEditable()) {
              <button type="button" class="dp__tab" [class.is-on]="tab() === 'colors'" (click)="tab.set('colors')">
                Colors
                @if (linkedColors().length) { <span class="dp__tabCount">{{ linkedColors().length }}</span> }
              </button>
            }
            @if (d.subAssemblies.length || subAssembliesEditable()) {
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
                @for (g of overviewGroups(); track g.title) {
                  <section class="dp__group">
                    <h3 class="dp__groupTitle">{{ g.title }}</h3>
                    <dl class="dp__kv">
                      @for (row of g.rows; track row.label) {
                        <div class="dp__row" [class.dp__row--wide]="row.wide"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
                      }
                    </dl>
                  </section>
                }
                @if (contentSummary(); as cs) {
                  <section class="dp__group">
                    <h3 class="dp__groupTitle">Content</h3>
                    <p class="dp__contentSummary">{{ cs }}</p>
                    <button type="button" class="dp__inlineLink" (click)="tab.set('content')">See full breakdown &#8594;</button>
                  </section>
                }
              }
              @case ('content') {
                <table class="dp__satable">
                  <thead>
                    <tr>
                      <th class="dp__seq">#</th>
                      <th>Content</th>
                      <th>Certificate</th>
                      <th>Brand</th>
                      <th>Postfix</th>
                      <th>Prefix</th>
                      <th class="dp__saratio">Ratio</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (c of contentRows(); track c.componentSequence) {
                      <tr>
                        <td class="dp__seq">{{ c.componentSequence }}</td>
                        <td class="dp__sadesc">{{ c.fiberOriginal || '—' }}</td>
                        <td>{{ c.certificateOriginal || '—' }}</td>
                        <td>{{ c.brandOriginal || '—' }}</td>
                        <td>{{ c.postfixOriginal || '—' }}</td>
                        <td>{{ c.prefixOriginal || '—' }}</td>
                        <td class="dp__saratio">{{ c.ratio | number: '1.0-2' }}%</td>
                      </tr>
                    }
                  </tbody>
                  <tfoot>
                    <tr>
                      <td class="dp__totalLabel" colspan="6">Total</td>
                      <td class="dp__saratio" [class.dp__totalBad]="contentTotal() !== 100">
                        {{ contentTotal() | number: '1.0-2' }}%
                      </td>
                    </tr>
                  </tfoot>
                </table>
              }
              @case ('attributes') {
                @if (attributeGroups().length) {
                  @for (g of attributeGroups(); track g.title) {
                    <section class="dp__group">
                      <h3 class="dp__groupTitle">{{ g.title }}</h3>
                      <dl class="dp__kv">
                        @for (row of g.rows; track row.label) {
                          <div class="dp__row" [class.dp__row--wide]="row.wide"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
                        }
                      </dl>
                    </section>
                  }
                } @else {
                  <p class="dp__empty">No attribute data.</p>
                }
              }
              @case ('organizations') {
                @if (orgNotice(); as n) {
                  <div class="clr__notice" [class.clr__notice--bad]="n.kind === 'bad'">
                    <span>{{ n.text }}</span>
                    <button type="button" class="clr__noticeClose" (click)="orgNotice.set(null)" aria-label="Dismiss">&#10005;</button>
                  </div>
                }

                <div class="clr__bar">
                  <span class="clr__barCount">{{ d.assignedOrganizations.length }} assigned</span>
                  @if (!orgPicking() && canModify()) {
                    <button type="button" class="clr__btn clr__btn--primary" (click)="openOrgPicker()">+ Add organization</button>
                  }
                </div>

                @if (orgPicking()) {
                  <div class="clr__picker">
                    <div class="clr__pickerHead">
                      <strong>Add organizations</strong>
                      <button type="button" class="dp__inlineLink" (click)="closeOrgPicker()">Cancel</button>
                    </div>

                    @if (orgCatalogLoading()) {
                      <p class="dp__empty">Loading organizations…</p>
                    } @else if (!addableOrgs().length) {
                      <p class="dp__empty">Every organization is already assigned.</p>
                    } @else {
                      <input
                        class="clr__search"
                        type="text"
                        placeholder="Filter organizations…"
                        [value]="orgFilter()"
                        (input)="orgFilter.set(asInput($event))"
                      />
                      <ul class="clr__pickList">
                        @for (o of addableOrgs(); track o.organizationId) {
                          <li>
                            <label class="clr__pickItem">
                              <input type="checkbox" [checked]="chosenOrgs().has(o.organizationId)" (change)="toggleOrgChoice(o.organizationId)" />
                              <span class="clr__pickName">{{ o.organizationName }}</span>
                              <span class="dp__orgCode">{{ o.organizationCode }}</span>
                            </label>
                          </li>
                        }
                      </ul>
                      <button
                        type="button"
                        class="clr__btn clr__btn--primary clr__btn--block"
                        [disabled]="!chosenOrgs().size || addingOrgs()"
                        (click)="addChosenOrgs()"
                      >
                        {{ addingOrgs() ? 'Adding…' : 'Add ' + chosenOrgs().size + ' organization(s)' }}
                      </button>
                    }
                  </div>
                }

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

                @if (canModify()) {
                <section class="dp__group dp__sourceSection">
                  <h3 class="dp__groupTitle">Add source</h3>
                  <p class="dp__sub">
                    Requests an additional source for this item. Picking Import creates a brand-new item with its own
                    item code — it does not change this one.
                  </p>
                  @if (sourceNotice(); as n) {
                    <div class="clr__notice" [class.clr__notice--bad]="n.kind === 'bad'">
                      <span>{{ n.text }}</span>
                      <button type="button" class="clr__noticeClose" (click)="sourceNotice.set(null)" aria-label="Dismiss">&#10005;</button>
                    </div>
                  }
                  <div class="dp__sourcePills">
                    @for (s of sourceOptions; track s) {
                      <button
                        type="button"
                        class="clr__btn"
                        [class.clr__btn--primary]="chosenSources().has(s)"
                        [class.dp__sourcePill--current]="s === currentSourceVariant()"
                        [disabled]="s === currentSourceVariant()"
                        [title]="s === currentSourceVariant() ? 'This item is already this source' : ''"
                        (click)="toggleSource(s)"
                      >{{ s }}{{ s === currentSourceVariant() ? ' (current)' : '' }}</button>
                    }
                  </div>
                  <button
                    type="button"
                    class="clr__btn clr__btn--primary"
                    [disabled]="!chosenSources().size || addingSource()"
                    (click)="submitSourceVariants()"
                  >
                    {{ addingSource() ? 'Submitting…' : 'Add source(s)' }}
                  </button>
                </section>
                }
              }
              @case ('colors') {
                @if (colorNotice(); as n) {
                  <div class="clr__notice" [class.clr__notice--bad]="n.kind === 'bad'">
                    <span>{{ n.text }}</span>
                    <button type="button" class="clr__noticeClose" (click)="colorNotice.set(null)" aria-label="Dismiss">&#10005;</button>
                  </div>
                }

                <div class="clr__bar">
                  <span class="clr__barCount">{{ linkedColors().length }} linked</span>
                  @if (!picking() && canModify()) {
                    <button type="button" class="clr__btn clr__btn--primary" (click)="openColorPicker()">+ Add colors</button>
                  }
                </div>

                @if (picking()) {
                  <div class="clr__picker">
                    <div class="clr__pickerHead">
                      <strong>Add colors</strong>
                      <button type="button" class="dp__inlineLink" (click)="closeColorPicker()">Cancel</button>
                    </div>

                    <input
                      class="clr__search"
                      type="text"
                      placeholder="Type 2+ characters to search…"
                      [value]="colorQuery()"
                      (input)="onColorSearchInput(asInput($event))"
                    />

                    @if (colorOptionsLoading()) {
                      <p class="dp__empty">Searching…</p>
                    } @else if (colorQuery().trim().length < 2) {
                      <p class="dp__empty">Keep typing to search the color list.</p>
                    } @else if (!addableColors().length) {
                      <p class="dp__empty">No match, or every match is already linked.</p>
                    } @else {
                      <ul class="clr__pickList">
                        @for (o of addableColors(); track o.code) {
                          <li>
                            <label class="clr__pickItem">
                              <input type="checkbox" [checked]="chosenColors().has(o.code!)" (change)="toggleColorChoice(o)" />
                              <span class="clr__pickName">{{ o.label }}</span>
                            </label>
                          </li>
                        }
                      </ul>
                      <button
                        type="button"
                        class="clr__btn clr__btn--primary clr__btn--block"
                        [disabled]="!chosenColors().size || addingColors()"
                        (click)="addChosenColors()"
                      >
                        {{ addingColors() ? 'Adding…' : 'Add ' + chosenColors().size + ' color(s)' }}
                      </button>
                    }
                  </div>
                }

                @if (rawItemLoading() && !linkedColors().length) {
                  <p class="dp__empty">Loading colors…</p>
                } @else if (linkedColors().length) {
                  <ul class="dp__orgList">
                    @for (c of linkedColors(); track c.code + c.description) {
                      <li class="dp__orgItem">
                        <span class="dp__orgName">{{ c.description }}</span>
                        <span class="dp__orgCode">{{ c.code }}</span>
                      </li>
                    }
                  </ul>
                } @else {
                  <p class="dp__empty">No colors linked yet.</p>
                }
              }
              @case ('subassemblies') {
                @if (saNotice(); as n) {
                  <div class="clr__notice" [class.clr__notice--bad]="n.kind === 'bad'">
                    <span>{{ n.text }}</span>
                    <button type="button" class="clr__noticeClose" (click)="saNotice.set(null)" aria-label="Dismiss">&#10005;</button>
                  </div>
                }

                <div class="clr__bar">
                  <span class="clr__barCount">{{ d.subAssemblies.length }} linked</span>
                  @if (!saEditing() && canModify()) {
                    <button type="button" class="clr__btn clr__btn--primary" (click)="startSaEdit()">
                      {{ d.subAssemblies.length ? 'Edit sub-assemblies' : '+ Add sub-assembly' }}
                    </button>
                  }
                </div>

                @if (!saEditing()) {
                  @if (d.subAssemblies.length) {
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
                  } @else {
                    <p class="dp__empty">No sub-assemblies linked yet.</p>
                  }
                } @else {
                  <table class="dp__satable dp__satable--edit">
                    <thead>
                      <tr>
                        <th>Item code</th>
                        <th>Description</th>
                        <th class="dp__saratio">Ratio %</th>
                        <th class="dp__saact"></th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (r of saDraft(); track r.key; let i = $index) {
                        <tr [class.dp__saRowPicking]="saPickFor() === r.key" [class.dp__saRowBad]="saRowError(r)">
                          <td class="dp__sacode">{{ r.itemCode || '—' }}</td>
                          <td class="dp__sadesc" [title]="r.description">{{ r.description || 'No item chosen' }}</td>
                          <td class="dp__saratio">
                            <input
                              class="dp__saInput"
                              type="number"
                              min="0.01"
                              max="100"
                              step="0.01"
                              [value]="r.pct"
                              (input)="setSaPct(r.key, asInput($event))"
                              [attr.aria-label]="'Ratio for ' + (r.itemCode || 'row ' + (i + 1))"
                            />
                          </td>
                          <td class="dp__saact">
                            <button type="button" class="dp__inlineLink" (click)="pickSaItem(r.key)">Change</button>
                            @if (!r.oid) {
                              <button type="button" class="dp__inlineLink dp__inlineLink--bad" (click)="removeSaRow(r.key)">Remove</button>
                            }
                          </td>
                        </tr>
                      }
                    </tbody>
                    <tfoot>
                      <tr>
                        <td colspan="2" class="dp__saTotalLabel">Total</td>
                        <td class="dp__saratio" [class.dp__totalBad]="saTotal() > 100">{{ saTotal() | number: '1.0-2' }}%</td>
                        <td></td>
                      </tr>
                    </tfoot>
                  </table>

                  @if (saPickFor()) {
                    <div class="clr__picker">
                      <div class="clr__pickerHead">
                        <strong>{{ saPickFor() === 'new' ? 'Add sub-assembly' : 'Replace sub-assembly item' }}</strong>
                        <button type="button" class="dp__inlineLink" (click)="saPickFor.set(null)">Cancel</button>
                      </div>
                      <input
                        class="clr__search"
                        type="text"
                        placeholder="Type 2+ characters to search by description…"
                        [value]="saQuery()"
                        (input)="onSaSearchInput(asInput($event))"
                      />
                      @if (saOptionsLoading()) {
                        <p class="dp__empty">Searching…</p>
                      } @else if (saQuery().trim().length < 2) {
                        <p class="dp__empty">Keep typing to search inventory items.</p>
                      } @else if (!saOptions().length) {
                        <p class="dp__empty">No match.</p>
                      } @else {
                        <ul class="clr__pickList">
                          @for (o of saOptions(); track o.oid) {
                            <li>
                              <button type="button" class="clr__pickItem dp__saPickBtn" (click)="choseSaItem(o)">
                                <span class="clr__pickName">{{ o.description }}</span>
                                <span class="dp__orgCode">{{ o.itemCode }}</span>
                              </button>
                            </li>
                          }
                        </ul>
                      }
                    </div>
                  } @else {
                    <button type="button" class="dp__inlineLink dp__saAdd" [disabled]="saDraft().length >= saMaxRows" (click)="pickSaItem('new')">
                      + Add another sub-assembly
                    </button>
                  }

                  @if (saProblems().length) {
                    <ul class="dp__saProblems">
                      @for (pr of saProblems(); track pr) { <li>{{ pr }}</li> }
                    </ul>
                  }

                  <label class="dp__label dp__saComment">
                    Comment (optional)
                    <input
                      class="clr__search"
                      type="text"
                      maxlength="500"
                      placeholder="Why are these sub-assemblies changing?"
                      [value]="saComment()"
                      (input)="saComment.set(asInput($event))"
                    />
                  </label>

                  <div class="dp__saFoot">
                    <button type="button" class="clr__btn" [disabled]="savingSa()" (click)="cancelSaEdit()">Cancel</button>
                    <button
                      type="button"
                      class="clr__btn clr__btn--primary"
                      [disabled]="!saCanSave() || savingSa()"
                      (click)="saveSubAssemblies()"
                    >
                      {{ savingSa() ? 'Saving…' : 'Save sub-assemblies' }}
                    </button>
                  </div>
                }

                @if (subAssembliesEditable()) {
                  <section class="dp__saHistory">
                    <button type="button" class="dp__saHistoryToggle" (click)="saHistoryOpen.set(!saHistoryOpen())">
                      <span>Change history</span>
                      @if (saHistory().length) { <span class="dp__tabCount">{{ saHistory().length }}</span> }
                      <span class="dp__saHistoryChevron">{{ saHistoryOpen() ? '▾' : '▸' }}</span>
                    </button>
                    @if (saHistoryOpen()) {
                      @if (saHistoryLoading()) {
                        <p class="dp__empty">Loading history…</p>
                      } @else if (saHistoryError()) {
                        <p class="dp__empty">{{ saHistoryError() }}</p>
                      } @else if (!saHistory().length) {
                        <p class="dp__empty">No sub-assembly changes recorded yet.</p>
                      } @else {
                        <ol class="dp__history">
                          @for (h of saHistory(); track h.oid) {
                            <li class="dp__historyItem">
                              <div class="dp__historyHead">
                                <span class="dp__historyAction">{{ h.action }}</span>
                                <span class="dp__historyWhen">{{ h.performedAt | date: 'medium' }}</span>
                              </div>
                              <p class="dp__historyWho">{{ h.who }}</p>
                              @if (h.before || h.after) {
                                <p class="dp__historyTransition">
                                  @if (h.before) { <span class="dp__saWas">{{ h.before }}</span> &#8594; }
                                  <span>{{ h.after || 'removed' }}</span>
                                </p>
                              }
                              @if (h.comments) {
                                <p class="dp__historyComments">&quot;{{ h.comments }}&quot;</p>
                              }
                            </li>
                          }
                        </ol>
                      }
                    }
                  </section>
                }
              }
              @case ('audit') {
                <dl class="dp__kv">
                  @for (row of auditRows(); track row.label) {
                    <div class="dp__row" [class.dp__row--wide]="row.wide"><dt>{{ row.label }}</dt><dd>{{ row.value }}</dd></div>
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
                        <!-- Oracle's open-item step records the similarity check that
                             decided auto-approval vs. review. -->
                        @if (entry.similarityPercentage != null) {
                          <p class="dp__historyTransition">
                            Top similarity {{ entry.similarityPercentage | number: '1.0-2' }}%
                            @if (entry.decisionThreshold != null) { · threshold {{ entry.decisionThreshold | number: '1.0-2' }}% }
                          </p>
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
  private apparelItemsApi = inject(ApparelItems);
  private lov = inject(Lov);
  private perms = inject(Permission);
  private access = inject(Access);
  private sourceCtx = inject(SourceContext);
  /** Whether the controls that change this item (add organization / source /
   *  colours / sub-assemblies) are offered. Reading is never restricted. */
  protected canModify = this.access.canModifyItem;
  private orgsApi = inject(Organizations);
  private router = inject(Router);
  protected tab = signal<Tab>('overview');

  // A Datatex item never shows the Organizations tab; if it was the open
  // tab (e.g. switching from an Oracle item), fall back to Overview.
  private orgTabGuard = effect(() => {
    if (this.tab() === 'organizations' && this.detail() && !this.orgTabVisible()) this.tab.set('overview');
  });
  protected hasHistory = computed(() => this.approvalApi.hasHistory);

  private detailRes = resource<ItemDetail | null, number>({
    params: () => this.oid(),
    loader: async ({ params }) => this.inventory.getDetailByOid(params),
  });
  protected detail = computed(() => this.detailRes.value() ?? null);
  protected loading = computed(() => this.detailRes.isLoading());

  // ── Colors (DSY / FIL only) ───────────────────────────────────────────
  // itemTypeCode only exists on Datatex items, folded into metadata by
  // mapDatatexDetail — an Oracle item's metadata simply has no such key,
  // so this (and everything gated on it below) is naturally a no-op there.
  protected colorsEditable = computed(() =>
    MULTI_COLOR_ITEM_TYPES.has(String(this.detail()?.metadata?.['itemTypeCode'] ?? '')),
  );
  private colorUggKey = computed<'SCL' | 'FCL'>(() =>
    this.detail()?.metadata?.['itemTypeCode'] === 'FIL' ? 'FCL' : 'SCL',
  );

  // The mapped ItemDetail folds colors[] into display-only metadata
  // strings (color1/color1Code, ...) for the Attributes tab — fine for
  // reading, useless for a picker that needs the actual list. Fetched raw,
  // and only for the two item types that can take more than one.
  private rawItemRes = resource<Record<string, unknown> | null, number | null>({
    params: () => (this.colorsEditable() ? this.oid() : null),
    loader: async ({ params }) => (params == null ? null : this.inventory.getApparelItemRaw(params)),
  });
  protected rawItemLoading = computed(() => this.rawItemRes.isLoading());

  protected linkedColors = computed<LinkedColor[]>(() => {
    const raw = this.rawItemRes.value();
    const list = (raw?.['colors'] as Record<string, unknown>[] | undefined) ?? [];
    return list.map((c) => ({
      code: String(c['colorCode'] ?? ''),
      description: String(c['colorDescription'] ?? c['colorCode'] ?? ''),
    }));
  });

  protected picking = signal(false);
  protected colorQuery = signal('');
  private colorSearch = signal('');
  private colorSearchTimer?: ReturnType<typeof setTimeout>;
  // Keyed by oid (LovOption.code) but holding the whole option, not just
  // the key — addChosenColors needs each pick's lookupCode too, and a
  // second search can scroll the original option out of colorOptionsRes
  // entirely, so it has to be captured at toggle time, not re-derived
  // from whatever the results list currently holds.
  protected chosenColors = signal<ReadonlyMap<string, LovOption>>(new Map());
  protected addingColors = signal(false);
  protected colorNotice = signal<{ text: string; kind: 'ok' | 'bad' } | null>(null);

  // SCL/FCL are search-gated (2+ chars) server-side — there is no "browse
  // everything" to preload, so this only ever fires while the picker is
  // open and the box has enough in it, same as the wizard's own color
  // fields.
  private colorOptionsRes = this.lov.options(
    computed(() => (this.picking() ? this.colorUggKey() : undefined)),
    computed(() => ({ itemTypeCode: String(this.detail()?.metadata?.['itemTypeCode'] ?? '') })),
    this.colorSearch,
  );
  protected colorOptionsLoading = computed(() => this.colorOptionsRes.isLoading());

  /**
   * Search results minus what is already linked. Identity here is by
   * lookupCode — the read side's colorCode is that same business code
   * (confirmed against a real LOV row: lookupCode "918" is exactly what
   * comes back as colorCode once linked), not the lookup row's oid, so
   * this has to compare codes rather than oids.
   *
   * Getting this filter right matters beyond just tidiness: the earlier
   * version compared by description, and a description that didn't match
   * byte-for-byte (case, whitespace) let an already-linked color slip
   * through as "addable" — picking it alongside a genuinely new color
   * made the whole batch bounce off the backend's duplicate check, which
   * is exactly the "works on the second click" symptom this replaces.
   */
  protected addableColors = computed(() => {
    const have = new Set(this.linkedColors().map((c) => c.code.trim().toUpperCase()).filter(Boolean));
    return (this.colorOptionsRes.value() ?? []).filter((o) => {
      const code = String(o.meta?.['lookupCode'] ?? '').trim().toUpperCase();
      return !code || !have.has(code);
    });
  });

  private historyRes = resource<HistoryEntry[], number | null>({
    params: () => (this.hasHistory() ? this.oid() : null),
    loader: async ({ params }) => {
      if (params == null) return [];
      const entries = await this.approvalApi.history(params);
      return [...entries].sort((a, b) => String(b.performedAt ?? '').localeCompare(String(a.performedAt ?? '')));
    },
  });
  protected historyEntries = computed(() => this.historyRes.value() ?? []);
  protected historyLoading = computed(() => this.historyRes.isLoading());
  protected historyError = computed(() => (this.historyRes.error() ? 'Could not load history for this item.' : null));

  protected asInput = (e: Event): string => (e.target as HTMLInputElement).value;

  protected openColorPicker(): void {
    this.chosenColors.set(new Map());
    this.colorQuery.set('');
    this.colorSearch.set('');
    this.colorNotice.set(null);
    this.picking.set(true);
  }

  protected closeColorPicker(): void {
    this.picking.set(false);
  }

  protected onColorSearchInput(value: string): void {
    this.colorQuery.set(value);
    clearTimeout(this.colorSearchTimer);
    this.colorSearchTimer = setTimeout(() => this.colorSearch.set(value), 300);
  }

  protected toggleColorChoice(o: LovOption): void {
    this.chosenColors.update((cur) => {
      const next = new Map(cur);
      if (o.code && next.has(o.code)) next.delete(o.code);
      else if (o.code) next.set(o.code, o);
      return next;
    });
  }

  /**
   * Adds the chosen colors, then reloads both the raw record (which the
   * linked list reads) and the mapped detail (whose Attributes tab shows
   * color1/color2/... from the same data) — the POST's own response isn't
   * trusted over a fresh fetch, same reasoning as the Organizations tab.
   */
  protected async addChosenColors(): Promise<void> {
    const chosen = [...this.chosenColors().values()];
    if (!chosen.length || this.addingColors()) return;
    const colorOids = chosen.map((o) => Number(o.code)).filter((n) => !Number.isNaN(n));
    if (!colorOids.length) return;

    const itemTypeCode = String(this.detail()?.metadata?.['itemTypeCode'] ?? '');
    this.addingColors.set(true);
    this.colorNotice.set(null);
    try {
      await this.apparelItemsApi.addColors({
        itemTypeCode,
        oid: this.oid(),
        colorOids,
        userName: this.perms.username() || undefined,
      });
      this.picking.set(false);
      this.chosenColors.set(new Map());
      this.rawItemRes.reload();
      this.detailRes.reload();
      this.colorNotice.set({ text: `${colorOids.length} color(s) added.`, kind: 'ok' });
    } catch (err) {
      const text = err instanceof ApiError ? err.detail?.detail || err.message : 'Could not add colors.';
      this.colorNotice.set({ text, kind: 'bad' });
    } finally {
      this.addingColors.set(false);
    }
  }

  // ── Organizations: add an organization to an already-existing item ────
  protected orgPicking = signal(false);
  protected orgFilter = signal('');
  protected chosenOrgs = signal<ReadonlySet<number>>(new Set());
  protected addingOrgs = signal(false);
  protected orgNotice = signal<{ text: string; kind: 'ok' | 'bad' } | null>(null);

  // The full catalog for the active source (Oracle/Datatex), fetched once
  // the picker opens — same "fetch the whole small reference list" pattern
  // the item-wizard's own organization-selection step uses, not a
  // search-as-you-type like Colors (orgs are a few dozen rows, not
  // thousands).
  private orgCatalogRes = resource<Organization[], string | null>({
    params: () => (this.orgPicking() ? this.sourceCtx.active() : null),
    loader: async ({ params }) => (params == null ? [] : this.orgsApi.listByErpSource(params)),
  });
  protected orgCatalogLoading = computed(() => this.orgCatalogRes.isLoading());

  protected addableOrgs = computed(() => {
    const have = new Set(this.detail()?.assignedOrganizations.map((o) => o.organizationId) ?? []);
    const q = this.orgFilter().trim().toLowerCase();
    return (this.orgCatalogRes.value() ?? [])
      .filter((o) => !have.has(o.organizationId))
      .filter((o) => !q || `${o.organizationName} ${o.organizationCode}`.toLowerCase().includes(q));
  });

  protected openOrgPicker(): void {
    this.chosenOrgs.set(new Set());
    this.orgFilter.set('');
    this.orgNotice.set(null);
    this.orgPicking.set(true);
  }

  protected closeOrgPicker(): void {
    this.orgPicking.set(false);
  }

  protected toggleOrgChoice(organizationId: number): void {
    this.chosenOrgs.update((cur) => {
      const next = new Set(cur);
      if (next.has(organizationId)) next.delete(organizationId);
      else next.add(organizationId);
      return next;
    });
  }

  /**
   * The endpoint replaces the item's full organization link set, so this
   * sends the union of what's already assigned plus the newly chosen ones
   * — never the new picks alone, which would silently drop everything the
   * item already had.
   */
  protected async addChosenOrgs(): Promise<void> {
    const chosen = [...this.chosenOrgs()];
    if (!chosen.length || this.addingOrgs()) return;
    const existing = this.detail()?.assignedOrganizations.map((o) => o.organizationId) ?? [];
    const all = [...new Set([...existing, ...chosen])];

    this.addingOrgs.set(true);
    this.orgNotice.set(null);
    try {
      const msg = await this.inventory.addOrganizations(this.oid(), all);
      this.orgPicking.set(false);
      this.chosenOrgs.set(new Set());
      // Refetch so the tab lists the new organizations straight away.
      this.detailRes.reload();
      this.orgNotice.set({ text: `${chosen.length} organization(s) added. ${msg}`, kind: 'ok' });
    } catch (err) {
      const text = err instanceof ApiError ? err.detail?.detail || err.message : 'Could not add organizations.';
      this.orgNotice.set({ text, kind: 'bad' });
    } finally {
      this.addingOrgs.set(false);
    }
  }

  // ── Source: request an additional source variant for an existing item ──
  protected readonly sourceOptions: SourceVariant[] = ['Local', 'Import', 'Third Party', 'Free Of Cost'];
  protected chosenSources = signal<ReadonlySet<SourceVariant>>(new Set());
  protected addingSource = signal(false);
  protected sourceNotice = signal<{ text: string; kind: 'ok' | 'bad' } | null>(null);

  /** The variant this item already is, from its isLocalItem/isImportItem/
   *  isThirdPartyItem/isFreeOfCostItem flags — shown pre-marked among the
   *  "Add source" pills (and not toggleable) so the user picks only from
   *  the others. More than one flag true is treated as ambiguous and shown
   *  as none, rather than guessing. */
  protected currentSourceVariant = computed<SourceVariant | null>(() => {
    const d = this.detail();
    if (!d) return null;
    const flags: [boolean, SourceVariant][] = [
      [d.isLocalItem, 'Local'],
      [d.isImportItem, 'Import'],
      [d.isThirdPartyItem, 'Third Party'],
      [d.isFreeOfCostItem, 'Free Of Cost'],
    ];
    const on = flags.filter(([f]) => f);
    return on.length === 1 ? on[0][1] : null;
  });

  protected toggleSource(s: SourceVariant): void {
    if (s === this.currentSourceVariant()) return;
    this.chosenSources.update((cur) => {
      const next = new Set(cur);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  }

  protected async submitSourceVariants(): Promise<void> {
    const sources = [...this.chosenSources()];
    if (!sources.length || this.addingSource()) return;

    this.addingSource.set(true);
    this.sourceNotice.set(null);
    try {
      const res = await this.inventory.addSourceVariants(this.oid(), {
        sources,
        employeeCode: this.perms.username() || 'unknown',
        employeeName: this.perms.fullName() || this.perms.username() || 'Unknown',
      });
      this.chosenSources.set(new Set());
      const summary = res.variants
        .map((v) => `${v.source}${v.oidItem ? ` (item ${v.oidItem})` : ''}${v.message ? ` — ${v.message}` : ''}`)
        .join('; ');
      this.sourceNotice.set({ text: summary || 'Source(s) requested.', kind: 'ok' });
    } catch (err) {
      const text = err instanceof ApiError ? err.detail?.detail || err.message : 'Could not add source(s).';
      this.sourceNotice.set({ text, kind: 'bad' });
    } finally {
      this.addingSource.set(false);
    }
  }

  // ── Sub-assemblies: edit the whole set ───────────────────────────────
  //
  // The rows are edited as a draft and saved together: POST
  // /sub-assemblies receives every row, the ones already there and the
  // new ones, each with its ratio. Saving one new row on its own couldn't
  // work, because the existing rows usually total 100% already and the
  // backend refuses a set over 100%. Now the user can lower an existing
  // ratio, swap a row's item, or add rows, as long as the total stays at
  // or under 100%.
  //
  // Ratios are edited as percentages and sent as fractions (0.01–1.0, the
  // endpoint's own range).
  protected readonly saMaxRows = 20;
  protected saEditing = signal(false);
  protected saDraft = signal<SaDraftRow[]>([]);
  /** Which row the item search is choosing for: a row key, 'new', or null. */
  protected saPickFor = signal<string | 'new' | null>(null);
  protected saQuery = signal('');
  private saSearch = signal('');
  private saSearchTimer?: ReturnType<typeof setTimeout>;
  private saKeySeq = 0;
  protected savingSa = signal(false);
  protected saNotice = signal<{ text: string; kind: 'ok' | 'bad' } | null>(null);
  protected saComment = signal('');

  // ── Sub-assembly change history ──────────────────────────────────────
  protected saHistoryOpen = signal(false);
  // Fetched only once the section is opened, and refetched after a save.
  private saHistoryRes = resource<HistoryEntry[], number | null>({
    params: () => (this.subAssembliesEditable() && this.saHistoryOpen() ? this.oid() : null),
    loader: async ({ params }) => (params == null ? [] : this.inventory.getSubAssemblyHistory(params)),
  });
  protected saHistoryLoading = computed(() => this.saHistoryRes.isLoading());
  protected saHistoryError = computed(() =>
    this.saHistoryRes.error() ? 'Could not load the sub-assembly history.' : null,
  );
  /** Newest first, each change summarised as "item · ratio" before → after.
   *  Snapshots are JSON row snapshots; anything that doesn't parse is shown
   *  as its raw text rather than dropped. */
  protected saHistory = computed(() =>
    [...(this.saHistoryRes.value() ?? [])]
      .sort((a, b) => String(b.performedAt).localeCompare(String(a.performedAt)))
      .map((h) => ({
        oid: h.oid,
        action: humanizeAction(h.actionType),
        performedAt: h.performedAt,
        who: h.employeeName || h.employeeCode || 'Unknown',
        comments: h.comments,
        before: summarizeSaSnapshot(h.beforeSnapshot),
        after: summarizeSaSnapshot(h.afterSnapshot),
      })),
  );

  /** Sub-assemblies are an Oracle concept — Datatex items carry none. */
  /**
   * Organizations tab — and the "Add source" section inside it — is for
   * Oracle items only. Datatex items can't be given further organizations
   * or source variants, so the tab isn't offered on them at all.
   * (mapDatatexDetail puts itemTypeCode in metadata; Oracle items have none.)
   */
  protected orgTabVisible = computed(() => {
    const d = this.detail();
    return !!d && !d.metadata?.['itemTypeCode'];
  });

  protected subAssembliesEditable = computed(() => {
    const d = this.detail();
    return !!d && !d.metadata?.['itemTypeCode'];
  });

  private saOptionsRes = resource<YarnSearchResult[], string>({
    params: () => this.saSearch(),
    loader: async ({ params }) => (params.trim().length < 2 ? [] : this.inventory.searchInventoryItems(params)),
  });
  protected saOptionsLoading = computed(() => this.saOptionsRes.isLoading());

  // A sub-assembly can't be the item itself, and an item already in the
  // draft isn't offered again — except to the row being changed, which
  // may re-pick its own item.
  protected saOptions = computed(() => {
    const target = this.saPickFor();
    const taken = new Set(this.saDraft().filter((r) => r.key !== target).map((r) => r.itemOid));
    return (this.saOptionsRes.value() ?? []).filter((o) => o.oid !== this.oid() && !taken.has(o.oid));
  });

  protected saTotal = computed(() => round2(this.saDraft().reduce((s, r) => s + (r.pct || 0), 0)));

  protected saRowError(r: SaDraftRow): boolean {
    return !(r.pct >= 0.01 && r.pct <= 100);
  }

  /** Everything that blocks saving, named — so a disabled Save says why. */
  protected saProblems = computed<string[]>(() => {
    const rows = this.saDraft();
    const out: string[] = [];
    if (!rows.length && !this.detail()?.subAssemblies.length) out.push('Add at least one sub-assembly.');
    if (rows.some((r) => this.saRowError(r))) out.push('Every ratio must be between 0.01% and 100%.');
    if (this.saTotal() > 100) out.push(`Ratios total ${this.saTotal()}% — the total can't exceed 100%.`);
    const oids = rows.map((r) => r.itemOid);
    if (new Set(oids).size !== oids.length) out.push('The same item is listed more than once.');
    if (oids.includes(this.oid())) out.push("An item can't be its own sub-assembly.");
    return out;
  });

  /** Something changed since the draft was opened — saving an unchanged
   *  set would be a no-op round trip. */
  private saDirty = computed(() => {
    const saved = this.detail()?.subAssemblies ?? [];
    const draft = this.saDraft();
    if (saved.length !== draft.length) return true;
    return draft.some((r) => {
      const s = saved.find((x) => x.oid === r.oid);
      return !s || s.subInventoryItemOid !== r.itemOid || round2(s.ratio * 100) !== round2(r.pct);
    });
  });

  protected saCanSave = computed(() => this.saDraft().length > 0 && !this.saProblems().length && this.saDirty());

  protected startSaEdit(): void {
    const rows = (this.detail()?.subAssemblies ?? []).map((sa) => ({
      key: `sa${++this.saKeySeq}`,
      oid: sa.oid,
      itemOid: sa.subInventoryItemOid,
      itemCode: sa.subInventoryItemCode,
      description: sa.subInventoryItemDescription,
      pct: round2(sa.ratio * 100),
    }));
    this.saDraft.set(rows);
    this.saNotice.set(null);
    this.saComment.set('');
    this.saEditing.set(true);
    // Nothing linked yet: go straight to choosing the first one.
    if (!rows.length) this.pickSaItem('new');
  }

  protected cancelSaEdit(): void {
    this.saEditing.set(false);
    this.saPickFor.set(null);
    this.saDraft.set([]);
  }

  protected pickSaItem(target: string | 'new'): void {
    this.saQuery.set('');
    this.saSearch.set('');
    this.saPickFor.set(target);
  }

  protected onSaSearchInput(value: string): void {
    this.saQuery.set(value);
    clearTimeout(this.saSearchTimer);
    this.saSearchTimer = setTimeout(() => this.saSearch.set(value), 300);
  }

  /** Swaps the targeted row's item (ratio kept), or appends a new row that
   *  starts on whatever share of 100% is still unclaimed. */
  protected choseSaItem(o: YarnSearchResult): void {
    const target = this.saPickFor();
    if (!target) return;
    if (target === 'new') {
      const remaining = round2(Math.max(0, 100 - this.saTotal()));
      this.saDraft.update((rows) => [
        ...rows,
        { key: `sa${++this.saKeySeq}`, itemOid: o.oid, itemCode: o.itemCode, description: o.description, pct: remaining },
      ]);
    } else {
      this.saDraft.update((rows) =>
        rows.map((r) => (r.key === target ? { ...r, itemOid: o.oid, itemCode: o.itemCode, description: o.description } : r)),
      );
    }
    this.saPickFor.set(null);
  }

  protected setSaPct(key: string, value: string): void {
    const n = Number.parseFloat(value);
    const pct = Number.isFinite(n) ? round2(n) : 0;
    this.saDraft.update((rows) => rows.map((r) => (r.key === key ? { ...r, pct } : r)));
  }

  /** Only rows added in this edit can be dropped — see the class note on
   *  saving. */
  protected removeSaRow(key: string): void {
    this.saDraft.update((rows) => rows.filter((r) => r.key !== key || r.oid != null));
    if (this.saPickFor() === key) this.saPickFor.set(null);
  }

  protected async saveSubAssemblies(): Promise<void> {
    if (!this.saCanSave() || this.savingSa()) return;
    const parent = this.oid();
    // Every row goes, changed or not: existing rows carry their own oid so
    // the backend updates that exact row (even when its item was swapped),
    // and new rows go without one.
    const rows = this.saDraft().map((r) => ({
      ...(r.oid != null ? { oid: r.oid } : {}),
      oidInventoryItem: parent,
      oidSubInventoryItem: r.itemOid,
      ratio: Math.round(r.pct * 100) / 10000, // percent -> fraction, 4dp
    }));

    this.savingSa.set(true);
    this.saNotice.set(null);
    try {
      await this.inventory.saveSubAssemblies(rows, {
        employeeCode: this.perms.username() || undefined,
        employeeName: this.perms.fullName() || this.perms.username() || undefined,
        comments: this.saComment().trim() || undefined,
      });
      this.saEditing.set(false);
      this.saPickFor.set(null);
      this.saComment.set('');
      this.detailRes.reload();
      this.saHistoryRes.reload();
      this.saNotice.set({ text: `Sub-assemblies saved (${rows.length}).`, kind: 'ok' });
    } catch (err) {
      // The draft is kept so the user can correct it and try again.
      const text = err instanceof ApiError ? err.detail?.detail || err.message : 'Could not save the sub-assemblies.';
      this.saNotice.set({ text, kind: 'bad' });
    } finally {
      this.savingSa.set(false);
    }
  }

  /** DRAFT/REJECTED only — an approved item has no edit flow yet, and
   *  there's no update endpoint either way (see item-wizard.ts's
   *  startEdit() doc comment for what "Edit" currently does). */
  protected canEdit(d: ItemDetail): boolean {
    // itemStage naming isn't fully confirmed across every possible value
    // (seen in the wild as plain "REJECT", not "REJECTED") — match loosely,
    // same convention requested-items.ts already uses for this reason.
    const stage = (d.itemStage || '').toUpperCase();
    if (!stage.includes('DRAFT') && !stage.includes('REJECT')) return false;
    return this.access.canCreateItem();
  }

  protected openEdit(): void {
    this.router.navigate(['/inventory/new'], { queryParams: { editOid: this.oid() } });
  }

  protected stageClass(stage: string): string {
    // Loose match for the same reason as canEdit() — the backend's exact
    // stage spelling ("REJECT" vs "REJECTED") isn't consistent.
    const s = (stage || '').toUpperCase();
    if (s === 'APPROVED' || s === 'ACTIVE') return 'ok';
    if (s.includes('REJECT')) return 'bad';
    if (s.includes('DRAFT')) return 'muted';
    if (s.startsWith('PENDING')) return 'warn';
    return 'muted';
  }

  protected contentRows = computed(() => {
    const list = this.detail()?.contentComponents ?? [];
    return [...list].sort((a, b) => (a.componentSequence ?? 0) - (b.componentSequence ?? 0));
  });

  protected contentTotal = computed(() =>
    this.contentRows().reduce((sum, c) => sum + (c.ratio ?? 0), 0),
  );

  /** One-line form of the breakdown, for Overview — "70% COTTON · 30%
   *  ELASTANE". Null when the item has no structured content. */
  protected contentSummary = computed<string | null>(() => {
    const rows = this.contentRows();
    if (!rows.length) return null;
    return rows.map((c) => `${c.ratio}% ${c.fiberOriginal ?? ''}`.trim()).join(' · ');
  });

  /**
   * Overview, in sections rather than one long flat list: what the item is,
   * how it is classified, how it is traded, and how it is planned. Empty
   * sections drop out entirely.
   */
  protected overviewGroups = computed<KVGroup[]>(() => {
    const d = this.detail();
    if (!d) return [];
    return this.groups([
      ['Identity', [
        ['UOM', d.uom],
        ['Item type', d.itemType],
        ['Recipe series', d.recipeSeries],
      ]],
      ['Classification', [
        ['Yarn group', d.yarnGroup],
        // Several filters can tag one item, so show the whole set when there
        // is more than one rather than only the primary value.
        ['Yarn sub-group', d.yarnSubGroups.length > 1 ? d.yarnSubGroups.join(', ') : d.yarnSubGroup],
      ]],
      ['Trade', [
        // Standardised 8-digit display (5205.2300) — same formatter the wizard
        // uses, so a code reads identically wherever it appears.
        ['HS code', formatHsCode(d.hsCode)],
        ['HS description', d.hsCodeDesc],
      ]],
      ['Flags', [
        ['Traceable', bool(d.isTraceable)],
        ['Special item', bool(d.isSpecialItem)],
        ['Imported', bool(d.isImported)],
        ['Stock item', bool(d.isStockItem)],
      ]],
      ['Planning', [
        ['Lead time (days)', d.leadTime],
        ['MOQ', d.moq],
        ['EOQ', d.eoq],
        ['Reorder level', d.reorderLevel],
        ['Safety stock (days)', d.safetyStockDays],
        ['Min days', d.minDays],
        ['Max days', d.maxDays],
      ]],
    ]);
  });

  /**
   * The metadata map, grouped instead of dumped in insertion order. Its
   * keys come in matched pairs — a display value and its `…Code` companion
   * (count/countCode, process/processCode) — so each pair folds into a
   * single row reading "10/1 (110)" rather than two rows far apart.
   * Anything unrecognised still shows, under Other.
   */
  protected attributeGroups = computed<KVGroup[]>(() => {
    const meta = this.detail()?.metadata;
    if (!meta) return [];

    const seen = new Set<string>();
    const val = (k: string): string => {
      const v = meta[k];
      return v == null || v === '' ? '' : String(v);
    };
    // Pairs a display key with its OID companion, marking both consumed.
    const pair = (key: string, codeKey = `${key}Code`): string => {
      seen.add(key);
      seen.add(codeKey);
      const v = val(key);
      const code = val(codeKey);
      if (!v) return code;
      return code ? `${v} (${code})` : v;
    };
    const plain = (key: string): string => {
      seen.add(key);
      return val(key);
    };

    const groups = this.groups([
      ['Yarn', [
        ['Count', pair('count')],
        ['Count type', pair('countType')],
        ['Process', pair('process')],
        ['Finish', pair('finish')],
        ['Group', pair('group')],
        ['Nature', pair('nature', 'natureTypeCode')],
      ]],
      ['Colour', [
        ['Color', pair('color')],
        ['Shade', pair('shade')],
      ]],
      ['Content', [
        ['Content', pair('content', 'contentCode')],
        ['Ratio', pair('ratio', 'ratioCode')],
        ['Fibers', plain('fibers')],
        ['Content master', plain('contentMasterOid')],
      ]],
      ['Commercial', [
        ['Yarn source', plain('yarnSource')],
        ['Buyer', plain('buyerId')],
        ['Claim', pair('claim', 'claimTypeCode')],
        ['Form type', plain('formType')],
      ]],
    ]);

    // Whatever the backend adds later still surfaces, rather than being
    // silently dropped by this curated list.
    const rest = Object.entries(meta)
      .filter(([k, v]) => !seen.has(k) && v != null && v !== '')
      // Already shown verbatim in the header or under Trade.
      .filter(([k]) => !['hsCode', 'hsCodeDesc', 'isTraceable', 'isSpecialItem'].includes(k))
      .map(([k, v]) => toKv(humanize(k), String(v)));

    return rest.length ? [...groups, { title: 'Other', rows: rest }] : groups;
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

  /** Builds titled sections, dropping any that end up with no rows. */
  private groups(sections: [string, [string, unknown][]][]): KVGroup[] {
    return sections
      .map(([title, pairs]) => ({ title, rows: this.rows(pairs) }))
      .filter((g) => g.rows.length > 0);
  }

  private rows(pairs: [string, unknown][]): KV[] {
    return pairs
      .filter(([, v]) => v != null && v !== '')
      .map(([label, v]) => toKv(label, String(v)));
  }
}

function toKv(label: string, value: string): KV {
  return { label, value, wide: value.length > WIDE_VALUE_CHARS };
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

/** One row of the sub-assembly draft. `oid` is set for rows already saved
 *  on the item; rows added in this edit have none. */
interface SaDraftRow {
  key: string;
  oid?: number;
  itemOid: number;
  itemCode: string;
  description: string;
  pct: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function humanizeAction(a: string | null | undefined): string {
  const t = String(a ?? '').replace(/_/g, ' ').trim().toLowerCase();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Change';
}

/**
 * One sub-assembly snapshot as "ITEMCODE · 25%". The snapshot is a JSON
 * row (or a list of rows); field names are read defensively since the
 * history DTO only types it as a string. Ratio arrives as a fraction.
 */
function summarizeSaSnapshot(raw: string | null | undefined): string {
  if (!raw || !raw.trim()) return '';
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return raw.length > 160 ? `${raw.slice(0, 160)}…` : raw;
  }
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  return rows
    .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
    .map((r) => {
      const item =
        r['subInventoryItemCode'] ?? r['itemCode'] ?? r['subInventoryItemDescription'] ??
        r['oidSubInventoryItem'] ?? r['subInventoryItemOid'] ?? '?';
      const ratio = Number(r['ratio']);
      const pct = Number.isFinite(ratio) ? `${Math.round((ratio <= 1 ? ratio * 100 : ratio) * 100) / 100}%` : '';
      return pct ? `${item} · ${pct}` : String(item);
    })
    .join(', ');
}
