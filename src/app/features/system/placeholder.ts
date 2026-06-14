import { Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';

@Component({
  selector: 'app-placeholder',
  template: `
    <section style="padding:24px;font-family:Inter,system-ui,sans-serif">
      <h1 style="font-weight:500">{{ title }}</h1>
      <p>Coming soon.</p>
    </section>
  `,
})
export class Placeholder {
  private route = inject(ActivatedRoute);
  protected title = this.route.snapshot.data['title'] ?? 'Page';
}