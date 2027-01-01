import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, effect, inject, resource, signal } from '@angular/core';
import { CmsLov, CmsLovEntry, CmsItemBuyerOption, CmsSupplierOption, CmsOrganization, CmsSyncStatus } from './cms-lov';
import { CmsItemCreate, CmsSource, CmsDocument, CmsPreviewSelections, CMS_DOC_ACCEPT, CMS_DOC_EXTENSIONS, cmsDocTypeLabel } from './cms-item-create';
import { CmsDocPreviewDialog } from './cms-doc-preview-dialog';
import { CmsSearchSelect, CmsSelectOption } from './cms-search-select';
import { CmsSupplierStore } from './cms-supplier-store';

type StepId = 'organizations' | 'details' | 'documents' | 'supporting' | 'review';

// Bounds on a hand-typed year. Wide enough never to reject a real MSDS
// date, narrow enough to catch a two-digit year padded out by accident.
const MIN_YEAR = 1900;
const MAX_YEAR = 2999;

const STEPS: { id: StepId; title: string }[] = [
  { id: 'organizations', title: 'Organizations' },
  { id: 'details', title: 'Details' },
  { id: 'documents', title: 'Documents' },
  { id: 'supporting', title: 'Supportive Documents' },
  { id: 'review', title: 'Review' },
];

// TEMP: same reason — chemical-group's live endpoint isn't returning data.
// CHEMICAL's oid=1 is confirmed from a real inventory item sample
// ("group": "CHEMICAL", "oidGroup": "1"). DYE STUFF's oid is NOT confirmed
// from any sample seen so far — flagged, verify before relying on it.
const CMS_STATIC_GROUPS: CmsLovEntry[] = [
  { oid: 1, name: 'CHEMICAL', active: true, externalMappings: [], currentStatus: null, requestedBy: null, requestorName: null, canInterfaceToOracle: null, canInterfaceToDatatex: null },
  { oid: 2, name: 'DYE STUFF', active: true, externalMappings: [], currentStatus: null, requestedBy: null, requestorName: null, canInterfaceToOracle: null, canInterfaceToDatatex: null }, // oid UNCONFIRMED
];

@Component({
  selector: 'app-cms-item-wizard',
  imports: [CmsDocPreviewDialog, CmsSearchSelect],
  template: `
    <div class="wz">
      <header class="wz__head">
        <span class="wz__title">New item</span>
        <span class="wz__chip wz__chip--accent">Dyes &amp; Chemicals</span>
      </header>

      @if (submitSuccess()) {
        <div class="wz__banner wz__banner--success">
          <span>&#10003; {{ submitSuccess() }}</span>
          <button type="button" class="wz__bannerClose" (click)="submitSuccess.set(null)" aria-label="Dismiss">&#10005;</button>
        </div>
      }

      <ol class="wz__rail">
        @for (s of steps; track s.id; let i = $index) {
          <li class="wz__step" [class.is-active]="stepIndex() === i" [class.is-done]="i < stepIndex()" [class.is-reachable]="i <= stepIndex()" (click)="goTo(i)">
            <span class="wz__dot">@if (i < stepIndex()) { &#10003; } @else { {{ i + 1 }} }</span>
            <span class="wz__steplabel">{{ s.title }}</span>
          </li>
        }
      </ol>

      <div class="wz__body">
        <section class="wz__main">
          <div class="wz__panel">
            @switch (currentStep().id) {
              @case ('organizations') {
                <h2 class="wz__h">Organizations</h2>
                @if (orgOptions.isLoading()) {
                  <p class="wz__note">Loading organizations…</p>
                } @else if (orgOptions.error()) {
                  <div class="wz__banner wz__banner--error">Failed to load organizations: {{ orgOptions.error() }}</div>
                } @else {
                  <div class="wz__fields">
                    @for (o of orgOptions.value() ?? []; track o.oid) {
                      <label class="df__toggle wz__field wz__field--half">
                        <input type="checkbox" [checked]="selectedOrgIds().has(o.oid)" (change)="toggleOrg(o.oid)" />
                        {{ o.name }}
                      </label>
                    }
                  </div>
                }
              }

              @case ('details') {
                <h2 class="wz__h">Details</h2>
                <div class="wz__fields">
                  <div class="wz__field">
                    <label class="df__label">Group <span class="df__req">*</span></label>
                    <div class="df__pills">
                      @for (o of groupOptions; track o.oid) {
                        <button type="button" class="df__pill" [class.df__pill--on]="oidGroup() === str(o.oid)" (click)="setGroup(o)">{{ o.name }}</button>
                      }
                    </div>
                  </div>

                  <div class="wz__field wz__field--half">
                    <label class="df__label">Select Item Name <span class="df__req">*</span></label>
                    <app-cms-search-select
                      [options]="itemNameSelect()"
                      [value]="oidItemName()"
                      [emptyText]="itemNameOptions.isLoading() ? 'Loading…' : 'No item names available'"
                      (picked)="setItemName(pick(itemNameChoices(), $event ?? ''))"
                    />
                    @if (!itemNameChoices().length && (itemNameOptions.value()?.length ?? 0) > 0) {
                      <p class="wz__note wz__note--warn">
                        None of the item names are synced to Oracle or Datatex yet, so none can be used here.
                      </p>
                    }
                  </div>

                  <div class="wz__field wz__field--half">
                    <label class="df__label">Select Functional Use <span class="df__req">*</span></label>
                    <app-cms-search-select
                      [options]="itemTypeSelect()"
                      [value]="oidItemType()"
                      [emptyText]="itemTypeOptions.isLoading() ? 'Loading…' : 'No functional uses available'"
                      (picked)="setItemType(pick(itemTypeChoices(), $event ?? ''))"
                    />
                    @if (!itemTypeChoices().length && (itemTypeOptions.value()?.length ?? 0) > 0) {
                      <p class="wz__note wz__note--warn">
                        None of the functional uses are synced to Oracle or Datatex yet, so none can be used here.
                      </p>
                    }
                  </div>

                  <div class="wz__field wz__field--half">
                    <label class="df__label">Select Manufacturer <span class="df__req">*</span></label>
                    <app-cms-search-select
                      [options]="makeSelect()"
                      [value]="oidMake()"
                      [emptyText]="brandOptions.isLoading() ? 'Loading…' : 'No manufacturers available'"
                      (picked)="setMake(pick(makeChoices(), $event ?? ''))"
                    />
                    @if (!makeChoices().length && (brandOptions.value()?.length ?? 0) > 0) {
                      <p class="wz__note wz__note--warn">
                        None of the manufacturers are synced to Oracle or Datatex yet, so none can be used here.
                      </p>
                    }
                  </div>

                  <div class="wz__field wz__field--half">
                    <label class="df__label">Area of Use <span class="df__req">*</span></label>
                    <app-cms-search-select
                      [options]="areaSelect()"
                      [value]="oidArea()"
                      [emptyText]="areaOptions.isLoading() ? 'Loading…' : 'No areas of use available'"
                      (picked)="setArea(pick(areaChoices(), $event ?? ''))"
                    />
                    @if (!areaChoices().length && (areaOptions.value()?.length ?? 0) > 0) {
                      <p class="wz__note wz__note--warn">
                        None of the areas of use are synced to Oracle or Datatex yet, so none can be used here.
                      </p>
                    }
                  </div>

                  <!-- Source and UOM pair on one line (both are short pill
                       choices); Item Buyer then Supplier on the next. -->
                  <div class="wz__field wz__field--half">
                    <label class="df__label">Source <span class="df__req">*</span></label>
                    <div class="df__pills">
                      <button type="button" class="df__pill" [class.df__pill--on]="source() === 'LC'" (click)="source.set('LC')">LC</button>
                      <button type="button" class="df__pill" [class.df__pill--on]="source() === 'IM'" (click)="source.set('IM')">IM</button>
                    </div>
                  </div>

                  <div class="wz__field wz__field--half">
                    <label class="df__label">UOM <span class="df__req">*</span></label>
                    <div class="df__pills">
                      <button type="button" class="df__pill" [class.df__pill--on]="uom() === 'KG'" (click)="uom.set('KG')">KG</button>
                      <button type="button" class="df__pill" [class.df__pill--on]="uom() === 'LTR'" (click)="uom.set('LTR')">LTR</button>
                    </div>
                  </div>

                  <div class="wz__field wz__field--half">
                    <label class="df__label">Item Buyer <span class="df__req">*</span></label>
                    <app-cms-search-select
                      [options]="buyerSelect()"
                      [value]="buyerOid() == null ? '' : str(buyerOid())"
                      [emptyText]="buyers.isLoading() ? 'Loading…' : 'No item buyers available'"
                      (picked)="setBuyer(pickBuyer($event ?? ''))"
                    />
                  </div>

                  <div class="wz__field wz__field--half">
                    <label class="df__label">Supplier</label>
                    <app-cms-search-select
                      [options]="supplierSelect()"
                      [value]="supplierOid() == null ? '' : str(supplierOid())"
                      [emptyText]="supplierStore.loading() ? 'Loading…' : 'No suppliers available'"
                      [noMatchText]="supplierStore.loading() ? 'No match yet, still loading' : 'No matches'"
                      [status]="supplierStatus()"
                      [retryable]="supplierStore.failed()"
                      (retry)="supplierStore.load()"
                      (picked)="setSupplier(pickSupplier($event ?? ''))"
                    />
                  </div>

                  <div class="wz__field">
                    <label class="df__label">Comment</label>
                    <textarea class="df__control" style="height:auto;padding:10px 14px" rows="3" [value]="comment()" (input)="comment.set(asTextarea($event).value)"></textarea>
                  </div>

                  <div class="wz__field">
                    <label class="df__label">
                      HS Code &amp; Description <span class="df__req">*</span>
                      <button type="button" class="wz__hsToggle" (click)="toggleHsMode()">
                        {{ hsCodeMode() === 'pick' ? "Can't find it? Add manually" : 'Pick from the list instead' }}
                      </button>
                    </label>

                    @if (hsCodeMode() === 'pick') {
                      <div class="wz__fields">
                        <div class="wz__field wz__field--half">
                          <app-cms-search-select
                            placeholder="HS Code…"
                            [options]="hsCodeSelect()"
                            [value]="hsCode()"
                            [emptyText]="hsCodesRes.isLoading() ? 'Loading…' : 'No HS codes available'"
                            (picked)="setHsCode($event ?? '')"
                          />
                        </div>
                        <div class="wz__field wz__field--half">
                          <!-- A code with several descriptions starts on the
                               placeholder: the user picks one, rather than
                               having the first quietly chosen for them. -->
                          <select class="df__control" [disabled]="hsDescChoices().length < 2" (change)="hsCodeDescription.set(asSelect($event).value)">
                            @if (!hsCode()) {
                              <option value="">Select HS Code first…</option>
                            } @else if (hsDescChoices().length > 1) {
                              <option value="" [selected]="!hsCodeDescription()">Select description…</option>
                            }
                            @for (d of hsDescChoices(); track d) {
                              <option [value]="d" [selected]="hsCodeDescription() === d">{{ d }}</option>
                            }
                          </select>
                        </div>
                      </div>
                    } @else {
                      <div class="wz__fields">
                        <div class="wz__field wz__field--half">
                          <input class="df__control" type="text" placeholder="HS Code" [value]="hsCode()" (input)="hsCode.set(asInput($event).value)" />
                        </div>
                        <div class="wz__field wz__field--half">
                          <input class="df__control" type="text" placeholder="Description" [value]="hsCodeDescription()" (input)="hsCodeDescription.set(asInput($event).value)" />
                        </div>
                      </div>
                    }
                  </div>
                </div>
              }

              @case ('documents') {
                <h2 class="wz__h">Documents</h2>
                <div class="wz__fields">
                  <div class="wz__field">
                    <label class="df__label">MSDS <span class="df__req">*</span></label>
                    <input #msdsInput type="file" [attr.accept]="ACCEPT" multiple hidden (change)="setMsdsFiles(asFileInput($event).files); msdsInput.value = ''" />
                    <button type="button" class="wz__attachBtn" (click)="msdsInput.click()">
                      <span class="wz__attachIcon">&#128206;</span>
                      Choose file(s)
                    </button>

                    @if (msdsFiles().length) {
                      <ul class="wz__fileList">
                        @for (f of msdsFiles(); track f.name + f.size; let i = $index) {
                          <li class="wz__fileItem">
                            <span class="wz__fileIcon">{{ extOf(f.name) }}</span>
                            <span class="wz__fileName" [title]="f.name">{{ f.name }}</span>
                            <span class="wz__fileSize">{{ formatSize(f.size) }}</span>
                            <button type="button" class="wz__fileRemove" (click)="previewFile.set(f)" aria-label="Preview file" title="Preview">&#128065;</button>
                            <button type="button" class="wz__fileRemove" (click)="removeMsdsFile(i)" aria-label="Remove file">&#10005;</button>
                          </li>
                        }
                      </ul>
                    } @else {
                      <p class="wz__note">No files selected yet.</p>
                    }
                  </div>
                  <div class="wz__field wz__field--half">
                    <label class="df__label">Issue Date <span class="df__req">*</span></label>
                    <input
                      type="text"
                      class="df__control"
                      inputmode="numeric"
                      autocomplete="off"
                      maxlength="10"
                      placeholder="dd/mm/yyyy"
                      [value]="issueDateText()"
                      (input)="onIssueDateInput(asInput($event))"
                    />
                    @if (dateError(issueDateText(), msdsIssueDate())) {
                      <p class="wz__dateError">{{ dateError(issueDateText(), msdsIssueDate()) }}</p>
                    }
                  </div>
                  <div class="wz__field wz__field--half">
                    <label class="df__label">Expiry Date <span class="df__req">*</span></label>
                    <input
                      type="text"
                      class="df__control"
                      inputmode="numeric"
                      autocomplete="off"
                      maxlength="10"
                      placeholder="dd/mm/yyyy"
                      [value]="expiryDateText()"
                      (input)="onExpiryDateInput(asInput($event))"
                    />
                    @if (dateError(expiryDateText(), msdsExpiryDate())) {
                      <p class="wz__dateError">{{ dateError(expiryDateText(), msdsExpiryDate()) }}</p>
                    } @else {
                      <p class="wz__note">Set to three years after the issue date. Change it if the document says otherwise.</p>
                    }
                  </div>
                  <div class="wz__field">
                    <label class="df__label">TDS <span class="df__req">*</span></label>
                    <input #tdsInput type="file" [attr.accept]="ACCEPT" multiple hidden (change)="setTdsFiles(asFileInput($event).files); tdsInput.value = ''" />
                    <button type="button" class="wz__attachBtn" (click)="tdsInput.click()">
                      <span class="wz__attachIcon">&#128206;</span>
                      Choose file(s)
                    </button>

                    @if (tdsFiles().length) {
                      <ul class="wz__fileList">
                        @for (f of tdsFiles(); track f.name + f.size; let i = $index) {
                          <li class="wz__fileItem">
                            <span class="wz__fileIcon">{{ extOf(f.name) }}</span>
                            <span class="wz__fileName" [title]="f.name">{{ f.name }}</span>
                            <span class="wz__fileSize">{{ formatSize(f.size) }}</span>
                            <button type="button" class="wz__fileRemove" (click)="previewFile.set(f)" aria-label="Preview file" title="Preview">&#128065;</button>
                            <button type="button" class="wz__fileRemove" (click)="removeTdsFile(i)" aria-label="Remove file">&#10005;</button>
                          </li>
                        }
                      </ul>
                    } @else {
                      <p class="wz__note">No files selected yet.</p>
                    }
                  </div>

                  @if (fileError()) { <p class="wz__fileError">{{ fileError() }}</p> }
                </div>
              }

              @case ('supporting') {
                <h2 class="wz__h">Supportive Documents</h2>
                <p class="wz__sub">Optional.</p>
                <div class="wz__fields">
                  <div class="wz__field wz__field--half">
                    <label class="df__label">Document category</label>
                    <select class="df__control" (change)="supportingCategory.set(asSelect($event).value)">
                      @for (c of supportingCategories(); track c) {
                        <option [value]="c" [selected]="supportingCategory() === c">{{ docTypeLabel(c) }}</option>
                      }
                    </select>
                    <p class="wz__note">Applied to the files you choose next. Each file keeps its own category.</p>
                  </div>
                  <div class="wz__field">
                    <input #supportingInput type="file" [attr.accept]="ACCEPT" multiple hidden (change)="setSupportingFiles(asFileInput($event).files); supportingInput.value = ''" />
                    <button type="button" class="wz__attachBtn" (click)="supportingInput.click()">
                      <span class="wz__attachIcon">&#128206;</span>
                      Choose file(s)
                    </button>

                    @if (supportingFiles().length) {
                      <ul class="wz__fileList">
                        @for (s of supportingFiles(); track s.file.name + s.file.size; let i = $index) {
                          <li class="wz__fileItem">
                            <span class="wz__fileIcon">{{ extOf(s.file.name) }}</span>
                            <span class="wz__fileName" [title]="s.file.name">{{ s.file.name }}</span>
                            <select
                              class="wz__fileTypeSelect"
                              aria-label="Document category"
                              title="Change this file's category"
                              (change)="setSupportingType(i, asSelect($event).value)"
                            >
                              @for (c of supportingCategories(); track c) {
                                <option [value]="c" [selected]="s.type === c">{{ docTypeLabel(c) }}</option>
                              }
                            </select>
                            <span class="wz__fileSize">{{ formatSize(s.file.size) }}</span>
                            <button type="button" class="wz__fileRemove" (click)="previewFile.set(s.file)" aria-label="Preview file" title="Preview">&#128065;</button>
                            <button type="button" class="wz__fileRemove" (click)="removeSupportingFile(i)" aria-label="Remove file">&#10005;</button>
                          </li>
                        }
                      </ul>
                    } @else {
                      <p class="wz__note">No files selected.</p>
                    }
                    @if (fileError()) { <p class="wz__fileError">{{ fileError() }}</p> }
                  </div>
                </div>
              }

              @case ('review') {
                <h2 class="wz__h">Review</h2>
                <dl class="wz__summary">
                  <div class="wz__srow"><dt>Item Code</dt><dd>{{ previewCode() }}</dd></div>
                  <div class="wz__srow"><dt>Group</dt><dd>{{ groupLabel() }}</dd></div>
                  <div class="wz__srow"><dt>Item Name</dt><dd>{{ itemNameLabel() }}</dd></div>
                  <div class="wz__srow"><dt>Functional Use</dt><dd>{{ itemTypeLabel() }}</dd></div>
                  <div class="wz__srow"><dt>Manufacturer</dt><dd>{{ makeLabel() }}</dd></div>
                  <div class="wz__srow"><dt>Area of Use</dt><dd>{{ areaLabel() }}</dd></div>
                  <div class="wz__srow"><dt>Source</dt><dd>{{ source() }}</dd></div>
                  <div class="wz__srow"><dt>Supplier</dt><dd>{{ supplierName() }}</dd></div>
                  <div class="wz__srow"><dt>UOM</dt><dd>{{ uom() }}</dd></div>
                  <div class="wz__srow"><dt>Item Buyer</dt><dd>{{ buyerName() }}</dd></div>
                  <div class="wz__srow"><dt>HS Code</dt><dd>{{ hsCode() || '—' }}</dd></div>
                  <div class="wz__srow"><dt>HS Code Description</dt><dd>{{ hsCodeDescription() || '—' }}</dd></div>
                  @if (comment()) {
                    <div class="wz__srow"><dt>Comment</dt><dd>{{ comment() }}</dd></div>
                  }
                  <div class="wz__srow"><dt>Organizations</dt><dd>{{ selectedOrgNames() }}</dd></div>
                  <div class="wz__srow"><dt>MSDS documents</dt><dd>{{ msdsFiles().length }} file(s)</dd></div>
                  <div class="wz__srow"><dt>TDS documents</dt><dd>{{ tdsFiles().length }} file(s)</dd></div>
                  <div class="wz__srow"><dt>MSDS validity</dt><dd>{{ issueDateText() || '—' }} → {{ expiryDateText() || '—' }}</dd></div>
                  @if (supportingFiles().length) {
                    <div class="wz__srow">
                      <dt>Supportive documents</dt>
                      <dd>
                        @for (s of supportingFiles(); track s.file.name + s.file.size) {
                          <div>{{ s.file.name }} · {{ docTypeLabel(s.type) }}</div>
                        }
                      </dd>
                    </div>
                  }
                </dl>
                @if (submitError()) {
                  <div class="wz__banner wz__banner--error">{{ submitError() }}</div>
                }
                <button type="button" class="wz__btn wz__btn--primary" [disabled]="!canSubmit() || submitting()" (click)="submit()">
                  {{ submitting() ? 'Creating…' : 'Save' }}
                </button>
              }
            }
          </div>
        </section>

        <aside class="wz__preview">
          <span class="wz__plabel"><span class="wz__livedot" aria-hidden="true"></span>Live description</span>
          <div class="wz__desc">{{ previewDescription() || (previewError() ? 'Not available yet' : '—') }}</div>
          <div class="wz__code">
            <span class="wz__plabel">Item code</span>
            <span class="wz__codeval">{{ previewCode() || (previewError() ? 'Not available yet' : 'pending selections') }}</span>
          </div>

          @if (previewLoading()) {
            <p class="wz__note">Updating…</p>
          }

          @if (previewError()) {
            <div class="wz__previewError">
              <span class="wz__previewErrorLabel">Fix this to continue</span>
              <span class="wz__previewErrorText">{{ previewError() }}</span>
            </div>
          }
        </aside>
      </div>

      <footer class="wz__foot">
        <button type="button" class="wz__btn" (click)="back()">{{ stepIndex() === 0 ? 'Cancel' : 'Back' }}</button>
        <span class="wz__spacer"></span>
        @if (missing().length) {
          <span class="wz__missing">
            <span class="wz__missingLabel">Still needed</span>
            {{ missing().join(', ') }}
          </span>
        }
        @if (currentStep().id !== 'review') {
          <button type="button" class="wz__btn wz__btn--primary" [disabled]="!canContinue()" (click)="next()">Continue</button>
        }
      </footer>
    </div>

    @if (previewFile(); as f) {
      <app-cms-doc-preview-dialog [fileName]="f.name" [blob]="f" (close)="previewFile.set(null)" />
    }
  `,
  styleUrl: './cms-item-wizard.scss',
})
export class CmsItemWizard {
  private readonly cms = inject(CmsLov);
  private readonly create = inject(CmsItemCreate);

  protected steps = STEPS;
  protected stepIndex = signal(0);
  protected currentStep = computed(() => this.steps[this.stepIndex()]);

  // Details step state
  protected oidGroup = signal('');
  protected groupLabel = signal('');
  protected oidItemName = signal('');
  protected itemNameLabel = signal('');
  protected itemNameEntry = signal<CmsLovEntry | null>(null);
  protected oidItemType = signal('');
  protected itemTypeLabel = signal('');
  protected itemTypeEntry = signal<CmsLovEntry | null>(null);
  protected oidMake = signal('');
  protected makeLabel = signal('');
  protected makeEntry = signal<CmsLovEntry | null>(null);
  protected oidArea = signal('');
  protected areaLabel = signal('');
  protected areaEntry = signal<CmsLovEntry | null>(null);
  protected source = signal<CmsSource | ''>('');
  protected supplierOid = signal<number | null>(null);
  protected uom = signal<'KG' | 'LTR' | ''>('');
  protected buyerOid = signal<number | null>(null);
  protected comment = signal('');

  // HS Code / Description: either picked from the server's flat list
  // (grouped by code — a code can carry more than one description) or
  // typed as a brand-new pair when nothing on the list fits.
  protected hsCodeMode = signal<'pick' | 'manual'>('pick');
  protected hsCode = signal('');
  protected hsCodeDescription = signal('');
  protected hsCodesRes = resource({ loader: async () => this.create.fetchHsCodes() });
  private hsCodeMap = computed(() => {
    const map = new Map<string, string[]>();
    for (const row of this.hsCodesRes.value() ?? []) {
      const list = map.get(row.hsCode) ?? [];
      if (!list.includes(row.hsDesc)) list.push(row.hsDesc);
      map.set(row.hsCode, list);
    }
    return map;
  });
  protected hsCodeChoices = computed(() => [...this.hsCodeMap().keys()]);
  protected hsCodeSelect = computed<CmsSelectOption[]>(() => this.hsCodeChoices().map((c) => ({ value: c, label: c })));
  protected hsDescChoices = computed(() => this.hsCodeMap().get(this.hsCode()) ?? []);

  // Documents step state
  // ACCEPT drives the native picker; ALLOWED_EXT is the actual guard, since
  // a file picker's accept list is a hint a user can defeat with "All files".
  protected readonly ACCEPT = CMS_DOC_ACCEPT;
  private readonly ALLOWED_EXT = CMS_DOC_EXTENSIONS;
  protected fileError = signal<string | null>(null);
  protected previewFile = signal<File | null>(null);

  // Supportive documents carry a category, fetched from the server's own
  // enum. MSDS/TDS are excluded — those already have their own dedicated
  // wizard step and are not "supportive" documents in this step's sense.
  private documentTypesRes = resource({ loader: async () => this.create.documentTypes() });
  protected supportingCategories = computed(() =>
    (this.documentTypesRes.value() ?? ['SUPPORTING']).filter((t) => t !== 'MSDS' && t !== 'TDS'),
  );
  protected supportingCategory = signal<string>('SUPPORTING');

  protected msdsFiles = signal<File[]>([]);
  protected tdsFiles = signal<File[]>([]);
  // The two signals below stay in ISO (YYYY-MM-DD) because that is what
  // the create payload sends -- nothing about the request changed. The
  // *Text signals are what the user types and sees, in dd/mm/yyyy.
  protected msdsIssueDate = signal('');
  protected msdsExpiryDate = signal('');
  protected issueDateText = signal('');
  protected expiryDateText = signal('');

  // Organizations step state
  protected selectedOrgIds = signal<Set<number>>(new Set());

  // Supportive documents step state. Each file keeps the category it was
  // attached under: the category select only sets the default for the next
  // pick, so changing it no longer relabels files already in the list.
  protected supportingFiles = signal<{ file: File; type: string }[]>([]);

  protected submitting = signal(false);
  protected submitError = signal<string | null>(null);
  protected submitSuccess = signal<string | null>(null);

  // ── LOV resources ─────────────────────────────────────────────────────
  protected groupOptions = CMS_STATIC_GROUPS;
  // NOTE: these are plain <select> dropdowns, not paginated list views —
  // fetching a large single page as a stopgap. A plain select with this
  // many options is poor UX and this really wants search/typeahead as a
  // proper follow-up, not covered here.
  //
  // itemName has passed 2000 rows and is the one that outgrew the old 500
  // page: anything past the first page simply was not offered, so a real
  // item name looked like it did not exist. 4000 leaves headroom over the
  // current count — but it is a ceiling, not a fix, and the same silent
  // truncation returns once the list passes it.
  protected itemNameOptions = resource({ loader: async () => (await this.cms.listPage('itemName', 0, 4000, { active: true })).items });
  protected itemTypeOptions = resource({ loader: async () => (await this.cms.listPage('itemType', 0, 500, { active: true })).items });
  protected brandOptions = resource({ loader: async () => (await this.cms.listPage('brand', 0, 500, { active: true })).items });
  protected areaOptions = resource({ loader: async () => (await this.cms.listPage('area', 0, 500, { active: true })).items });

  /**
   * A LOV value is only offered once it exists on the ERP side.
   *
   * This is not cosmetic: creating an item sends the ERP's own identifier
   * for each selection (see CmsLov.resolveExternalId), and a value still
   * PENDING -- or one that FAILED -- has no such identifier yet. Offering
   * it lets someone build an item that cannot be interfaced, and the
   * failure surfaces much later than the choice that caused it.
   */
  private static readonly ERP_READY: readonly CmsSyncStatus[] = ['SYNCED', 'INTERFACED'];

  private erpReady(list: CmsLovEntry[] | undefined): CmsLovEntry[] {
    return (list ?? []).filter((e) =>
      e.externalMappings.some((m) => CmsItemWizard.ERP_READY.includes(m.syncStatus)),
    );
  }

  protected itemNameChoices = computed(() => this.erpReady(this.itemNameOptions.value()));
  protected itemTypeChoices = computed(() => this.erpReady(this.itemTypeOptions.value()));
  protected makeChoices = computed(() => this.erpReady(this.brandOptions.value()));
  protected areaChoices = computed(() => this.erpReady(this.areaOptions.value()));
  protected supplierStore = inject(CmsSupplierStore);
  protected buyers = resource({ loader: async () => this.cms.listItemBuyers() });

  // The same lists shaped for the searchable dropdowns.
  private toOptions(list: { oid: number; name: string }[] | undefined): CmsSelectOption[] {
    return (list ?? []).map((o) => ({ value: String(o.oid), label: o.name }));
  }
  protected itemNameSelect = computed(() => this.toOptions(this.itemNameChoices()));
  protected itemTypeSelect = computed(() => this.toOptions(this.itemTypeChoices()));
  protected makeSelect = computed(() => this.toOptions(this.makeChoices()));
  protected areaSelect = computed(() => this.toOptions(this.areaChoices()));
  protected supplierSelect = computed(() => this.toOptions(this.supplierStore.suppliers()));
  /** Shown under the supplier list until all of it is in. */
  protected supplierStatus = computed(() => {
    const { loading, failed, total, suppliers } = this.supplierStore;
    if (failed()) return 'The supplier list is incomplete.';
    if (!loading()) return '';
    const count = total();
    return count == null
      ? 'Loading suppliers…'
      : `Loading suppliers… ${suppliers().length.toLocaleString()} of ${count.toLocaleString()}`;
  });
  protected buyerSelect = computed(() => this.toOptions(this.buyers.value()));
  protected orgOptions = resource({ loader: async () => this.cms.listOrganizations() });

  // ── Live preview (debounced, same pattern as Oracle's buildPreviewBody) ─
  protected previewCode = signal('');
  protected previewDescription = signal('');
  protected previewError = signal<string | null>(null);
  protected previewLoading = signal(false);

  /** Backend field names -> what the field is actually called on this form.
   *  Server validation messages name the payload key ("oidMake"), which
   *  means nothing to someone looking at a form labelled "Select
   *  Manufacturer". */
  private readonly FIELD_LABELS: Record<string, string> = {
    oidGroup: 'Group',
    oidItemName: 'Item Name',
    oidItemType: 'Functional Use',
    oidMake: 'Manufacturer',
    oidArea: 'Area of Use',
    chemicalSource: 'Source',
    supplierOid: 'Supplier',
    itemCode: 'Item Code',
    description: 'Description',
    uom: 'UOM',
  };

  protected supplierName = computed(() => this.supplierStore.suppliers().find((s) => s.oid === this.supplierOid())?.name ?? '—');
  protected buyerName = computed(() => this.buyers.value()?.find((b) => b.oid === this.buyerOid())?.name ?? '—');
  protected selectedOrgNames = computed(() =>
    (this.orgOptions.value() ?? [])
      .filter((o) => this.selectedOrgIds().has(o.oid))
      .map((o) => o.name)
      .join(', '),
  );
  private previewTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    void this.supplierStore.load();
    effect(() => {
      const sel = this.previewSelections();
      clearTimeout(this.previewTimer);
      if (!sel.oidGroup) {
        this.previewCode.set('');
        this.previewDescription.set('');
        this.previewError.set(null);
        return;
      }
      this.previewTimer = setTimeout(() => void this.runPreview(sel), 400);
    });
  }

  // NOTE: despite sharing field names with the create() payload's
  // attributes bag, this request also needs the ERP-side externalId for
  // itemType/itemName/make — not the raw MDM oid. (The earlier "send oids,
  // not the label" confirmation was oid-vs-label; this refines it further:
  // oid-vs-externalId.) oidGroup stays the raw oid — Group has no
  // externalMappings/externalId concept, it never syncs to ERP.
  private previewSelections(): CmsPreviewSelections {
    const extId = (entry: CmsLovEntry | null): string => (entry ? this.cms.resolveExternalId(entry) : '');
    return {
      oidGroup: this.oidGroup(),
      oidItemType: extId(this.itemTypeEntry()),
      oidItemName: extId(this.itemNameEntry()),
      oidMake: extId(this.makeEntry()),
      chemicalSource: this.source() === 'IM' ? 'IM' : 'LC',
    };
  }

  private async runPreview(sel: CmsPreviewSelections): Promise<void> {
    this.previewLoading.set(true);
    try {
      const [code, desc] = await Promise.all([this.create.previewItemCode(sel), this.create.previewDescription(sel)]);
      this.previewCode.set(code);
      this.previewDescription.set(desc);
      this.previewError.set(null);
    } catch (err) {
      // Previously this swallowed the error and kept the last known values.
      // That left the rail showing a code and description belonging to the
      // PREVIOUS set of selections — which reads as current, and would then
      // be submitted verbatim. Stale output is worse than none, so both are
      // cleared and the reason is shown instead.
      this.previewCode.set('');
      this.previewDescription.set('');
      this.previewError.set(this.humanizePreviewError(err));
    } finally {
      this.previewLoading.set(false);
    }
  }

  /**
   * Turns a server validation message into something a user can act on.
   * The API answers with its own payload keys, e.g.
   *   "oidMake is required before chemicalSource"
   * which becomes
   *   "Choose Manufacturer before setting Source."
   */
  private humanizePreviewError(err: unknown): string {
    const body = (err as { error?: { error?: { detail?: string }; message?: string } })?.error;
    const detail = (body?.error?.detail ?? body?.message ?? '').trim();

    if (!detail) {
      return 'The item code and description could not be generated. Check the selections above.';
    }

    // "<field> is required before <field>" — the common ordering complaint.
    const ordered = /^(\w+)\s+is required before\s+(\w+)\.?$/i.exec(detail);
    if (ordered) {
      return `Choose ${this.fieldLabel(ordered[1])} before setting ${this.fieldLabel(ordered[2])}.`;
    }

    // "<field> is required"
    const required = /^(\w+)\s+is required\.?$/i.exec(detail);
    if (required) {
      return `${this.fieldLabel(required[1])} is required.`;
    }

    // Anything else: swap any payload keys we recognise for their labels so
    // the message at least names fields the user can see on screen.
    const readable = detail.replace(/\b\w+\b/g, (w) => this.FIELD_LABELS[w] ?? w);
    return readable.endsWith('.') ? readable : `${readable}.`;
  }

  private fieldLabel(key: string): string {
    return this.FIELD_LABELS[key] ?? key;
  }

  // ── Field setters ────────────────────────────────────────────────────
  protected pick(list: CmsLovEntry[] | undefined, oidStr: string): CmsLovEntry | null {
    return (list ?? []).find((o) => this.str(o.oid) === oidStr) ?? null;
  }

  protected pickSupplier(oidStr: string): CmsSupplierOption | null {
    return this.supplierStore.suppliers().find((o) => this.str(o.oid) === oidStr) ?? null;
  }

  protected pickBuyer(oidStr: string): CmsItemBuyerOption | null {
    return (this.buyers.value() ?? []).find((o) => this.str(o.oid) === oidStr) ?? null;
  }

  protected setGroup(o: CmsLovEntry): void {
    this.oidGroup.set(this.str(o.oid));
    this.groupLabel.set(o.name);
    // Downstream selections are no longer valid once Group changes.
    this.oidItemName.set('');
    this.itemNameEntry.set(null);
    this.oidItemType.set('');
    this.itemTypeEntry.set(null);
    this.oidMake.set('');
    this.makeEntry.set(null);
    this.oidArea.set('');
    this.areaEntry.set(null);
  }

  // A null entry is the searchable dropdown's clear button: the field goes
  // back to unanswered rather than keeping the old choice.
  protected setItemName(o: CmsLovEntry | null): void {
    this.oidItemName.set(o ? this.str(o.oid) : '');
    this.itemNameLabel.set(o?.name ?? '');
    this.itemNameEntry.set(o);
  }

  protected setItemType(o: CmsLovEntry | null): void {
    this.oidItemType.set(o ? this.str(o.oid) : '');
    this.itemTypeLabel.set(o?.name ?? '');
    this.itemTypeEntry.set(o);
  }

  protected setMake(o: CmsLovEntry | null): void {
    this.oidMake.set(o ? this.str(o.oid) : '');
    this.makeLabel.set(o?.name ?? '');
    this.makeEntry.set(o);
  }

  protected setArea(o: CmsLovEntry | null): void {
    this.oidArea.set(o ? this.str(o.oid) : '');
    this.areaLabel.set(o?.name ?? '');
    this.areaEntry.set(o);
  }

  protected setHsCode(code: string): void {
    this.hsCode.set(code);
    // A single match auto-fills; more than one leaves the description
    // select open for the user to pick among them.
    const descs = this.hsCodeMap().get(code) ?? [];
    this.hsCodeDescription.set(descs.length === 1 ? descs[0] : '');
  }

  protected toggleHsMode(): void {
    this.hsCodeMode.update((m) => (m === 'pick' ? 'manual' : 'pick'));
    this.hsCode.set('');
    this.hsCodeDescription.set('');
  }

  protected setSupplier(o: CmsSupplierOption | null): void {
    this.supplierOid.set(o?.oid ?? null);
  }

  protected setBuyer(o: CmsItemBuyerOption | null): void {
    this.buyerOid.set(o?.oid ?? null);
  }

  protected setMsdsFiles(files: FileList | null): void {
    if (!files || files.length === 0) return;
    this.msdsFiles.update((cur) => this.appendUnique(cur, this.acceptable(files)));
  }

  protected setSupportingFiles(files: FileList | null): void {
    if (!files || files.length === 0) return;
    const type = this.supportingCategory();
    this.supportingFiles.update((cur) => {
      const known = new Set(cur.map((s) => s.file));
      const added = this.appendUnique(
        cur.map((s) => s.file),
        this.acceptable(files),
      ).filter((f) => !known.has(f));
      return [...cur, ...added.map((file) => ({ file, type }))];
    });
  }

  protected setSupportingType(index: number, type: string): void {
    this.supportingFiles.update((cur) => cur.map((s, i) => (i === index ? { ...s, type } : s)));
  }

  protected docTypeLabel = cmsDocTypeLabel;

  private appendUnique(existing: File[], added: File[]): File[] {
    const known = new Set(existing.map((f) => `${f.name}:${f.size}`));
    const next = [...existing];
    for (const f of added) {
      const key = `${f.name}:${f.size}`;
      if (!known.has(key)) {
        known.add(key);
        next.push(f);
      }
    }
    return next;
  }

  protected removeMsdsFile(index: number): void {
    this.msdsFiles.update((cur) => cur.filter((_, i) => i !== index));
  }

  protected setTdsFiles(files: FileList | null): void {
    if (!files?.length) return;
    this.tdsFiles.update((cur) => this.appendUnique(cur, this.acceptable(files)));
  }

  protected removeTdsFile(index: number): void {
    this.tdsFiles.update((cur) => cur.filter((_, i) => i !== index));
  }

  /** Keeps only pdf/csv/xlsx and reports anything dropped, rather than
   *  silently ignoring a file the user believes they attached. */
  private acceptable(files: FileList): File[] {
    const all = Array.from(files);
    const ok = all.filter((f) => this.ALLOWED_EXT.includes(this.extOf(f.name).toLowerCase()));
    const rejected = all.filter((f) => !ok.includes(f));
    this.fileError.set(
      rejected.length
        ? `Only PDF, CSV, XLSX and EML files are allowed — skipped ${rejected.map((f) => f.name).join(', ')}.`
        : null,
    );
    return ok;
  }

  protected extOf(name: string): string {
    const i = name.lastIndexOf('.');
    return i >= 0 ? name.slice(i + 1).toUpperCase() : 'FILE';
  }

  protected removeSupportingFile(index: number): void {
    this.supportingFiles.update((cur) => cur.filter((_, i) => i !== index));
  }

  protected formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  protected toggleOrg(id: number): void {
    this.selectedOrgIds.update((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // ── Step navigation ──────────────────────────────────────────────────
  protected goTo(index: number): void {
    if (index <= this.stepIndex()) {
      this.stepIndex.set(index);
      this.submitSuccess.set(null);
    }
  }

  protected back(): void {
    if (this.stepIndex() > 0) this.stepIndex.update((i) => i - 1);
    this.submitSuccess.set(null);
  }

  protected next(): void {
    if (this.canContinue()) this.stepIndex.update((i) => Math.min(i + 1, this.steps.length - 1));
    this.submitSuccess.set(null);
  }

  /**
   * What the current step is still waiting on, by name.
   *
   * Continue being disabled says something is wrong but not what, and the
   * Group pills at the top of Details were the ones people kept walking
   * past — nothing about an untouched pill row reads as "unanswered". The
   * order matches the order the fields appear on screen, so the first name
   * in the list is the first gap going down the page.
   */
  protected missing = computed<string[]>(() => {
    const need = (ok: unknown, label: string) => (ok ? null : label);
    const names = (() => {
      switch (this.currentStep().id) {
        case 'organizations':
          return [need(this.selectedOrgIds().size > 0, 'at least one organization')];
        case 'details':
          return [
            need(this.oidGroup(), 'Group'),
            need(this.oidItemName(), 'Item Name'),
            need(this.oidItemType(), 'Functional Use'),
            need(this.oidMake(), 'Manufacturer'),
            need(this.oidArea(), 'Area of Use'),
            need(this.source(), 'Source'),
            need(this.uom(), 'UOM'),
            need(this.buyerOid(), 'Item Buyer'),
            need(this.hsCode(), 'HS Code'),
            need(this.hsCodeDescription(), 'HS Code Description'),
          ];
        case 'documents':
          return [
            need(this.msdsFiles().length, 'MSDS file'),
            need(this.msdsIssueDate(), 'Issue Date'),
            need(this.msdsExpiryDate(), 'Expiry Date'),
            need(this.tdsFiles().length, 'TDS file'),
          ];
        case 'review':
          // Save has its own gate, and by this point the gap is usually a
          // document left behind several steps back — worth naming rather
          // than leaving the user to walk the wizard again.
          return [
            need(this.msdsFiles().length, 'MSDS file'),
            need(this.tdsFiles().length, 'TDS file'),
            need(this.msdsIssueDate(), 'Issue Date'),
            need(this.msdsExpiryDate(), 'Expiry Date'),
            need(this.previewCode() && this.previewDescription() && !this.previewError(), 'a valid item code preview'),
          ];
        default:
          return [];
      }
    })();
    return names.filter((n): n is string => n != null);
  });

  protected canContinue = computed(() => {
    switch (this.currentStep().id) {
      case 'details':
        return !!(
          this.oidGroup() &&
          this.oidItemName() &&
          this.oidItemType() &&
          this.oidMake() &&
          this.oidArea() &&
          this.source() &&
          this.uom() &&
          this.buyerOid() &&
          this.hsCode() &&
          this.hsCodeDescription()
        );
      case 'documents':
        return !!(
          this.msdsFiles().length &&
          this.tdsFiles().length &&
          this.msdsIssueDate() &&
          this.msdsExpiryDate()
        );
      case 'organizations':
        return this.selectedOrgIds().size > 0;
      case 'supporting':
        return true; // optional
      default:
        return true;
    }
  });

  // A failed preview means there is no generated code or description to
  // submit — the create call would otherwise post empty strings.
  // canContinue() is `true` on the review step, so the document rules are
  // restated here — this is the last gate before the item is created.
  protected canSubmit = computed(
    () =>
      this.canContinue() &&
      this.msdsFiles().length > 0 &&
      this.tdsFiles().length > 0 &&
      !!this.msdsIssueDate() &&
      !!this.msdsExpiryDate() &&
      !this.previewError() &&
      !!this.previewCode() &&
      !!this.previewDescription(),
  );

  // ── Submit ───────────────────────────────────────────────────────────
  private buildDocuments(): CmsDocument[] {
    const docs: CmsDocument[] = [];
    for (const f of this.msdsFiles()) {
      docs.push({
        documentType: 'MSDS',
        documentName: f.name,
        issueDate: this.msdsIssueDate(),
        expiryDate: this.msdsExpiryDate(),
        active: true,
        file: f,
      });
    }
    for (const f of this.tdsFiles()) {
      docs.push({
        documentType: 'TDS',
        documentName: f.name,
        issueDate: this.msdsIssueDate(),
        expiryDate: this.msdsExpiryDate(),
        active: true,
        file: f,
      });
    }
    for (const s of this.supportingFiles()) {
      docs.push({
        documentType: s.type,
        documentName: s.file.name,
        issueDate: this.msdsIssueDate(), // no separate dates collected for supportive docs
        expiryDate: this.msdsExpiryDate(),
        active: true,
        file: s.file,
      });
    }
    return docs;
  }

  protected async submit(): Promise<void> {
    if (!this.canSubmit() || this.submitting()) return;
    this.submitting.set(true);
    this.submitError.set(null);
    this.submitSuccess.set(null);

    const base = {
      uom: this.uom() as 'KG' | 'LTR',
      comments: this.comment(),
      // Supplier is optional: when unset the key is left out of the
      // payload entirely rather than sent as null.
      supplierOid: this.supplierOid(),
      traceable: true,
      organizationOids: [...this.selectedOrgIds()],
      // Group has no externalMappings/externalId concept — it never syncs
      // to Oracle/Datatex, so its own oid is what's sent, unchanged.
      oidGroup: this.oidGroup(),
      // The other four DO sync to ERP systems, and the create payload's
      // attributes bag wants the ERP-side externalId, not our internal
      // MDM oid — confirmed against a real /interface response. Despite
      // sharing field names with the preview request (which does want the
      // raw oid, confirmed separately via testing), these are resolved
      // differently here.
      oidArea: this.cms.resolveExternalId(this.areaEntry()!),
      area: this.areaLabel(),
      oidMake: this.cms.resolveExternalId(this.makeEntry()!),
      make: this.makeLabel(),
      oidItemType: this.cms.resolveExternalId(this.itemTypeEntry()!),
      itemType: this.itemTypeLabel(),
      oidItemName: this.cms.resolveExternalId(this.itemNameEntry()!),
      itemName: this.itemNameLabel(),
      // Item Buyer is a plain reference lookup (like Supplier), not a
      // synced LOV entity — no externalId to resolve, its own oid is what
      // there is. Required to reach 'details', so it's always set here.
      oidItemBuyer: String(this.buyerOid() ?? ''),
      itemBuyer: this.buyerName(),
      hsCode: this.hsCode(),
      hsDesc: this.hsCodeDescription(),
      documents: this.buildDocuments(),
    };

    try {
      const res = await this.create.create({
        ...base,
        chemicalSource: this.source() as CmsSource,
        itemCode: this.previewCode(),
        description: this.previewDescription(),
      });
      const createdCode = (res as { itemCode?: string })?.itemCode ?? this.previewCode();
      this.submitSuccess.set(`Item ${createdCode} was created successfully.`);
      this.resetForm();
    } catch (err) {
      this.submitError.set(this.describeError(err));
    } finally {
      this.submitting.set(false);
    }
  }

  // Pulls the server's actual error text out of an HttpErrorResponse when
  // present — err.message alone is just a generic "Http failure response
  // for URL: 500 ..." string, not the reason. Same extraction used in
  // cms-master-data.ts, kept local here to avoid a shared-utility detour.
  private describeError(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      const body = err.error;
      if (body && typeof body === 'object') {
        const detail = (body as Record<string, unknown>)['error'];
        if (typeof detail === 'string') return detail;
        if (detail && typeof detail === 'object') {
          const d = (detail as Record<string, unknown>)['detail'];
          if (typeof d === 'string') return d;
        }
        const message = (body as Record<string, unknown>)['message'];
        if (typeof message === 'string') return message;
      }
      return `${err.status} ${err.statusText || 'Request failed'}`;
    }
    return err instanceof Error ? err.message : 'Failed to create item';
  }

  // Full reset after a successful save — previously only stepIndex was
  // reset, leaving every field's stale value in place for the "next" item.
  private resetForm(): void {
    this.oidGroup.set('');
    this.groupLabel.set('');
    this.oidItemName.set('');
    this.itemNameLabel.set('');
    this.itemNameEntry.set(null);
    this.oidItemType.set('');
    this.itemTypeLabel.set('');
    this.itemTypeEntry.set(null);
    this.oidMake.set('');
    this.makeLabel.set('');
    this.makeEntry.set(null);
    this.oidArea.set('');
    this.areaLabel.set('');
    this.areaEntry.set(null);
    this.source.set('');
    this.supplierOid.set(null);
    this.uom.set('');
    this.buyerOid.set(null);
    this.comment.set('');
    this.hsCodeMode.set('pick');
    this.hsCode.set('');
    this.hsCodeDescription.set('');
    this.msdsFiles.set([]);
    this.tdsFiles.set([]);
    this.fileError.set(null);
    this.supportingCategory.set('SUPPORTING');
    this.msdsIssueDate.set('');
    this.msdsExpiryDate.set('');
    this.issueDateText.set('');
    this.expiryDateText.set('');
    this.selectedOrgIds.set(new Set());
    this.supportingFiles.set([]);
    this.stepIndex.set(0);
  }

  protected str = (v: unknown): string => String(v);
  protected asInput = (e: Event) => e.target as HTMLInputElement;

  /**
   * A native `type="date"` renders in the browser's own locale, which is
   * why these read mm/dd/yyyy today and cannot be told otherwise. They are
   * plain text inputs with a digit mask instead, so the order is dd/mm/yyyy
   * everywhere. Only the display changed: msdsIssueDate/msdsExpiryDate are
   * still ISO, and the payload is byte-for-byte what it was.
   */
  protected onIssueDateInput(el: HTMLInputElement): void {
    const text = this.maskDate(el.value);
    el.value = text;
    this.issueDateText.set(text);

    const iso = this.parseDmy(text);
    this.msdsIssueDate.set(iso);

    // Expiry follows the issue date by three years. Recomputed on every
    // change to the issue date, and editable afterwards.
    if (iso) {
      const expiry = this.addYears(iso, 3);
      this.msdsExpiryDate.set(expiry);
      this.expiryDateText.set(this.formatDmy(expiry));
    }
  }

  protected onExpiryDateInput(el: HTMLInputElement): void {
    const text = this.maskDate(el.value);
    el.value = text;
    this.expiryDateText.set(text);
    this.msdsExpiryDate.set(this.parseDmy(text));
  }

  /** Groups the typed digits as dd/mm/yyyy. No trailing separator is ever
   *  added -- one would be re-inserted the instant it was backspaced. */
  /**
   * The message under a date box: nothing while it is still being typed,
   * and once it is long enough to judge, why it was not accepted. A
   * short year is the common mistake, so it gets its own wording.
   */
  protected dateError(text: string, iso: string): string | null {
    if (iso || text.length < 10) return null;
    const year = /\/(\d{4})$/.exec(text)?.[1];
    if (!year) return 'Enter the year in full, as four digits — dd/mm/yyyy.';
    const n = Number(year);
    if (n < MIN_YEAR || n > MAX_YEAR) return `Year must be between ${MIN_YEAR} and ${MAX_YEAR}.`;
    return 'That is not a real date. Use dd/mm/yyyy.';
  }

  private maskDate(raw: string): string {
    // A separator typed straight after a single digit means that group is
    // finished, so it takes a leading zero: 2/9/2026 lands on the same
    // date as 02092026 rather than on 29/20/26.
    const groups = raw.split(/\D+/);
    const trailing = /\D$/.test(raw);
    const d = groups
      .map((g, i) => {
        const closed = i < groups.length - 1 || trailing;
        return i < 2 && g.length === 1 && closed ? `0${g}` : g;
      })
      .join('')
      .slice(0, 8);
    if (d.length <= 2) return d;
    if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
    return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
  }

  /** dd/mm/yyyy -> YYYY-MM-DD, or '' if it is not a real calendar date.
   *  The round-trip check is what rejects 31/02/2026, which Date would
   *  otherwise roll forward into March. */
  /**
   * dd/mm/yyyy -> yyyy-mm-dd, or '' if the text is not a real date.
   *
   * The year must be four digits and in a plausible range: "02/09/26" is a
   * date JavaScript will happily read as the year 26, and it would reach
   * the backend as 0026-09-02 without a word to the user.
   */
  private parseDmy(text: string): string {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
    if (!m) return '';
    const [, dd, mm, yyyy] = m;
    const year = Number(yyyy);
    if (year < MIN_YEAR || year > MAX_YEAR) return '';
    const d = new Date(year, Number(mm) - 1, Number(dd));
    if (d.getFullYear() !== year || d.getMonth() !== Number(mm) - 1 || d.getDate() !== Number(dd)) {
      return '';
    }
    return `${yyyy}-${mm}-${dd}`;
  }

  /** YYYY-MM-DD -> dd/mm/yyyy for display. */
  private formatDmy(iso: string): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
  }

  private addYears(iso: string, years: number): string {
    const [y, mo, da] = iso.split('-').map(Number);
    const t = new Date(y + years, mo - 1, da);
    // 29 Feb has no counterpart in a non-leap year and Date rolls it into
    // 1 March; clamp back to the last day of the intended month.
    if (t.getMonth() !== mo - 1) t.setDate(0);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
  }
  protected asSelect = (e: Event) => e.target as HTMLSelectElement;
  protected asTextarea = (e: Event) => e.target as HTMLTextAreaElement;
  protected asFileInput = (e: Event) => e.target as HTMLInputElement;
}
