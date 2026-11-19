import { Component, inject } from '@angular/core';
import { SourceContext } from '../../core/auth/source-context';
import { CmsBannedChemicalsPage } from '../cms/cms-banned-chemicals-page';

@Component({
  selector: 'app-approvals-route',
  imports: [CmsBannedChemicalsPage],
  template: `
    @if (sourceCtx.active() === 'cms') {
      <app-cms-banned-chemicals-page />
    } @else {
      <section style="padding:24px;font-family:Inter,system-ui,sans-serif">
        <h1 style="font-weight:500">Approvals</h1>
        <p>Coming soon.</p>
      </section>
    }
  `,
})
export class ApprovalsRoute {
  protected sourceCtx = inject(SourceContext);
}
