import { Component, DOCUMENT, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { installUppercaseInputs } from './shared/uppercase-input';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  protected readonly title = signal('mdm-fe');

  constructor() {
    // Every free-text field types in uppercase — see installUppercaseInputs.
    installUppercaseInputs(inject(DOCUMENT));
  }
}
