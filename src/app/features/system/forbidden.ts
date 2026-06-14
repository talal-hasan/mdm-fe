import { Component } from '@angular/core';

@Component({
  selector: 'app-forbidden',
  imports: [],
  template: `
    <section style="padding:24px;font-family:Inter,system-ui,sans-serif">
      <h1 style="font-weight:500">No access</h1>
      <p>You don't have permission to view this page.</p>
    </section>
  `,
  styleUrl: './forbidden.scss',
})
export class Forbidden {

}
