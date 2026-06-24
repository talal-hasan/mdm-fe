import { Component, inject } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { RequestStore } from '../../core/state/request-store';

@Component({
  selector: 'app-requested-items',
  imports: [DatePipe, RouterLink],
  templateUrl: './requested-items.html',
  styleUrl: './requested-items.scss',
})
export class RequestedItems {
  protected store = inject(RequestStore);
}
