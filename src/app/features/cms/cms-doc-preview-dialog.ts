import { Component, DestroyRef, computed, effect, inject, input, output, signal } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';

type Kind = 'pdf' | 'csv' | 'unsupported';

function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i + 1).toLowerCase() : '';
}

function kindOf(name: string, contentType: string): Kind {
  if (contentType.includes('pdf') || extOf(name) === 'pdf') return 'pdf';
  if (contentType.includes('csv') || extOf(name) === 'csv') return 'csv';
  return 'unsupported';
}

/**
 * Previews a PDF inline (iframe), renders a CSV as a plain capped table (a
 * hand-split parse — no library, adequate for a quick look, not a full CSV
 * spec), and for anything else (XLSX chief among them) offers a download
 * instead of pretending to render it — the browser genuinely cannot show an
 * Excel file without a parsing library this app doesn't carry.
 */
@Component({
  selector: 'app-cms-doc-preview-dialog',
  template: `
    <div class="pv__backdrop" (click)="close.emit()">
      <div class="pv__panel" (click)="$event.stopPropagation()">
        <header class="pv__head">
          <span class="pv__name">{{ fileName() }}</span>
          <a class="pv__download" [href]="objectUrl()" [download]="fileName()">Download</a>
          <button type="button" class="pv__close" (click)="close.emit()" aria-label="Close">&#10005;</button>
        </header>

        <div class="pv__body">
          @switch (kind()) {
            @case ('pdf') {
              <iframe class="pv__frame" [src]="safeUrl()" title="Document preview"></iframe>
            }
            @case ('csv') {
              @if (csvRows().length) {
                <div class="pv__tableWrap">
                  <table class="pv__table">
                    @for (row of csvRows(); track $index) {
                      <tr>
                        @for (cell of row; track $index) {
                          <td>{{ cell }}</td>
                        }
                      </tr>
                    }
                  </table>
                  @if (csvTruncated()) {
                    <p class="pv__note">Showing the first {{ csvRows().length }} rows.</p>
                  }
                </div>
              } @else {
                <p class="pv__note">Loading…</p>
              }
            }
            @case ('unsupported') {
              <p class="pv__note">
                Preview is not available for this file type — use Download above to view it.
              </p>
            }
          }
        </div>
      </div>
    </div>
  `,
  styleUrl: './cms-doc-preview-dialog.scss',
})
export class CmsDocPreviewDialog {
  fileName = input.required<string>();
  blob = input.required<Blob>();
  close = output<void>();

  private destroyRef = inject(DestroyRef);
  private sanitizer = inject(DomSanitizer);

  protected kind = computed(() => kindOf(this.fileName(), this.blob().type ?? ''));

  protected objectUrl = computed(() => URL.createObjectURL(this.blob()));

  // Trusting our own freshly-minted object URL, not user-controlled
  // markup — the iframe's src is a resource-URL sink Angular sanitizes by
  // default, so this needs an explicit bypass.
  protected safeUrl = computed<SafeResourceUrl>(() => this.sanitizer.bypassSecurityTrustResourceUrl(this.objectUrl()));

  protected csvRows = signal<string[][]>([]);
  protected csvTruncated = signal(false);

  private static readonly MAX_CSV_ROWS = 200;

  constructor() {
    let lastUrl: string | null = null;
    effect(() => {
      const url = this.objectUrl();
      if (lastUrl && lastUrl !== url) URL.revokeObjectURL(lastUrl);
      lastUrl = url;
    });
    this.destroyRef.onDestroy(() => {
      if (lastUrl) URL.revokeObjectURL(lastUrl);
    });

    effect(() => {
      if (this.kind() !== 'csv') return;
      void this.blob()
        .text()
        .then((text) => {
          const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
          this.csvTruncated.set(lines.length > CmsDocPreviewDialog.MAX_CSV_ROWS);
          this.csvRows.set(lines.slice(0, CmsDocPreviewDialog.MAX_CSV_ROWS).map((l) => l.split(',')));
        });
    });
  }
}
